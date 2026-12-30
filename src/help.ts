import { aliasesOf, inherited, isRunnable, longName, type Scope } from './scope.js';
import type { Command, Option, Positional } from './types.js';

const width = 80;
/** Descriptions start at the same column unless a term is longer than this. */
const maxTermWidth = 32;

type Row = [term: string, description: string];

export function renderHelp(scope: Scope, compact = false): string {
  const { command, options } = scope;
  const positionals = Object.entries(command.positionals ?? {});
  const formatSection = compact ? renderCompactSection : renderSection;
  const compactOptions = compact ? options : undefined;
  const usageLine = formatUsage(scope);

  return `${[
    compact ? usageLine : wrap(usageLine, 2),
    compact && renderParsingRules(scope),
    command.description && (compact ? command.description : wrap(command.description, 0)),
    formatSection(
      compact ? 'Args' : 'Arguments',
      positionals.map(([key, positional]) => [longName(key), describe(positional, compactOptions)])
    ),
    formatSection('Commands', commandRows(command, compact)),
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

function commandRows(command: Command, compact: boolean): Row[] {
  return (command.commands ?? []).map(({ name, aliases = [], description = '' }) => {
    const text = compact ? (description.split('\n', 1)[0] ?? '') : description;
    return [
      [name, ...aliases].join(', '),
      name === command.defaultCommand ? `${text} (default command)`.trimStart() : text,
    ];
  });
}

function optionRows(scope: Scope, compact: boolean): Row[] {
  const compactOptions = compact ? scope.options : undefined;
  const versionAlias = inherited(scope, 'versionAlias');
  const rows: Row[] = [...scope.options]
    .filter(([, option]) => !option.hidden)
    .map(([key, option]) => [flagLabel(key, option), describe(option, compactOptions)]);
  if (inherited(scope, 'version') !== undefined) {
    rows.push([`${versionAlias ? `-${versionAlias}, ` : ''}--version`, 'Print the version']);
  }
  if (!compact) rows.push([scope.flags.has('-h') ? '--help' : '-h, --help', 'Print this help']);
  return rows;
}

function renderParsingRules(scope: Scope): string {
  const unknown = inherited(scope, 'unknownOptions');
  const rules = [
    inherited(scope, 'doubleDash') === 'separate' && '-- forwards remaining args',
    scope.command.optionsFirst && 'options must precede first positional',
    unknown === 'positional' && 'unknown options kept as positionals',
    unknown === 'separate' && 'unknown options forwarded',
    inherited(scope, 'detachedBooleans') && 'booleans accept separate true/false',
  ].filter(Boolean);
  return rules.length > 0 ? `Parsing: ${rules.join('; ')}` : '';
}

function describe(definition: Option | Positional, compactOptions?: ReadonlyMap<string, Option>): string {
  const secret = 'secret' in definition && definition.secret;
  const conflicts = compactOptions ? visibleConflicts(definition, compactOptions) : [];
  const notes = [
    definition.required && 'required',
    'multiple' in definition && definition.multiple === true && 'repeatable',
    compactOptions && 'once' in definition && definition.once && 'once',
    compactOptions && definition.type === 'boolean' && definition.negation === 'forbid' && 'no negation',
    compactOptions && 'allowDashValue' in definition && definition.allowDashValue && 'allow-dash',
    !secret && 'choices' in definition && definition.choices && `choices: ${definition.choices.join(', ')}`,
    !secret && definition.default !== undefined && `default: ${JSON.stringify(definition.default)}`,
    conflicts.length > 0 && `conflicts: ${conflicts.join(', ')}`,
  ].filter(Boolean);
  return [definition.description, notes.length > 0 && `(${notes.join('; ')})`].filter(Boolean).join(' ');
}

function visibleConflicts(definition: Option | Positional, options: ReadonlyMap<string, Option>): string[] {
  if (!('conflicts' in definition) || !definition.conflicts) return [];
  const flags: string[] = [];
  for (const key of definition.conflicts) {
    const other = options.get(key);
    if (other && !other.hidden) flags.push(primaryFlag(key, other));
  }
  return flags;
}

function primaryFlag(key: string, option: Option): string {
  if (key.length === 1) return `-${key}`;
  const negated = option.type === 'boolean' && option.negation === 'only';
  return `--${negated ? 'no-' : ''}${longName(key)}`;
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
