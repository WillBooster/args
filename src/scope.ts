import type { Command, Option, Positional } from './types.js';

export interface Flag {
  key: string;
  option: Option;
  negated: boolean;
}

/** The selected command, its ancestors, and the options that they accept together. */
export interface Scope {
  path: readonly [Command, ...Command[]];
  command: Command;
  options: ReadonlyMap<string, Option>;
  /** Keys of the options that are `named` positionals. */
  namedPositionals: ReadonlySet<string>;
  flags: ReadonlyMap<string, Flag>;
}

export function createScope(root: Command): Scope {
  return extendScope([root]);
}

export function enterCommand(scope: Scope, command: Command): Scope {
  return extendScope([...scope.path, command], scope);
}

/** The value of an inherited setting. */
export function inherited<K extends keyof Command>(scope: Scope, key: K): Command[K] | undefined {
  return inheritedFrom(scope, key)?.[key];
}

/** The closest command that has the inherited setting. */
export function inheritedFrom(scope: Scope, key: keyof Command): Command | undefined {
  return scope.path.findLast((command) => command[key] !== undefined);
}

/**
 * Whether the command line can hold a secret: one of the selected command, of its parents, or of a subcommand whose name
 * can be missing or misspelled. Those are below the selected command, or below the parent that chose its default command.
 */
export function canHoldSecret({ command, path }: Scope, firstUnnamed: Command = command): boolean {
  // The loop also visits what it adds. A set ends it when command lists contain each other.
  const reachable = new Set([firstUnnamed]);
  for (const { commands = [] } of reachable) for (const child of commands) reachable.add(child);
  return [...path, ...reachable].some(declaresSecret);
}

function declaresSecret({ options = {}, positionals = {} }: Command): boolean {
  return [...Object.values(options), ...Object.values(positionals)].some(
    (definition) => 'secret' in definition && definition.secret
  );
}

export function isRunnable(command: Command): boolean {
  return !command.commands || command.run !== undefined || hasPositionals(command);
}

export function hasPositionals({ positionals = {} }: Command): boolean {
  return Object.keys(positionals).length > 0;
}

/**
 * Whether the option can be given again even where `repeatedOptions` is `'error'`. A `named` positional never can,
 * whatever its definition carries along. The definition is read only here, because reading it can depend on `parse`.
 */
export function canBeRepeated({ namedPositionals, options }: Scope, key: string): boolean {
  const option = options.get(key);
  if (!option || namedPositionals.has(key)) return false;
  return option.once === undefined ? option.type !== 'boolean' && Boolean(option.multiple) : !option.once;
}

/** What reads the value of a key that was given as an option: an option, or a positional that replaced it. */
export function definitionOf({ options, path }: Scope, key: string): Option {
  const command = path.findLast(({ positionals = {} }) => Object.hasOwn(positionals, key));
  return options.get(key) ?? toOption(command!.positionals![key]!);
}

/** Whether the definition replacing a parent's one of an option can also give the value that the parent's one read. */
export function canReplace(option: Option, replaced: Option, value: unknown): boolean {
  if (option === replaced) return true;
  if (option.type === 'boolean') return replaced.type === 'boolean' && option.negation !== (value ? 'only' : 'forbid');
  if (option.type !== replaced.type || Boolean(option.multiple) !== Boolean(replaced.multiple)) return false;

  const values = option.multiple ? (value as unknown[]) : [value];
  if (replaced.valueOptional && !option.valueOptional && values.includes(true)) return false;
  if (option.type === 'number' || replaced.type === 'number') return true;
  const { choices, parse } = option;
  if (parse !== replaced.parse) return false;
  // What `parse` returned cannot be compared with the choices, which are what it takes.
  const chosen = parse ? replaced.choices : values.filter((item) => item !== true);
  return !choices || Boolean(chosen?.every((choice) => choices.includes(choice as string)));
}

export function longName(key: string): string {
  return key.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
}

export function aliasesOf({ alias = [] }: { alias?: string | readonly string[] }): readonly string[] {
  return typeof alias === 'string' ? [alias] : alias;
}

function extendScope(path: readonly [Command, ...Command[]], parent?: Scope): Scope {
  const command = path.at(-1)!;
  validateStructure(command);

  const own = collectOwnOptions(command);
  // A positional of a parent does not clash, even a `named` one: a subcommand can take the same argument.
  const parents = path.slice(0, -1);
  const clash = Object.keys(command.positionals ?? {}).find((key) =>
    parents.some(({ options = {} }) => Object.hasOwn(options, key))
  );
  if (clash) {
    throw new Error(`Command '${command.name}' has a positional with the key of the parent option '${clash}'.`);
  }

  const ownFlags = new Map<string, Flag>();
  for (const [key, option] of own) {
    for (const [name, flag] of flagsOf(key, option)) {
      if (ownFlags.has(name)) throw new Error(`Command '${command.name}' defines ${name} twice.`);
      ownFlags.set(name, flag);
    }
  }

  // A command can redeclare an inherited option, or take it as a positional. Its old spellings must then disappear.
  const isPositional = (key: string): boolean => Object.hasOwn(command.positionals ?? {}, key);
  const kept = [...(parent?.options ?? [])].filter(([key]) => !own.has(key) && !isPositional(key));
  const ownNamed = [...own.keys()].filter((key) => isPositional(key));
  return {
    path,
    command,
    options: new Map([...own, ...kept]),
    namedPositionals: new Set([
      ...ownNamed,
      ...kept.map(([key]) => key).filter((key) => parent?.namedPositionals.has(key)),
    ]),
    flags: new Map([...kept.flatMap(([key, option]) => flagsOf(key, option)), ...ownFlags]),
  };
}

function collectOwnOptions(command: Command): Map<string, Option> {
  const options = new Map(Object.entries(command.options ?? {}));
  for (const [key, positional] of Object.entries(command.positionals ?? {})) {
    assertKey(command, key);
    if (options.has(key)) throw new Error(`Command '${command.name}' defines '${key}' twice.`);
    if (positional.named) options.set(key, toOption(positional));
  }
  for (const key of options.keys()) assertKey(command, key);
  return options;
}

function toOption({ variadic, required: _, default: __, ...positional }: Positional): Option {
  return { ...positional, multiple: variadic && 'greedy' };
}

function flagsOf(key: string, option: Option): [string, Flag][] {
  const names = [...new Set([key.length > 1 ? longName(key) : key, key, ...aliasesOf(option)])];
  const negation = option.type === 'boolean' ? (option.negation ?? 'allow') : 'forbid';
  return names.flatMap((name): [string, Flag][] => {
    const long = name.length > 1;
    const flags: [string, Flag][] = [];
    if (negation !== 'only') flags.push([`${long ? '--' : '-'}${name}`, { key, option, negated: false }]);
    if (negation !== 'forbid' && long) flags.push([`--no-${name}`, { key, option, negated: true }]);
    return flags;
  });
}

function validateStructure(command: Command): void {
  if (command.defaultCommand !== undefined) {
    if (!command.commands?.some(({ name }) => name === command.defaultCommand)) {
      throw new Error(`Command '${command.name}' has no subcommand '${command.defaultCommand}'.`);
    }
    if (command.positionals || command.run) {
      throw new Error(`Command '${command.name}' needs no 'positionals' or 'run' besides 'defaultCommand'.`);
    }
  }

  const positionals = Object.values(command.positionals ?? {});
  for (const [index, positional] of positionals.entries()) {
    const previous = positionals[index - 1];
    if (previous?.variadic || (positional.required && previous && !previous.required)) {
      throw new Error(`Command '${command.name}' has a positional that can never be given.`);
    }
  }
}

function assertKey(command: Command, key: string): void {
  if (!/^[a-z][a-zA-Z0-9]*$/u.test(key)) {
    throw new Error(`Command '${command.name}' has the key '${key}', which is not in camelCase.`);
  }
}
