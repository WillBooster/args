import { aliasesOf, canBeRepeated, inherited, isRunnable, longName, type Scope } from './scope.js';
import type { Command, Option, Positional } from './types.js';

const width = 80;
/** Descriptions start at the same column unless a term is longer than this. */
const maxTermWidth = 32;

type Row = [term: string, description: string];

interface BooleanSummary {
  hasPositive: boolean;
  hasNegatable: boolean;
  hasForbidden: boolean;
  hasLongNegation: boolean;
  shadowedNegations: Map<string, string[]>;
  orphanNegations: Map<string, string[]>;
  booleanPolarity: Map<string, 'negation-only' | 'positive-no-prefix'>;
}

/** What only the row of an option in the compact help tells. */
interface CompactOptionExtras {
  repeatable: boolean;
  optionKey?: string;
  shadowedNegations?: readonly string[];
  orphanNegations?: readonly string[];
  booleanPolarity?: 'negation-only' | 'positive-no-prefix';
}

export function renderHelp(scope: Scope, compact = false): string {
  const { command } = scope;
  const positionals = Object.entries(command.positionals ?? {});
  const formatSection = compact ? renderCompactSection : renderSection;
  const compactScope = compact ? scope : undefined;
  const booleans = compact ? summarizeBooleans(scope) : undefined;
  const usageLine = formatUsage(scope);

  return `${[
    compact ? usageLine : wrap(usageLine, 2),
    booleans && renderParsingRules(scope, booleans),
    command.description && (compact ? command.description : wrap(command.description, 0)),
    formatSection(
      compact ? 'Args' : 'Arguments',
      positionals.map(([key, positional]) => [
        positionalLabel(key, positional, compact),
        describe(positional, compactScope),
      ])
    ),
    formatSection('Commands', commandRows(command)),
    formatSection('Options', optionRows(scope, compact, booleans)),
    command.epilogue,
  ]
    .filter(Boolean)
    .join(compact ? '\n' : '\n\n')}\n`;
}

/** How the help and the error messages show an option, e.g. `-o, --out-dir <path>`. */
export function flagLabel(key: string, option: Option): string {
  return formatValueSuffix(displayFlags(key, option).join(', '), option);
}

function displayFlags(key: string, option: Option): string[] {
  const names = [...aliasesOf(option), longName(key)].toSorted((left, right) => left.length - right.length);
  const negated = option.type === 'boolean' && option.negation === 'only';
  return names.map((name) => (name.length === 1 ? `-${name}` : `--${negated ? 'no-' : ''}${name}`));
}

function formatValueSuffix(flags: string, option: Option): string {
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

function positionalLabel(key: string, positional: Positional, compact: boolean): string {
  const name = longName(key);
  return compact && positional.type === 'number' ? `${name} <number${positional.variadic ? '...' : ''}>` : name;
}

function commandRows(command: Command): Row[] {
  return (command.commands ?? []).map(({ name, aliases = [], description = '' }) => [
    [name, ...aliases].join(', '),
    name === command.defaultCommand ? `${description} (default command)`.trimStart() : description,
  ]);
}

function optionRows(scope: Scope, compact: boolean, booleans?: BooleanSummary): Row[] {
  const visible = [...scope.options].filter(([, option]) => !option.hidden);
  const conflictTargets = compact ? collectConflictTargets(visible, scope.options) : undefined;
  const versionAlias = inherited(scope, 'versionAlias');
  const rows: Row[] = visible.map(([key, option]) =>
    compact
      ? compactOptionRow(key, option, scope, conflictTargets!, booleans)
      : [flagLabel(key, option), describe(option)]
  );
  const versionRow =
    inherited(scope, 'version') !== undefined
      ? builtInRow([versionAlias && `-${versionAlias}`, '--version'], 'Print the version', scope)
      : undefined;
  if (versionRow) rows.push(versionRow);
  const helpRow = !compact ? builtInRow(['-h', '--help'], 'Print this help', scope) : undefined;
  if (helpRow) rows.push(helpRow);
  return rows;
}

function compactOptionRow(
  key: string,
  option: Option,
  scope: Scope,
  conflictTargets: ReadonlySet<string>,
  booleans?: BooleanSummary
): Row {
  const label = compactFlagLabel(key, option, scope);
  // The help of a command that only groups others tells nothing, because the selected subcommand decides.
  const repeatable = isRunnable(scope.command) && rejectsRepetition(scope) && canBeRepeated(scope, key);
  if (!label) return [`option key ${key}`, describe(option, scope, { repeatable })];
  return [label, describe(option, scope, { ...compactOptionExtras(key, conflictTargets, booleans), repeatable })];
}

function compactOptionExtras(
  key: string,
  conflictTargets: ReadonlySet<string>,
  booleans?: BooleanSummary
): Omit<CompactOptionExtras, 'repeatable'> {
  return {
    optionKey: conflictTargets.has(key) ? key : undefined,
    shadowedNegations: booleans?.hasLongNegation ? booleans.shadowedNegations.get(key) : undefined,
    orphanNegations: booleans?.orphanNegations.get(key),
    booleanPolarity: booleans?.booleanPolarity.get(key),
  };
}

function builtInRow(candidates: readonly (string | undefined)[], description: string, scope: Scope): Row | undefined {
  const flags = candidates.filter((flag): flag is string => flag !== undefined && !scope.flags.has(flag));
  return flags.length > 0 ? [flags.join(', '), description] : undefined;
}

function compactFlagLabel(key: string, option: Option, scope: Scope): string | undefined {
  const flags = compactFlags(key, option, scope);
  return flags.length > 0 ? formatValueSuffix(flags.join(', '), option) : undefined;
}

function compactFlags(key: string, option: Option, scope: Scope): string[] {
  const accepted = [...new Set(displayFlags(key, option))].filter((flag) => scope.flags.get(flag)?.key === key);
  if (accepted.length > 0) return accepted;
  const remaining = [...scope.flags].filter(([, flag]) => flag.key === key);
  const positives = remaining.filter(([, flag]) => !flag.negated).map(([name]) => name);
  return positives.length > 0 ? positives : remaining.map(([name]) => name);
}

function collectConflictTargets(
  visible: readonly [string, Option][],
  options: ReadonlyMap<string, Option>
): Set<string> {
  const targets = new Set<string>();
  for (const [, option] of visible) {
    for (const key of visibleConflicts(option, options)) targets.add(key);
  }
  return targets;
}

function renderParsingRules(scope: Scope, booleans: BooleanSummary): string {
  const { command } = scope;
  if (!isRunnable(command)) {
    const unknownRule =
      command.defaultCommand === undefined && inherited(scope, 'unknownOptions') === 'separate'
        ? describeUnknownOptions('separate', ' before a subcommand')
        : false;
    const booleanRule = describeBooleanRules(scope, booleans, 'before a subcommand, ');
    const rules = [
      unknownRule,
      booleanRule,
      command.defaultCommand !== undefined &&
        `see help for default command '${command.defaultCommand}' for its arguments, options, and parsing rules`,
    ].filter(Boolean);
    return rules.length > 0 ? `Parsing: ${rules.join('; ')}` : '';
  }
  const optionsFirst = Boolean(command.optionsFirst);
  const beforePositional = optionsFirst ? ' before the first positional' : '';
  const rules = [
    inherited(scope, 'doubleDash') === 'separate' && `--${beforePositional} separates remaining args from positionals`,
    optionsFirst && 'everything from the first positional on is literal, including options and --',
    describeUnknownOptions(inherited(scope, 'unknownOptions'), beforePositional),
    [...scope.options.values()].some(({ hidden }) => !hidden) && describeRepetition(scope),
    describeBooleanRules(scope, booleans),
  ].filter(Boolean);
  return rules.length > 0 ? `Parsing: ${rules.join('; ')}` : '';
}

function describeRepetition(scope: Scope): string | false {
  const suffix = scope.command.commands ? ' (the help of a subcommand tells its own rule)' : '';
  if (rejectsRepetition(scope)) return `options cannot be repeated unless marked repeatable${suffix}`;
  return inherited(scope, 'repeatedOptions') === 'last' && `options can be repeated unless marked once${suffix}`;
}

function rejectsRepetition(scope: Scope): boolean {
  return inherited(scope, 'repeatedOptions') === 'error';
}

function describeUnknownOptions(mode: Command['unknownOptions'], before: string): string | false {
  if (mode === 'positional') return 'unknown options kept as positionals';
  if (mode === 'separate') {
    return `unknown options${before} collected separately (taking a following non-option word as value unless =, --no-, or a built-in flag with an attached value)`;
  }
  return false;
}

function describeBooleanRules(scope: Scope, booleans: BooleanSummary, prefix = ''): string | false {
  if (!booleans.hasPositive) return false;
  const detached = Boolean(inherited(scope, 'detachedBooleans'));
  if (!booleans.hasNegatable) {
    return detached
      ? `${prefix}positive boolean flags accept =true or separate true only`
      : `${prefix}positive boolean flags accept =true only`;
  }
  const values = detached ? '=true/=false or separate true/false' : '=true/=false';
  const unlessNoted = booleans.shadowedNegations.size > 0 ? ' unless noted' : '';
  const longNegation = booleans.hasLongNegation ? `, and long ones accept --no-<flag>${unlessNoted}` : '';
  const suffix = booleans.hasForbidden ? " ('no negation' accepts only true)" : '';
  return `${prefix}positive boolean flags accept ${values}${longNegation}${suffix}`;
}

function summarizeBooleans(scope: Scope): BooleanSummary {
  const summary: BooleanSummary = {
    hasPositive: false,
    hasNegatable: false,
    hasForbidden: false,
    hasLongNegation: false,
    shadowedNegations: new Map(),
    orphanNegations: new Map(),
    booleanPolarity: new Map(),
  };
  for (const [key, option] of scope.options) {
    if (!option.hidden && option.type === 'boolean') recordBooleanOption(summary, key, option, scope);
  }
  return summary;
}

function recordBooleanOption(summary: BooleanSummary, key: string, option: Option, scope: Scope): void {
  const flags = compactFlags(key, option, scope);
  const positives = flags.filter((flag) => scope.flags.get(flag)?.negated === false);
  if (positives.length === 0) {
    if (flags.length > 0 && flags.every((flag) => scope.flags.get(flag)?.negated === true)) {
      summary.booleanPolarity.set(key, 'negation-only');
    }
    return;
  }
  summary.hasPositive = true;
  if (positives.some((flag) => flag.startsWith('--no-'))) summary.booleanPolarity.set(key, 'positive-no-prefix');
  if (option.type === 'boolean' && option.negation === 'forbid') {
    summary.hasForbidden = true;
    return;
  }
  summary.hasNegatable = true;
  const { hasUnshadowed, shadowed } = classifyLongNegations(key, positives, scope);
  if (hasUnshadowed) summary.hasLongNegation = true;
  if (shadowed.length > 0) summary.shadowedNegations.set(key, shadowed);
  const orphans = collectOrphanNegations(key, option, positives, scope);
  if (orphans.length > 0) summary.orphanNegations.set(key, orphans);
}

function collectOrphanNegations(key: string, option: Option, positives: readonly string[], scope: Scope): string[] {
  const positiveSet = new Set(positives);
  const kebab = longName(key);
  const kebabNegated = scope.flags.get(`--no-${kebab}`);
  const kebabPairIntact =
    positiveSet.has(`--${kebab}`) &&
    kebabNegated?.key === key &&
    kebabNegated.negated &&
    scope.flags.get(`--${key}`)?.key === key;
  const names = [...new Set([...aliasesOf(option), kebab, ...(kebabPairIntact ? [] : [key])])];
  return names
    .toSorted((left, right) => left.length - right.length)
    .filter((name) => name.length > 1 && !positiveSet.has(`--${name}`))
    .map((name) => `--no-${name}`)
    .filter((flag) => {
      const entry = scope.flags.get(flag);
      return entry?.key === key && entry.negated;
    });
}

function classifyLongNegations(
  key: string,
  positives: readonly string[],
  scope: Scope
): { hasUnshadowed: boolean; shadowed: string[] } {
  let hasUnshadowed = false;
  const shadowed: string[] = [];
  for (const flag of positives) {
    if (!flag.startsWith('--')) continue;
    const negated = `--no-${flag.slice(2)}`;
    const entry = scope.flags.get(negated);
    if (entry?.key === key && entry.negated) hasUnshadowed = true;
    else shadowed.push(negated);
  }
  return { hasUnshadowed, shadowed };
}

function describe(definition: Option | Positional, compactScope?: Scope, extras?: CompactOptionExtras): string {
  const secret = 'secret' in definition && definition.secret;
  const once = 'once' in definition && Boolean(definition.once);
  const notes = [
    extras?.optionKey && `key: ${extras.optionKey}`,
    definition.required && 'required',
    (compactScope && rejectsRepetition(compactScope) ? extras?.repeatable : isRepeatable(definition) && !once) &&
      'repeatable',
    ...(compactScope ? compactNotes(definition, compactScope, once, extras) : []),
    !secret && formatChoices(definition, Boolean(compactScope)),
    !secret && definition.default !== undefined && `default: ${JSON.stringify(definition.default)}`,
  ].filter(Boolean);
  const text = compactScope ? definition.description?.replaceAll(/\s*\n\s*/gu, ' ').trim() : definition.description;
  return [text, notes.length > 0 && `(${notes.join('; ')})`].filter(Boolean).join(' ');
}

function compactNotes(
  definition: Option | Positional,
  scope: Scope,
  once: boolean,
  extras?: CompactOptionExtras
): (string | false | undefined)[] {
  const conflicts = visibleConflicts(definition, scope.options);
  const shadowed = extras?.shadowedNegations;
  const orphans = extras?.orphanNegations;
  return [
    extras && once && 'once',
    extras?.booleanPolarity === 'negation-only' && 'negation only',
    extras?.booleanPolarity === 'positive-no-prefix' && 'positive flag',
    definition.type === 'boolean' && definition.negation === 'forbid' && 'no negation',
    shadowed && shadowed.length > 0 && `no ${shadowed.join(', ')}`,
    orphans && orphans.length > 0 && `negation-only aliases: ${orphans.join(', ')}`,
    'allowDashValue' in definition &&
      definition.allowDashValue &&
      definition.valueOptional !== 'inline' &&
      'allow-dash',
    conflicts.length > 0 && `conflicts with option keys: ${conflicts.join(', ')}`,
  ];
}

function isRepeatable(definition: Option | Positional): boolean {
  return (
    'multiple' in definition &&
    (definition.multiple === true || (definition.multiple === 'greedy' && definition.valueOptional === 'inline'))
  );
}

function formatChoices(definition: Option | Positional, compact: boolean): string | false {
  if (!('choices' in definition) || !definition.choices) return false;
  const values = compact ? definition.choices.map(formatCompactChoice) : definition.choices;
  return `choices: ${values.join(', ')}`;
}

function formatCompactChoice(choice: string): string {
  return choice === '' || /[\s\p{Cc},;)"]/u.test(choice) ? JSON.stringify(choice) : choice;
}

function visibleConflicts(definition: Option | Positional, options: ReadonlyMap<string, Option>): string[] {
  if (!('conflicts' in definition) || !definition.conflicts) return [];
  return [...new Set(definition.conflicts)].filter((key) => {
    const other = options.get(key);
    return other !== undefined && !other.hidden;
  });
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
