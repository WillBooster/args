import { aliasesOf, inherited, isRunnable, longName, type Scope } from './scope.js';
import type { Option, Positional } from './types.js';

const width = 80;
/** Descriptions start at the same column unless a term is longer than this. */
const maxTermWidth = 32;

type Row = [term: string, description: string];

export function renderHelp(scope: Scope): string {
  const { command, options, path } = scope;
  const positionals = Object.entries(command.positionals ?? {});
  const commands = command.commands ?? [];
  const visibleOptions = [...options].filter(([, option]) => !option.hidden);
  const usage = [
    ...path.map(({ name }) => name),
    '[options]',
    ...(commands.length > 0 ? [isRunnable(command) || command.defaultCommand ? '[command]' : '<command>'] : []),
    ...positionals.map(([key, { required, variadic }]) => {
      const name = `${longName(key)}${variadic ? '...' : ''}`;
      return required ? `<${name}>` : `[${name}]`;
    }),
  ];
  const versionAlias = inherited(scope, 'versionAlias');

  return `${[
    wrap(`Usage: ${usage.join(' ')}`, 2),
    command.description && wrap(command.description, 0),
    renderSection(
      'Arguments',
      positionals.map(([key, positional]) => [longName(key), describe(positional)])
    ),
    renderSection(
      'Commands',
      commands.map(({ name, aliases = [], description = '' }) => [
        [name, ...aliases].join(', '),
        name === command.defaultCommand ? `${description} (default command)`.trimStart() : description,
      ])
    ),
    renderSection('Options', [
      ...visibleOptions.map(([key, option]): Row => [flagLabel(key, option), describe(option)]),
      ...(inherited(scope, 'version') === undefined
        ? []
        : [[`${versionAlias ? `-${versionAlias}, ` : ''}--version`, 'Print the version'] satisfies Row]),
      [scope.flags.has('-h') ? '--help' : '-h, --help', 'Print this help'],
    ]),
    command.epilogue,
  ]
    .filter(Boolean)
    .join('\n\n')}\n`;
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

function describe(definition: Option | Positional): string {
  const secret = definition.type !== 'boolean' && definition.secret;
  const notes = [
    definition.required && 'required',
    'multiple' in definition && definition.multiple === true && 'repeatable',
    !secret && 'choices' in definition && definition.choices && `choices: ${definition.choices.join(', ')}`,
    !secret && definition.default !== undefined && `default: ${JSON.stringify(definition.default)}`,
  ].filter(Boolean);
  return [definition.description, notes.length > 0 && `(${notes.join('; ')})`].filter(Boolean).join(' ');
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
