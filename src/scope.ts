import type { Command, Option, Positional } from './types.js';

const isPositional = Symbol('isPositional');

/** An option, or a `named` positional in the form of one. */
export type ScopedOption = Option & { [isPositional]?: true };

export interface Flag {
  key: string;
  option: ScopedOption;
  negated: boolean;
}

/** The selected command, its ancestors, and the options that they accept together. */
export interface Scope {
  path: readonly [Command, ...Command[]];
  command: Command;
  options: ReadonlyMap<string, ScopedOption>;
  flags: ReadonlyMap<string, Flag>;
}

export function createScope(root: Command): Scope {
  return extendScope([root], new Map());
}

export function enterCommand(scope: Scope, command: Command): Scope {
  return extendScope([...scope.path, command], scope.options);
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

/** Whether the option can be given again even where `repeatedOptions` is `'error'`. */
export function canBeRepeated(option: ScopedOption): boolean {
  if (option[isPositional]) return false;
  return option.once === undefined ? 'multiple' in option && Boolean(option.multiple) : !option.once;
}

export function longName(key: string): string {
  return key.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
}

export function aliasesOf({ alias = [] }: { alias?: string | readonly string[] }): readonly string[] {
  return typeof alias === 'string' ? [alias] : alias;
}

function extendScope(
  path: readonly [Command, ...Command[]],
  inheritedOptions: ReadonlyMap<string, ScopedOption>
): Scope {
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

  // A command can redeclare an inherited option, whose old spellings must then disappear.
  const kept = [...inheritedOptions].filter(([key]) => !own.has(key));
  return {
    path,
    command,
    options: new Map([...own, ...kept]),
    flags: new Map([...kept.flatMap(([key, option]) => flagsOf(key, option)), ...ownFlags]),
  };
}

function collectOwnOptions(command: Command): Map<string, ScopedOption> {
  const options = new Map<string, ScopedOption>(Object.entries(command.options ?? {}));
  for (const [key, positional] of Object.entries(command.positionals ?? {})) {
    assertKey(command, key);
    if (options.has(key)) throw new Error(`Command '${command.name}' defines '${key}' twice.`);
    if (positional.named) options.set(key, toOption(positional));
  }
  for (const key of options.keys()) assertKey(command, key);
  return options;
}

function toOption({ variadic, required: _, default: __, ...positional }: Positional): ScopedOption {
  return { ...positional, multiple: variadic && 'greedy', [isPositional]: true };
}

function flagsOf(key: string, option: ScopedOption): [string, Flag][] {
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
