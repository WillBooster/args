import { aliasesOf, inherited, isRunnable, longName, type Scope } from './scope.js';
import type { Command, Option, Positional } from './types.js';

const width = 80;
/** Descriptions start at the same column unless a term is longer than this. */
const maxTermWidth = 32;

type Row = [term: string, description: string];

export function renderHelp(scope: Scope, compact = false): string {
  const { command } = scope;
  const positionals = Object.entries(command.positionals ?? {});
  const formatSection = compact ? renderCompactSection : renderSection;
  const compactScope = compact ? scope : undefined;
  const usageLine = formatUsage(scope);

  return `${[
    compact ? usageLine : wrap(usageLine, 2),
    compact && renderParsingRules(scope),
    command.description && (compact ? command.description : wrap(command.description, 0)),
    formatSection(
      compact ? 'Args' : 'Arguments',
      positionals.map(([key, positional]) => [longName(key), describe(positional, compactScope)])
    ),
    formatSection('Commands', commandRows(command)),
    formatSection('Options', optionRows(scope, compact)),
    command.epilogue,
  ]
    .filter(Boolean)
    .join(compact ? '\n' : '\n\n')}\n`;
}

/** How the help and the error messages show an option, e.g. `-o, --out-dir <path>`. */
export function flagLabel(key: string, option: Option): string {
  const names = [...aliasesOf(option), longName(key)].toSorted((left, right) => left.length - right.length);
  const negated = option.type === 'boolean' && option.negation === 'only';
  const flags = names.map((name) => (name.length === 1 ? `-${name}` : `--${negated ? 'no-' : ''}${name}`)).join(', ');
  if (option.type === 'boolean') return flags;

  const name = option.placeholder ?? option.type;
  if (option.valueOptional === 'inline') return `${flags}[=<${name}>]`;
  const value = `${name}${option.multiple === 'greedy' ? '...' : ''}`;
  return option.valueOptional ? `${flags} [${value}]` : `${flags} <${value}>`;
}

function formatUsage({ command, path }: Scope): string {
  const positionals = Object.entries(command.positionals ?? {});
  const commands = command.commands ?? [];
  const parts = [
    ...path.map(({ name }) => name),
    '[options]',
    ...(commands.length > 0 ? [isRunnable(command) || command.defaultCommand ? '[command]' : '<command>'] : []),
    ...positionals.map(([key, { required, variadic }]) => {
      const name = `${longName(key)}${variadic ? '...' : ''}`;
      return required ? `<${name}>` : `[${name}]`;
    }),
  ];
  return `Usage: ${parts.join(' ')}`;
}

function commandRows(command: Command): Row[] {
  return (command.commands ?? []).map(({ name, aliases = [], description = '' }) => [
    [name, ...aliases].join(', '),
    name === command.defaultCommand ? `${description} (default command)`.trimStart() : description,
  ]);
}

function optionRows(scope: Scope, compact: boolean): Row[] {
  const compactScope = compact ? scope : undefined;
  const versionAlias = inherited(scope, 'versionAlias');
  const rows: Row[] = [...scope.options]
    .filter(([, option]) => !option.hidden)
    .map(([key, option]) => [flagLabel(key, option), describe(option, compactScope)]);
  if (inherited(scope, 'version') !== undefined) {
    rows.push([`${versionAlias ? `-${versionAlias}, ` : ''}--version`, 'Print the version']);
  }
  if (!compact) rows.push([scope.flags.has('-h') ? '--help' : '-h, --help', 'Print this help']);
  return rows;
}

function renderParsingRules(scope: Scope): string {
  const optionsFirst = Boolean(scope.command.optionsFirst);
  const beforePositional = optionsFirst ? ' before the first positional' : '';
  const rules = [
    doubleDashRule(scope, beforePositional),
    optionsFirst && 'everything from the first positional on is literal, including options and --',
    unknownOptionsRule(scope, beforePositional),
    inherited(scope, 'detachedBooleans') && 'positive booleans accept separate true/false (true only with no negation)',
  ].filter(Boolean);
  return rules.length > 0 ? `Parsing: ${rules.join('; ')}` : '';
}

function doubleDashRule(scope: Scope, beforePositional: string): string | false {
  const rootSeparate = inherited(scope, 'doubleDash') === 'separate';
  const defaultChild = defaultSubcommand(scope.command);
  if (!defaultChild) return rootSeparate && `--${beforePositional} forwards remaining args`;

  const defaultSeparate = (defaultChild.doubleDash ?? inherited(scope, 'doubleDash')) === 'separate';
  const defaultBefore = defaultChild.optionsFirst ? ' before the first positional' : beforePositional;
  if (defaultSeparate === rootSeparate) return defaultSeparate && `--${defaultBefore} forwards remaining args`;
  if (defaultSeparate) {
    return `--${defaultBefore} forwards remaining args for default command '${defaultChild.name}'`;
  }
  const otherSeparate = (scope.command.commands ?? []).some(
    (child) => child !== defaultChild && (child.doubleDash ?? 'separate') === 'separate'
  );
  return otherSeparate && `-- forwards remaining args for subcommands except default '${defaultChild.name}'`;
}

function unknownOptionsRule(scope: Scope, beforePositional: string): string | false {
  const rootUnknown = inherited(scope, 'unknownOptions');
  const chain = defaultCommandChain(scope.command);
  const defaultLeaf = chain.at(-1);
  if (!defaultLeaf) return describeUnknownOptions(rootUnknown, beforePositional);

  const defaultUnknown = chain.findLast((cmd) => cmd.unknownOptions !== undefined)?.unknownOptions ?? rootUnknown;
  const defaultBefore = defaultLeaf.optionsFirst ? ' before the first positional' : beforePositional;
  if (defaultUnknown === rootUnknown) return describeUnknownOptions(defaultUnknown, defaultBefore);

  const defaultChild = chain[0]!;
  const label = chain.map(({ name }) => name).join(' ');
  const otherInherits = (scope.command.commands ?? []).some(
    (child) => child !== defaultChild && (child.unknownOptions ?? rootUnknown) === rootUnknown
  );
  const parts = [
    describeUnknownOptions(defaultUnknown, defaultBefore, ` for default command '${label}'`),
    otherInherits &&
      describeUnknownOptions(rootUnknown, beforePositional, ` for subcommands except default '${defaultChild.name}'`),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join('; ') : false;
}

function describeUnknownOptions(mode: Command['unknownOptions'], before: string, target = ''): string | false {
  if (mode === 'positional') return `unknown options kept as positionals${target}`;
  if (mode === 'separate') {
    return `unknown options${before} forwarded${target} (consuming a following word as value unless = or --no-)`;
  }
  return false;
}

function defaultCommandChain(command: Command): Command[] {
  const chain: Command[] = [];
  const seen = new Set<Command>([command]);
  for (let current = defaultSubcommand(command); current && !seen.has(current); current = defaultSubcommand(current)) {
    seen.add(current);
    chain.push(current);
  }
  return chain;
}

function defaultSubcommand(command: Command): Command | undefined {
  return command.defaultCommand === undefined
    ? undefined
    : command.commands?.find(({ name }) => name === command.defaultCommand);
}

function describe(definition: Option | Positional, compactScope?: Scope): string {
  const secret = 'secret' in definition && definition.secret;
  const conflicts = compactScope ? visibleConflicts(definition, compactScope) : [];
  const notes = [
    definition.required && 'required',
    'multiple' in definition && definition.multiple === true && 'repeatable',
    compactScope && 'once' in definition && definition.once && 'once',
    compactScope && definition.type === 'boolean' && definition.negation === 'forbid' && 'no negation',
    compactScope && 'allowDashValue' in definition && definition.allowDashValue && 'allow-dash',
    !secret && 'choices' in definition && definition.choices && `choices: ${definition.choices.join(', ')}`,
    !secret && definition.default !== undefined && `default: ${JSON.stringify(definition.default)}`,
    conflicts.length > 0 && `conflicts: ${conflicts.join(', ')}`,
  ].filter(Boolean);
  return [definition.description, notes.length > 0 && `(${notes.join('; ')})`].filter(Boolean).join(' ');
}

function visibleConflicts(definition: Option | Positional, scope: Scope): string[] {
  if (!('conflicts' in definition) || !definition.conflicts) return [];
  const flags: string[] = [];
  for (const key of definition.conflicts) {
    const other = scope.options.get(key);
    const name = other && !other.hidden ? acceptedFlag(key, scope) : undefined;
    if (name) flags.push(name);
  }
  return flags;
}

function acceptedFlag(key: string, scope: Scope): string | undefined {
  const registered = [...scope.flags].filter(([, flag]) => flag.key === key);
  const preferred = registered.filter(([, flag]) => !flag.negated);
  const pool = preferred.length > 0 ? preferred : registered;
  return (pool.find(([name]) => name.startsWith('--')) ?? pool[0])?.[0];
}

function renderCompactSection(title: string, rows: readonly Row[]): string {
  if (rows.length === 0) return '';
  const lines = rows.map(([term, description]) => {
    const singleLine = description.replaceAll(/\s*\n\s*/gu, ' ').trim();
    return singleLine ? `${term}: ${singleLine}` : term;
  });
  return `${title}:\n${lines.join('\n')}`;
}

function renderSection(title: string, rows: readonly Row[]): string {
  if (rows.length === 0) return '';
  const column = Math.max(...rows.map(([term]) => (term.length > maxTermWidth ? 0 : term.length))) + 4;
  const lines = rows.map(([term, description]) => {
    if (!description) return `  ${term}`;
    const start = `  ${term}`;
    const separator = start.length + 2 > column ? `\n${' '.repeat(column)}` : ' '.repeat(column - start.length);
    return `${start}${separator}${wrap(description, column, column)}`;
  });
  return `${title}:\n${lines.join('\n')}`;
}

/** Breaks the lines at the width, indenting every line but the first, which starts at the given column. */
function wrap(text: string, indent: number, firstColumn = 0): string {
  const margin = ' '.repeat(indent);
  return text
    .split('\n')
    .flatMap((line, index) => breakLine(line, width - indent, width - (index === 0 ? firstColumn : indent)))
    .map((line, index) => (index === 0 || line === '' ? line : margin + line))
    .join('\n');
}

function breakLine(line: string, limit: number, firstLimit: number): string[] {
  const lines: string[] = [];
  let current: string | undefined;
  for (const word of line.split(' ')) {
    if (current && current.length + 1 + word.length > (lines.length === 0 ? firstLimit : limit)) {
      lines.push(current);
      current = word;
    } else {
      current = current === undefined ? word : `${current} ${word}`;
    }
  }
  return [...lines, current ?? ''];
}
