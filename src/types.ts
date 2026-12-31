import type { UsageError } from './errors.js';

/** Names from yargs and zod, declared so that using one is a type error instead of being ignored. */
interface ForeignNames {
  /** Use `parse`, which needs `type: 'string'`. */
  coerce?: never;
  /** Use `required`. */
  demandOption?: never;
  /** Use `description`. */
  describe?: never;
  /** Use `parse`, which needs `type: 'string'`. */
  schema?: never;
  /** Use `parse`, which needs `type: 'string'`, or `check` of the command. */
  validate?: never;
}

interface CommonOption extends ForeignNames {
  /** Other spellings: a single letter becomes `-x`, and a longer name `--name`. */
  alias?: string | readonly string[];
  description?: string;
  /** Leaves the option out of the help. */
  hidden?: boolean;
  /**
   * Whether a second occurrence in any spelling, `--no-name` included, is rejected (`true`) or allowed (`false`). By
   * default, it is allowed with `multiple`, and `repeatedOptions` of the command decides otherwise. When it is allowed,
   * `multiple` collects the occurrences, and without it the last one wins, whose `parse` gets the previous result and
   * can combine both.
   */
  once?: boolean;
  /** Keys of options that cannot be given together with this one. */
  conflicts?: readonly string[];
}

export interface BooleanOption extends CommonOption {
  type: 'boolean';
  default?: boolean;
  required?: boolean;
  /**
   * Whether `--no-name` is accepted: `'allow'` (default), `'forbid'`, which rejects the value `false` too, or
   * `'only'`, which accepts nothing but `--no-name` and makes the value `true` when it is absent. A subcommand that
   * defines the option again replaces this setting.
   */
  negation?: 'allow' | 'forbid' | 'only';
}

interface Secrecy {
  /**
   * Keeps the value, the default, the choices, and the message that `parse` throws out of the help and the error
   * messages. No error message then quotes the command line, in this command, its subcommands, and its parents, because
   * the value can end up anywhere on a malformed one. There, `parse` of another option must throw a `UsageError` for its
   * message to be shown. Neither that message nor what `check` throws may contain a value.
   */
  secret?: boolean;
}

interface ValueOption extends CommonOption, Secrecy {
  required?: boolean;
  /**
   * Collects an array: `true` takes one value per occurrence, and `'greedy'` takes every following word up to the
   * next option or `--`. The values given replace the default.
   */
  multiple?: boolean | 'greedy';
  /**
   * Makes the value optional: an occurrence without a value yields `true`. With `'inline'`, only `--name=value`,
   * `-n=value`, and `-nvalue` give a value, so that a positional can follow the option. `multiple: 'greedy'` then takes
   * no words either.
   */
  valueOptional?: boolean | 'inline';
  /** Takes the next argument as the value even when it starts with a dash, instead of reporting a missing value. */
  allowDashValue?: boolean;
  /** Name of the value in the help and in error messages. */
  placeholder?: string;
}

interface StringValue {
  type: 'string';
  choices?: readonly string[];
  /**
   * Converts one value, and rejects it by throwing. `previous` is what this function returned for the preceding
   * occurrence, or `undefined`.
   */
  parse?(value: string, previous: unknown): unknown;
  default?: unknown;
}

interface NumberValue {
  type: 'number';
  default?: number | readonly number[];
}

export interface StringOption extends ValueOption, StringValue {}
export interface NumberOption extends ValueOption, NumberValue {}
export type Option = BooleanOption | StringOption | NumberOption;

interface CommonPositional extends ForeignNames, Secrecy {
  description?: string;
  required?: boolean;
  /** Takes all the remaining words as an array. Only the last positional can be variadic. */
  variadic?: boolean;
  /** Also accepts the value as `--name <value>`. */
  named?: boolean;
  alias?: string | readonly string[];
}

export interface StringPositional extends CommonPositional, StringValue {}
export interface NumberPositional extends CommonPositional, NumberValue {}
export type Positional = StringPositional | NumberPositional;

/** Options by camelCase key. The key `outDir` is given as `--out-dir` or `--outDir`, and the key `c` as `-c`. */
export type Options = Readonly<Record<string, Option>>;
/** Positionals by camelCase key, in the order they are given. */
export type Positionals = Readonly<Record<string, Positional>>;

export interface Context {
  /** Names of the selected subcommands, without the root command. */
  path: readonly string[];
  /** Arguments after `--` when `doubleDash` is `'separate'`. */
  rest: readonly string[];
  /** Unknown options as they were given when `unknownOptions` is `'separate'`. */
  unknown: readonly string[];
}

export interface Command<O extends Options = Options, P extends Positionals = Positionals> {
  name: string;
  aliases?: readonly string[];
  description?: string;
  /** Text printed at the end of the help. */
  epilogue?: string;
  /** Text that `--version` prints. Without it, `--version` is an unknown option. */
  version?: string;
  /** Single letter that also prints the version, e.g. `'v'` for `-v`. */
  versionAlias?: string;
  /** Options of this command. Its subcommands accept them too. */
  options?: O;
  positionals?: P;
  commands?: readonly Command[];
  /** Name of the subcommand that is selected when the first word names no subcommand. */
  defaultCommand?: string;
  /**
   * What to do with an unknown option: report it (`'error'`, default), keep it among the positionals in its place
   * (`'positional'`), or collect it in `context.unknown` together with the word that follows it, which is assumed to be
   * its value (`'separate'`). Subcommands inherit it.
   */
  unknownOptions?: 'error' | 'positional' | 'separate';
  /**
   * What to do with the arguments after `--`: treat them as positionals (`'positional'`, default), or leave them in
   * `context.rest` (`'separate'`). Subcommands inherit it.
   */
  doubleDash?: 'positional' | 'separate';
  /** Takes everything from the first positional on, options and `--` included, as positionals. */
  optionsFirst?: boolean;
  /**
   * Lets a boolean option take a following `true` or `false`, as in `--flag false`, which is an error when the option
   * forbids its negation. Subcommands inherit it.
   */
  detachedBooleans?: boolean;
  /**
   * What to do with an option or a `named` positional that is given again: report it (`'error'`), or allow it (`'last'`,
   * default), where the last one wins unless `parse` or a `variadic` positional combines the values. An option with
   * `multiple` or `once` follows those instead. Subcommands inherit it, and the setting of the selected command also
   * counts for the options before its name.
   */
  repeatedOptions?: 'last' | 'error';
  /** Runs after parsing and before `check` and `run`, also when a subcommand is selected. */
  before?(args: Args<O, P>, context: Context): void | Promise<void>;
  /** Rejects a combination of arguments by throwing. */
  check?(args: Args<O, P>, context: Context): void | Promise<void>;
  run?(args: Args<O, P>, context: Context): void | Promise<void>;
  /**
   * Observes a usage error before it is reported, and may change its `message`, `exitCode`, and `footer`.
   * Throwing another error rejects the promise of `runCli` instead of ending the process. Subcommands without their
   * own hook inherit it.
   */
  onUsageError?(error: UsageError): void;
}

/** The arguments a command receives. */
export type Args<O extends Options, P extends Positionals = Positionals> = Simplify<
  (string extends keyof O ? unknown : OptionValues<O>) & (string extends keyof P ? unknown : PositionalValues<P>)
>;

/** The arguments that `run` of the given command receives. */
export type ArgsOf<C> = C extends Command<infer O, infer P> ? Args<O, P> : never;

type OptionValues<O extends Options> = {
  -readonly [K in keyof O as IsPresent<O[K]> extends true ? K : never]: OptionValue<O[K]>;
} & {
  -readonly [K in keyof O as IsPresent<O[K]> extends true ? never : K]?: OptionValue<O[K]>;
};

type PositionalValues<P extends Positionals> = {
  -readonly [K in keyof P as IsPresentPositional<P[K]> extends true ? K : never]: PositionalValue<P[K]>;
} & {
  -readonly [K in keyof P as IsPresentPositional<P[K]> extends true ? never : K]?: PositionalValue<P[K]>;
};

type IsPresent<D> = D extends { required: true } | { default: unknown } | { negation: 'only' } ? true : false;
type IsPresentPositional<D> = D extends { variadic: true } ? true : IsPresent<D>;

type OptionValue<D> = D extends { type: 'boolean' }
  ? boolean
  : D extends { multiple: true | 'greedy' }
    ? Occurrence<D>[]
    : Occurrence<D> | DefaultValue<D>;

type PositionalValue<D> = D extends { variadic: true } ? Scalar<D>[] : Scalar<D> | DefaultValue<D>;

type Occurrence<D> = Scalar<D> | (D extends { valueOptional: true | 'inline' } ? true : never);

type Scalar<D> = D extends { type: 'number' }
  ? number
  : D extends { parse(value: string, previous: unknown): infer T }
    ? T
    : D extends { choices: readonly (infer T)[] }
      ? T
      : string;

type DefaultValue<D> = D extends { default: infer T } ? T : never;

type Simplify<T> = { [K in keyof T]: T[K] } & {};
