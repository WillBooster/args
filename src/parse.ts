import { CliExit, messageOf, UsageError } from './errors.js';
import { flagLabel, renderHelp } from './help.js';
import {
  canBeRepeated,
  canHoldSecret,
  createScope,
  definitionOf,
  enterCommand,
  type Flag,
  hasPositionals,
  inherited,
  inheritedFrom,
  isRunnable,
  readsAlike,
  type Scope,
} from './scope.js';
import type { ArgsOf, Command, Context, Option, Options, Positional, Positionals } from './types.js';

export interface ParseResult<C extends Command = Command> extends Context {
  /** The selected command. */
  command: Command;
  /** Typed for the root command, so only partially known when a subcommand can be selected. */
  args: C extends { commands: readonly Command[] } ? Partial<ArgsOf<C>> & Record<string, unknown> : ArgsOf<C>;
}

export interface Selection extends Context {
  args: Record<string, unknown>;
  scope: Scope;
}

/**
 * Parses the arguments without running anything.
 *
 * @throws {UsageError} when the arguments are wrong.
 * @throws {CliExit} with exit code 0 and the text to print as its message, when the help or the version is requested.
 */
export function parse<const C, const O extends Options, const P extends Positionals>(
  command: C & Command<O, P>,
  argv: readonly string[]
): ParseResult<C extends Command ? C : never>;
export function parse<const C extends Command>(command: C, argv: readonly string[]): ParseResult<C>;
export function parse(command: Command, argv: readonly string[]): ParseResult {
  const { scope, ...result } = select(command, argv);
  return { ...result, command: scope.command };
}

export interface SelectOptions {
  compactHelp?: boolean;
}

export function select(command: Command, argv: readonly string[], options?: SelectOptions): Selection {
  const parser = new Parser(command, options?.compactHelp);
  try {
    return parser.parse(argv);
  } catch (error) {
    throw reportable(parser.scope, error);
  }
}

/** Completes a usage error with what the selected command says about usage errors. */
export function reportable(scope: Scope, error: unknown): unknown {
  if (error instanceof UsageError) {
    error.footer ??= `Run '${scope.path.map(({ name }) => name).join(' ')} --help' for usage.`;
    inheritedFrom(scope, 'onUsageError')?.onUsageError?.(error);
  }
  return error;
}

type ValuedOption = Exclude<Option, { type: 'boolean' }>;
type StringValued = Extract<Option | Positional, { type: 'string' }>;

/**
 * Words an error. Text from the command line, even the name of an unknown option, may be in the message only when
 * `canQuote` is true, because a secret value can end up anywhere on a malformed command line.
 */
type DescribeError = (canQuote: boolean) => string;

/** What an option was given, `undefined` when its value was omitted, and the definition that read it. */
interface Reading {
  option: Option;
  text: string | undefined;
}

class Parser {
  scope: Scope;
  /** The first command whose default command was entered without its name, which the user can have misspelled. */
  private firstUnnamed: Command | undefined;
  /** The help must be printed even when the rest of the command line is wrong, so an error waits until the end. */
  private describeFirstError: DescribeError | undefined;
  private request: 'help' | 'version' | undefined;
  private readonly values = new Map<string, unknown>();
  /** By key. Whether the selected command accepts what its parents read is only known in the end. */
  private readonly readings = new Map<string, Reading[]>();
  /** Keys of repeated options. Whether that is an error depends on the command that is selected in the end. */
  private readonly repeated = new Set<string>();
  private readonly words: string[] = [];
  private rest: readonly string[] = [];
  private readonly unknown: string[] = [];
  private readonly compactHelp: boolean;

  constructor(root: Command, compactHelp = false) {
    this.scope = createScope(root);
    this.compactHelp = compactHelp;
  }

  parse(argv: readonly string[]): Selection {
    for (let index = 0; index < argv.length;) {
      const token = argv[index]!;
      if (this.scope.command.optionsFirst && this.words.length > 0) {
        this.words.push(...argv.slice(index));
        break;
      }
      if (token === '--') {
        this.enterDefaultCommand();
        const remaining = argv.slice(index + 1);
        if (inherited(this.scope, 'doubleDash') === 'separate') this.rest = remaining;
        else this.words.push(...remaining);
        break;
      }
      index += this.takeToken(token, argv, index);
    }
    return this.finish();
  }

  private finish(): Selection {
    if (this.request === 'help') throw new CliExit(renderHelp(this.scope, this.compactHelp));
    if (this.request === 'version') throw new CliExit(`${inherited(this.scope, 'version')}\n`);

    this.enterDefaultCommand();
    const { command, options, path } = this.scope;
    if (!isRunnable(command)) this.fail(() => `missing command for '${command.name}'`);
    this.checkReadings();
    const isStrict = inherited(this.scope, 'repeatedOptions') === 'error';
    for (const key of this.repeated) {
      if (options.get(key)?.once || (isStrict && !canBeRepeated(this.scope, key))) {
        this.failForRepetition(key, options.get(key)!);
      }
    }
    const positionals = this.assignWords();
    for (const [key, option] of options) this.completeOption(key, option);
    for (const [key, positional] of positionals) this.completePositional(key, positional);
    // Only now is the command selected whose secrets count.
    if (this.describeFirstError)
      throw new UsageError(this.describeFirstError(!canHoldSecret(this.scope, this.firstUnnamed)));
    this.applyDefaults([...options, ...positionals]);

    return {
      args: Object.fromEntries(this.values),
      path: path.slice(1).map(({ name }) => name),
      rest: this.rest,
      scope: this.scope,
      unknown: this.unknown,
    };
  }

  /** This and the methods it calls return how many arguments they consumed. */
  private takeToken(token: string, argv: readonly string[], index: number): number {
    if (isWord(token)) {
      this.takeWord(token);
      return 1;
    }
    return token.startsWith('--') ? this.takeLongOption(token, argv, index) : this.takeCluster(token, argv, index);
  }

  private takeWord(word: string): void {
    const { command } = this.scope;
    if (this.words.length === 0 && command.commands) {
      const child = command.commands.find(({ name, aliases }) => name === word || aliases?.includes(word));
      if (child) {
        this.scope = enterCommand(this.scope, child);
        return;
      }
      if (this.enterDefaultCommand()) {
        this.takeWord(word);
        return;
      }
      if (!hasPositionals(command)) {
        this.fail((canQuote) =>
          canQuote
            ? `unknown command ${quote(word)}`
            : `unknown command. Available commands are ${command.commands!.map(({ name }) => name).join(', ')}.`
        );
        return;
      }
    }
    this.words.push(word);
  }

  private takeLongOption(token: string, argv: readonly string[], index: number): number {
    const equals = token.indexOf('=');
    const name = equals === -1 ? token : token.slice(0, equals);
    const inline = equals === -1 ? undefined : token.slice(equals + 1);
    const flag = this.findFlag(name, inline);
    if (flag) return this.takeOption(flag, inline, argv, index);
    return this.takeUnknownOption(name, token, inline, argv, index);
  }

  private takeCluster(token: string, argv: readonly string[], index: number): number {
    for (let position = 1; position < token.length;) {
      const letter = String.fromCodePoint(token.codePointAt(position)!);
      const name = `-${letter}`;
      const following = token.slice(position + letter.length);
      const inline = following === '' ? undefined : following.replace(/^=/u, '');
      // Scanning the rest at every letter of a long cluster would take quadratic time.
      const endsCluster = !this.scope.flags.has(name);
      const flag = this.findFlag(name, endsCluster && this.isCluster(following) ? undefined : inline);
      if (!flag) {
        return this.takeUnknownOption(name, `-${token.slice(position)}`, inline, argv, index);
      }
      if (flag.option.type !== 'boolean' || following === '' || following.startsWith('=')) {
        return this.takeOption(flag, inline, argv, index);
      }
      this.checkRepetition(flag);
      this.storeBoolean(flag.key, flag.option, true);
      position += letter.length;
    }
    return 1;
  }

  /** Whether every letter of the text is an option that takes no value. */
  private isCluster(text: string): boolean {
    return [...text].every(
      (letter) =>
        this.scope.flags.get(`-${letter}`)?.option.type === 'boolean' || this.builtInRequest(`-${letter}`) !== undefined
    );
  }

  /**
   * Finds the option, or records the request when the name is that of a built-in option. A built-in option takes no
   * value, so with one it is an unknown option, which can belong to a command that this one wraps.
   */
  private findFlag(name: string, inline: string | undefined): Flag | undefined {
    const flag = this.scope.flags.get(name);
    if (flag) return flag;

    const request = this.builtInRequest(name);
    if (request) {
      if (inline === undefined) this.request = request === 'help' ? 'help' : (this.request ?? 'version');
      return undefined;
    }
    return !this.request && this.enterDefaultCommand() ? this.findFlag(name, inline) : undefined;
  }

  private builtInRequest(name: string): 'help' | 'version' | undefined {
    if (name === '--help' || name === '-h') return 'help';
    if (inherited(this.scope, 'version') === undefined) return undefined;
    const versionAlias = inherited(this.scope, 'versionAlias');
    return name === '--version' || (versionAlias && name === `-${versionAlias}`) ? 'version' : undefined;
  }

  private takeUnknownOption(
    name: string,
    token: string,
    inline: string | undefined,
    argv: readonly string[],
    index: number
  ): number {
    // The name may be that of the help, after which nothing but the selected command matters.
    if (this.request) return 1;

    const isBuiltInWithValue = inline !== undefined && this.builtInRequest(name) !== undefined;
    const handling = inherited(this.scope, 'unknownOptions');
    if (handling === 'separate') {
      const following = argv[index + 1];
      const hasValue =
        following !== undefined &&
        isWord(following) &&
        !isBuiltInWithValue &&
        !token.includes('=') &&
        !name.startsWith('--no-');
      const taken = hasValue ? [token, following] : [token];
      this.unknown.push(...taken);
      return taken.length;
    }
    if (handling === 'positional') this.words.push(token);
    else if (isBuiltInWithValue) this.failForValue(name, inline);
    else this.fail((canQuote) => `unknown option ${canQuote ? quote(name) : `in argument ${index + 1}`}`);
    return 1;
  }

  private takeOption(flag: Flag, inline: string | undefined, argv: readonly string[], index: number): number {
    this.checkRepetition(flag);
    const { key, option } = flag;
    return option.type === 'boolean'
      ? this.takeBoolean(flag, inline, argv[index + 1])
      : this.takeValue(key, option, inline, argv, index);
  }

  private checkRepetition({ key, option }: Flag): void {
    if (!this.values.has(key)) return;
    if (option.once) this.failForRepetition(key, option);
    else this.repeated.add(key);
  }

  private failForRepetition(key: string, option: Option): void {
    this.fail(() => `option '${flagLabel(key, option)}' cannot be repeated`);
  }

  private takeBoolean({ key, negated, option }: Flag, inline: string | undefined, following?: string): number {
    const detached =
      inline === undefined && !negated && isBooleanLiteral(following) && inherited(this.scope, 'detachedBooleans');
    const literal = detached ? following : inline;
    const canBeFalse = !('negation' in option && option.negation === 'forbid');
    if (literal === undefined) this.storeBoolean(key, option, !negated);
    else if (!negated && (literal === 'true' || (literal === 'false' && canBeFalse)))
      this.storeBoolean(key, option, literal === 'true');
    else this.failForValue(flagLabel(key, option), literal);
    return detached ? 2 : 1;
  }

  private takeValue(
    key: string,
    option: ValuedOption,
    inline: string | undefined,
    argv: readonly string[],
    index: number
  ): number {
    let next = index + 1;
    const inlineOnly = option.valueOptional === 'inline';
    if (inline !== undefined) {
      this.storeOption(key, option, inline);
    } else if (!inlineOnly && next < argv.length && (option.allowDashValue || isWord(argv[next]!))) {
      this.storeOption(key, option, argv[next++]!);
    } else if (option.valueOptional) {
      this.recordReading(key, option, undefined);
      this.values.set(key, option.multiple ? [...((this.values.get(key) as unknown[]) ?? []), true] : true);
    } else {
      this.failForMissing(key, option);
    }
    if (option.multiple === 'greedy' && !inlineOnly) {
      while (next < argv.length && isWord(argv[next]!)) this.storeOption(key, option, argv[next++]!);
    }
    return next - index;
  }

  private storeOption(key: string, option: ValuedOption, value: string): void {
    const label = (): string => `option '${flagLabel(key, option)}' argument`;
    this.recordReading(key, option, value);
    if (!option.multiple) {
      this.values.set(key, this.convert(option, value, this.values.get(key), label));
      return;
    }
    const list = (this.values.get(key) as unknown[] | undefined) ?? [];
    list.push(this.convert(option, value, list.at(-1), label));
    this.values.set(key, list);
  }

  private storeBoolean(key: string, option: Option, value: boolean): void {
    this.recordReading(key, option, String(value));
    this.values.set(key, value);
  }

  private recordReading(key: string, option: Option, text: string | undefined): void {
    const readings = this.readings.get(key) ?? [];
    const last = readings.at(-1);
    // The value of a parent's different definition is nothing to add to, or to pass to `parse`.
    if (last && !readsAlike(option, last.option)) this.values.delete(key);
    readings.push({ option, text });
    this.readings.set(key, readings);
  }

  private checkReadings(): void {
    for (const [key, readings] of this.readings) {
      const definition = definitionOf(this.scope, key);
      for (const { option, text } of readings) {
        if (option !== definition) this.checkReading(key, definition, option, text);
      }
    }
  }

  private checkReading(key: string, definition: Option, reader: Option, text: string | undefined): void {
    if (!readsAlike(definition, reader)) {
      // The checks that follow must not add to a value of the wrong shape.
      this.values.delete(key);
      const { command, options } = this.scope;
      this.fail(() =>
        options.get(key) === definition
          ? `option '${flagLabel(key, definition)}' must be given after '${command.name}'`
          : `argument '${key}' of '${command.name}' cannot be given as an option`
      );
    } else if (definition.type === 'boolean') {
      if (definition.negation === (text === 'true' ? 'only' : 'forbid')) {
        this.failForValue(flagLabel(key, { ...definition, negation: 'allow' }), String(text));
      }
    } else if (text === undefined) {
      if (!definition.valueOptional) this.failForMissing(key, definition);
    } else if (definition.type === 'string' && definition.choices && !definition.choices.includes(text)) {
      this.failForChoice(definition, text, `option '${flagLabel(key, definition)}' argument`);
    }
  }

  private convert(
    definition: Positional | ValuedOption,
    value: string,
    previous: unknown,
    label: () => string
  ): unknown {
    const invalid = (reason: string, isPublic: boolean): void => this.failForInvalid(label(), value, reason, isPublic);
    if (definition.type === 'number') {
      const number = toNumber(value);
      if (number === undefined) invalid('Expected a number.', true);
      return number;
    }
    if (definition.choices && !definition.choices.includes(value)) {
      this.failForChoice(definition, value, label());
      return value;
    }
    if (!definition.parse) return value;
    try {
      return definition.parse(value, previous);
    } catch (error) {
      // `JSON.parse` and the like quote the value in their messages. Only a `UsageError` is worded for the user.
      invalid(messageOf(error), error instanceof UsageError && !definition.secret);
      return undefined;
    }
  }

  private assignWords(): [string, Positional][] {
    const { command } = this.scope;
    const positionals = Object.entries(command.positionals ?? {});
    const words = [...this.words];
    for (const [key, positional] of positionals) {
      const label = (): string => `argument '${key}' value`;
      if (positional.variadic) {
        const list = (this.values.get(key) as unknown[] | undefined) ?? [];
        for (const word of words.splice(0)) list.push(this.convert(positional, word, list.at(-1), label));
        if (list.length > 0) this.values.set(key, list);
      } else if (words.length > 0 && !this.values.has(key)) {
        this.values.set(key, this.convert(positional, words.shift()!, undefined, label));
      }
    }
    if (words.length > 0) this.failForExcess(this.words.length - words.length);
    return positionals;
  }

  private failForExcess(limit: number): void {
    const { command } = this.scope;
    this.fail((canQuote) => {
      const given = canQuote ? `: ${this.words.map(escapeControls).join(', ')}` : '';
      return `too many arguments for '${command.name}'. Expected ${limit} argument${limit === 1 ? '' : 's'} but got ${this.words.length}${given}.`;
    });
  }

  private applyDefaults(definitions: readonly [string, Option | Positional][]): void {
    for (const [key, definition] of definitions) {
      if (this.values.has(key)) continue;
      if (definition.default !== undefined) {
        this.values.set(key, Array.isArray(definition.default) ? [...definition.default] : definition.default);
      } else if ('negation' in definition && definition.negation === 'only') this.values.set(key, true);
      else if ('variadic' in definition && definition.variadic) this.values.set(key, []);
    }
  }

  private completeOption(key: string, option: Option): void {
    if (this.values.has(key)) {
      const conflict = option.conflicts?.find((other) => this.values.has(other));
      const other = conflict === undefined ? undefined : this.scope.options.get(conflict);
      if (other) {
        this.fail(
          () => `option '${flagLabel(key, option)}' cannot be used with option '${flagLabel(conflict!, other)}'`
        );
      }
      return;
    }
    if (option.required) this.fail(() => `required option '${flagLabel(key, option)}' not specified`);
  }

  private completePositional(key: string, positional: Positional): void {
    if (positional.required && !this.values.has(key)) this.fail(() => `missing required argument '${key}'`);
  }

  private enterDefaultCommand(): boolean {
    const { command } = this.scope;
    const child = command.commands?.find(({ name }) => name === command.defaultCommand);
    if (!child || this.words.length > 0) return false;
    this.firstUnnamed ??= command;
    this.scope = enterCommand(this.scope, child);
    return true;
  }

  private failForChoice({ choices = [], secret }: StringValued, value: string, label: string): void {
    this.failForInvalid(label, value, `Allowed choices are ${choices.join(', ')}.`, !secret);
  }

  private failForInvalid(label: string, value: string, reason: string, isPublic: boolean): void {
    this.fail((canQuote) => {
      if (canQuote) return `${label} ${quote(value)} is invalid. ${reason}`;
      return isPublic ? `${label} is invalid. ${reason}` : `${label} is invalid.`;
    });
  }

  private failForMissing(key: string, option: Option): void {
    this.fail(() => `option '${flagLabel(key, option)}' argument missing`);
  }

  private failForValue(label: string, value: string): void {
    this.fail((canQuote) => `option '${label}' does not take ${canQuote ? `the value ${quote(value)}` : 'this value'}`);
  }

  private fail(describe: DescribeError): void {
    this.describeFirstError ??= describe;
  }
}

/** Whether the argument is a value rather than an option: `-` and negative numbers are values. */
function isWord(token: string): boolean {
  return !token.startsWith('-') || token === '-' || toNumber(token) !== undefined;
}

function isBooleanLiteral(text: string | undefined): boolean {
  return text === 'true' || text === 'false';
}

function toNumber(text: string): number | undefined {
  const number = text.trim() === '' ? Number.NaN : Number(text);
  return Number.isFinite(number) ? number : undefined;
}

/** Arguments can hold escape sequences that would control the terminal. */
function escapeControls(text: string): string {
  return text.replaceAll(/\p{Cc}/gu, (character) => `\\x${character.codePointAt(0)!.toString(16).padStart(2, '0')}`);
}

function quote(text: string): string {
  return `'${escapeControls(text)}'`;
}
