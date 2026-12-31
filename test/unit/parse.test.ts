import { describe, expect, test } from 'bun:test';

import {
  CliExit,
  type Command,
  defineCommand,
  type Option,
  parse,
  type Positional,
  UsageError,
} from '../../src/index.js';

const options = {
  dryRun: { type: 'boolean', alias: ['dry', 'd'] },
  verbose: { type: 'boolean', alias: 'v' },
  outDir: { type: 'string', alias: 'o' },
  retry: { type: 'number', alias: 'r' },
  input: { type: 'string', alias: 'i', multiple: 'greedy' },
  path: { type: 'string', multiple: true },
  mode: { type: 'string', choices: ['fast', 'safe'] },
  endpoint: { type: 'string', valueOptional: true },
  message: { type: 'string', allowDashValue: true },
  c: { type: 'string' },
} as const;
const tool = defineCommand({
  name: 'tool',
  options,
  positionals: { files: { type: 'string', variadic: true } },
});

describe('options', () => {
  test.each<[string, string[], Record<string, unknown>]>([
    ['kebab-case, camelCase, and aliases', ['--out-dir', 'a', '--dryRun'], { outDir: 'a', dryRun: true }],
    ['multi-letter alias', ['--dry'], { dryRun: true }],
    ['negated alias', ['--no-dry'], { dryRun: false }],
    ['= keeps later equal signs', ['--out-dir=a=b'], { outDir: 'a=b' }],
    ['empty values', ['--out-dir', '', '-c='], { outDir: '', c: '' }],
    ['spelling of numeric strings', ['--out-dir', '1e3', '-c', '007'], { outDir: '1e3', c: '007' }],
    ['negative numbers', ['--retry', '-5', '--out-dir', '-1.5'], { retry: -5, outDir: '-1.5' }],
    ['boolean literals', ['--dry-run=false', '-v=true'], { dryRun: false, verbose: true }],
    ['the last of repeated values', ['-o', 'a', '-o', 'b', '-d', '--no-dry-run'], { outDir: 'b', dryRun: false }],
    ['clusters', ['-dvo', 'out'], { dryRun: true, verbose: true, outDir: 'out' }],
    ['attached short values', ['-dr5', '-oout', '-c=x'], { dryRun: true, retry: 5, outDir: 'out', c: 'x' }],
    [
      'greedy values up to an option',
      ['-i', 'a', '-1', '-', '-d', '-i', 'b'],
      { input: ['a', '-1', '-', 'b'], dryRun: true },
    ],
    ['greedy values after =', ['--input=a', 'b', '--dry'], { input: ['a', 'b'], dryRun: true }],
    ['one value per occurrence', ['--path', 'a', 'x', '--path', 'b'], { path: ['a', 'b'], files: ['x'] }],
    ['an omitted optional value', ['--endpoint', '-d'], { endpoint: true, dryRun: true }],
    ['an optional value ended by --', ['--endpoint', '--', 'x'], { endpoint: true, files: ['x'] }],
    ['a given optional value', ['--endpoint', 'x'], { endpoint: 'x' }],
    ['dash values when allowed', ['--message', '--dry', '--message', '--'], { message: '--' }],
  ])('accepts %s', (_, argv, expected) => {
    expect(parse(tool, argv).args).toEqual({ files: [], ...expected });
  });

  test.each<[string[], string]>([
    [['--unknown=1'], "unknown option '--unknown'"],
    [['-dx'], "unknown option '-x'"],
    [['--no-out-dir'], "unknown option '--no-out-dir'"],
    [['--out-dir', '--dry'], "option '-o, --out-dir <string>' argument missing"],
    [['--input'], "option '-i, --input <string...>' argument missing"],
    [['-r', 'x'], "option '-r, --retry <number>' argument 'x' is invalid. Expected a number."],
    [['--retry='], "option '-r, --retry <number>' argument '' is invalid. Expected a number."],
    [['--mode', 'slow'], "option '--mode <string>' argument 'slow' is invalid. Allowed choices are fast, safe."],
    [['--verbose=yes'], "option '-v, --verbose' does not take the value 'yes'"],
    [['--no-verbose=false'], "option '-v, --verbose' does not take the value 'false'"],
    [['--\u001B[2J\u009B'], String.raw`unknown option '--\x1b[2J\x9b'`],
  ])('rejects %p', (argv, message) => {
    expect(usageError(tool, argv).message).toBe(message);
  });

  test('replaces defaults and hands out fresh copies of them', () => {
    const command = defineCommand({
      name: 'tool',
      options: { ignore: { type: 'string', multiple: true, default: ['.git'] } },
      positionals: { paths: { type: 'string', variadic: true, default: ['.'] } },
    });
    parse(command, []).args.ignore.push('changed');

    expect(parse(command, []).args).toEqual({ ignore: ['.git'], paths: ['.'] });
    expect(parse(command, ['--ignore', 'a', 'b']).args).toEqual({ ignore: ['a'], paths: ['b'] });
  });

  test('converts values and passes the previous one', () => {
    const command = defineCommand({
      name: 'tool',
      options: {
        warn: { type: 'string', multiple: true, parse: (value) => value.split('=') },
        grep: {
          type: 'string',
          parse(value, previous) {
            if (previous !== undefined) throw new Error('Give it once.');
            return new RegExp(value, 'u');
          },
        },
      },
    });

    expect(parse(command, ['--warn', 'a=1', '--warn', 'b=2', '--grep', 'x']).args).toEqual({
      warn: [
        ['a', '1'],
        ['b', '2'],
      ],
      grep: /x/u,
    });
    expect(usageError(command, ['--grep', 'a', '--grep', 'b']).message).toBe(
      "option '--grep <string>' argument 'b' is invalid. Give it once."
    );
  });

  test('reports a thrown object that has no conversion to a string', () => {
    const command = defineCommand({ name: 'tool', options: { at: { type: 'string', parse: throwWithoutPrototype } } });

    expect(usageError(command, ['--at', 'x']).message).toBe(
      "option '--at <string>' argument 'x' is invalid. [object Object]"
    );
  });

  test('applies required, conflicts, and the kinds of negation', () => {
    const command = defineCommand({
      name: 'tool',
      options: {
        base: { type: 'string', required: true, placeholder: 'ref' },
        functions: { type: 'boolean', conflicts: ['duplicates'] },
        duplicates: { type: 'boolean', default: false, negation: 'forbid' },
        syncBase: { type: 'boolean', negation: 'only' },
      },
    });

    expect(parse(command, ['--base=', '--functions']).args).toEqual({
      base: '',
      functions: true,
      duplicates: false,
      syncBase: true,
    });
    expect(parse(command, ['--base=', '--no-sync-base']).args.syncBase).toBe(false);
    expect(usageError(command, []).message).toBe("required option '--base <ref>' not specified");
    expect(usageError(command, ['--base=', '--duplicates', '--functions']).message).toBe(
      "option '--functions' cannot be used with option '--duplicates'"
    );
    expect(usageError(command, ['--no-duplicates']).message).toBe("unknown option '--no-duplicates'");
    expect(usageError(command, ['--sync-base']).message).toBe("unknown option '--sync-base'");
  });

  describe('a flag that forbids its negation', () => {
    const options = {
      dryRun: { type: 'boolean', negation: 'forbid', default: false, alias: ['d', 'simulate'] },
      force: { type: 'boolean', alias: 'f' },
    } as const;
    const positionals = { files: { type: 'string', variadic: true } } as const;
    const command: Command = { name: 'tool', options, commands: [{ name: 'run', positionals }], positionals };

    test.each([
      ['--dry-run=false'],
      ['--dryRun=false'],
      ['--simulate=false'],
      ['-d=false'],
      ['-fd=false'],
      ['--no-dry-run'],
      ['--no-dryRun'],
      ['--no-simulate'],
      ['--no-dry-run=true'],
    ])('stays on before %s', (argument) => {
      for (const argv of [
        [argument],
        ['--dry-run', argument],
        ['--dry-run', 'run', argument],
        ['run', '-d', argument],
      ]) {
        for (const detachedBooleans of [false, true]) {
          expect(usageError({ ...command, detachedBooleans }, argv).message).toMatch(
            /does not take the value|unknown/u
          );
        }
      }
    });

    test('rejects a detached false instead of taking it as a positional', () => {
      const detached = { ...command, detachedBooleans: true };

      for (const name of ['--dry-run', '--dryRun', '--simulate', '-d', '-fd']) {
        for (const argv of [
          [name, 'false'],
          ['run', name, 'false'],
        ]) {
          expect(usageError(detached, argv).message).toBe(
            "option '-d, --dry-run, --simulate' does not take the value 'false'"
          );
          expect(parse(command, argv).args).toMatchObject({ dryRun: true, files: ['false'] });
        }
        expect(parse(detached, [name, 'true']).args).toMatchObject({ dryRun: true, files: [] });
      }
      expect(parse(command, ['--dry-run=true', '-d=true']).args).toMatchObject({ dryRun: true });
    });
  });

  test('takes a detached boolean literal only when asked to', () => {
    const detached = { ...tool, detachedBooleans: true };

    expect(parse(detached, ['-d', 'false', '--verbose', 'x']).args).toEqual({
      dryRun: false,
      verbose: true,
      files: ['x'],
    });
    expect(parse(tool, ['-d', 'false']).args).toEqual({ dryRun: true, files: ['false'] });
  });
});

describe('positionals', () => {
  const command = defineCommand({
    name: 'kill',
    positionals: {
      pid: { type: 'number', required: true },
      signal: { type: 'string', default: 'SIGTERM', choices: ['SIGTERM', 'SIGINT'], named: true },
    },
  });

  test('assigns, converts, and also accepts them by name', () => {
    expect(parse(command, ['12']).args).toEqual({ pid: 12, signal: 'SIGTERM' });
    expect(parse(command, ['12', 'SIGINT']).args).toEqual({ pid: 12, signal: 'SIGINT' });
    expect(parse(command, ['--signal', 'SIGINT', '12']).args).toEqual({ pid: 12, signal: 'SIGINT' });
  });

  test.each<[string[], string]>([
    [[], "missing required argument 'pid'"],
    [['x'], "argument 'pid' value 'x' is invalid. Expected a number."],
    [['1', 'KILL'], "argument 'signal' value 'KILL' is invalid. Allowed choices are SIGTERM, SIGINT."],
    [['1', 'SIGINT', 'x'], "too many arguments for 'kill'. Expected 2 arguments but got 3: 1, SIGINT, x."],
  ])('rejects %p', (argv, message) => {
    expect(usageError(command, argv).message).toBe(message);
  });
});

describe('forwarding', () => {
  const forward = defineCommand({
    name: 'tool',
    options: { debug: { type: 'boolean', alias: 'd' }, id: { type: 'string' } },
    positionals: { args: { type: 'string', variadic: true } },
  });

  test('treats arguments after -- as positionals or leaves them separate', () => {
    const argv = ['a', '--', '--debug', '--', '1.0'];

    expect(parse(forward, argv)).toMatchObject({ args: { args: ['a', '--debug', '--', '1.0'] }, rest: [] });
    expect(parse({ ...forward, doubleDash: 'separate' }, argv)).toMatchObject({
      args: { args: ['a'] },
      rest: ['--debug', '--', '1.0'],
    });
  });

  test('keeps unknown options in place while taking the known ones', () => {
    expect(
      parse({ ...forward, unknownOptions: 'positional' }, [
        'git',
        '--name=x',
        '-dl',
        '--id',
        '1',
        '-n',
        '5',
        '--',
        '-d',
      ]).args
    ).toEqual({ args: ['git', '--name=x', '-l', '-n', '5', '-d'], debug: true, id: '1' });
  });

  test('collects unknown options with their values apart from the positionals', () => {
    const command = { ...forward, unknownOptions: 'separate' as const };

    expect(
      parse(command, ['--port', '80', 'a', '--name=x', 'b', '-d', '--no-open', 'c', '-n', '-5', '--last'])
    ).toMatchObject({
      args: { args: ['a', 'b', 'c'], debug: true },
      unknown: ['--port', '80', '--name=x', '--no-open', '-n', '-5', '--last'],
    });
  });

  test('rejects a repeated option that is allowed once', () => {
    const command = {
      name: 'cli',
      options: { endpoint: { type: 'string', valueOptional: true, once: true } },
    } as const;

    expect(parse(command, ['--endpoint', 'x']).args).toEqual({ endpoint: 'x' });
    for (const argv of [
      ['--endpoint', 'x', '--endpoint'],
      ['--endpoint', '--endpoint=x'],
    ]) {
      expect(() => parse(command, argv)).toThrow("option '--endpoint [string]' cannot be repeated");
    }
  });

  test('rejects a repeated boolean that is allowed once, in every spelling', () => {
    const child = { name: 'run', options: { all: { type: 'boolean' } } } as const;
    const command = {
      name: 'cli',
      detachedBooleans: true,
      options: {
        dryRun: { type: 'boolean', alias: ['d', 'simulate'], once: true },
        verbose: { type: 'boolean', alias: 'v' },
      },
      commands: [child],
    } as const satisfies Command;

    for (const [argv, args] of [
      [['run', '-vd'], { verbose: true, dryRun: true }],
      [['--no-dry-run', 'run'], { dryRun: false }],
      [
        ['--dry-run', 'false', 'run', '-vv', '--no-verbose', '--all', '--all'],
        { dryRun: false, verbose: false, all: true },
      ],
    ] as const) {
      expect(parse(command, argv).args).toEqual(args);
    }
    for (const argv of [
      ['run', '--dry-run', '--dry-run'],
      ['run', '--no-dry-run', '--dry-run'],
      ['run', '--dry-run', '--no-dry-run'],
      ['run', '--dry-run', '--dryRun'],
      ['run', '--dry-run=true', '--simulate'],
      ['run', '--dry-run', 'false', '--dry-run', 'true'],
      ['run', '-d', '--dry-run'],
      ['run', '-dd'],
      ['run', '-ddv'],
      ['run', '-dvd'],
      ['run', '-dvd=true'],
      ['--dry-run', 'run', '--dry-run'],
      ['-d', 'run', '-vd'],
    ]) {
      expect(() => parse(command, argv)).toThrow("option '-d, --dry-run, --simulate' cannot be repeated");
    }
    const negatable = { name: 'cli', options: { wait: { type: 'boolean', negation: 'only', once: true } } } as const;
    expect(() => parse(negatable, ['--no-wait', '--no-wait'])).toThrow('cannot be repeated');
  });

  test('rejects every repeated option of a command that says so', () => {
    const command = {
      name: 'cli',
      repeatedOptions: 'error',
      options: { budget: { type: 'string', alias: 'b' }, dryRun: { type: 'boolean', alias: 'd' } },
      commands: [
        {
          name: 'run',
          options: {
            tag: { type: 'string', multiple: true },
            input: { type: 'string', multiple: 'greedy' },
            label: { type: 'string', multiple: true, once: true },
            sum: {
              type: 'string',
              once: false,
              parse: (value, previous) => Number(value) + Number(previous ?? 0),
            },
          },
          positionals: {
            target: { type: 'string', named: true },
            files: { type: 'string', named: true, variadic: true },
          },
        },
        { name: 'free', repeatedOptions: 'last' },
      ],
    } as const satisfies Command;

    for (const [argv, args] of [
      [['run', '--budget', '15', '-d', 'app'], { budget: '15', dryRun: true, target: 'app' }],
      [['run', '--tag', 'a', '--tag', 'b'], { tag: ['a', 'b'] }],
      [['run', '--input', 'a', '--input', 'b'], { input: ['a', 'b'] }],
      [['run', '--sum', '1', '--sum', '2'], { sum: 3 }],
      [['run', '--files', 'a', 'b'], { files: ['a', 'b'] }],
      [['--budget', '1', '--budget', '2', 'free', '-dd'], { budget: '2', dryRun: true }],
    ] as const) {
      expect(parse(command, argv).args).toMatchObject(args);
    }
    for (const [argv, label] of [
      [['run', '--budget', '15', '--budget=60'], '-b, --budget <string>'],
      [['run', '-b15', '--budget', '15'], '-b, --budget <string>'],
      [['--budget', '15', 'run', '--budget', '60'], '-b, --budget <string>'],
      [['--budget', '15', '--budget', '60', 'run'], '-b, --budget <string>'],
      [['run', '--dry-run', '--no-dry-run'], '-d, --dry-run'],
      [['run', '--dry-run', '--dry-run=false'], '-d, --dry-run'],
      [['run', '-dd'], '-d, --dry-run'],
      [['run', '--label', 'a', '--label', 'b'], '--label <string>'],
      [['run', '--target', 'a', '--target', 'b'], '--target <string>'],
      [['run', '--files', 'a', '--files', 'b'], '--files <string...>'],
    ] as const) {
      expect(usageError(command, [...argv]).message).toBe(`option '${label}' cannot be repeated`);
    }
  });

  test('judges options repeated before a subcommand by how the subcommand defines them', () => {
    const command = {
      name: 'cli',
      repeatedOptions: 'error',
      options: { level: { type: 'string', once: false }, tag: { type: 'string' } },
      commands: [{ name: 'sub', options: { level: { type: 'string' }, tag: { type: 'string', once: false } } }],
    } as const satisfies Command;

    expect(parse(command, ['--tag', 'a', '--tag', 'b', 'sub']).args).toEqual({ tag: 'b' });
    expect(usageError(command, ['--level', '1', '--level', '2', 'sub']).message).toBe(
      "option '--level <string>' cannot be repeated"
    );
  });

  test('lets a subcommand alone reject repeated options, also those before its name', () => {
    const command = {
      name: 'cli',
      options: { budget: { type: 'string' } },
      commands: [{ name: 'strict', repeatedOptions: 'error' }, { name: 'free' }],
    } as const satisfies Command;

    expect(parse(command, ['--budget', '1', '--budget', '2', 'free']).args).toEqual({
      budget: '2',
    });
    expect(usageError(command, ['--budget', '1', '--budget', '2', 'strict']).message).toBe(
      "option '--budget <string>' cannot be repeated"
    );
  });

  test('takes an inline value only from the same argument', () => {
    const command = {
      name: 'cli',
      options: { progress: { type: 'string', alias: 'p', placeholder: 'port', valueOptional: 'inline' } },
      positionals: { target: { type: 'string' } },
    } as const;

    for (const [argv, args] of [
      [['--progress', 'app'], { progress: true, target: 'app' }],
      [['--progress=80', 'app'], { progress: '80', target: 'app' }],
      [['-p', 'app'], { progress: true, target: 'app' }],
      [['-p80', 'app'], { progress: '80', target: 'app' }],
      [['app', '--progress'], { progress: true, target: 'app' }],
    ] as const) {
      expect(parse(command, argv).args).toEqual(args);
    }
    expect(() => parse(command, ['--help'])).toThrow('-p, --progress[=<port>]');
  });

  test('keeps secret values out of the help and the errors', () => {
    const command = {
      name: 'cli',
      options: {
        keys: { type: 'string', secret: true, default: 'hidden-default', parse: quoteInError },
        pin: { type: 'number', secret: true },
        token: { type: 'string', secret: true, choices: ['hidden-token'] },
        plain: { type: 'string', parse: quoteInError },
      },
    } as const;

    expect(() => parse(command, ['--keys', 'hunter2'])).toThrow(/^option '--keys <string>' argument is invalid\.$/);
    expect(() => parse(command, ['--pin', 'hunter2'])).toThrow(
      /^option '--pin <number>' argument is invalid\. Expected a number\.$/
    );
    expect(() => parse(command, ['--plain', 'x'])).toThrow(/^option '--plain <string>' argument is invalid\.$/);
    expect(() => parse(command, ['--token', 'x'])).toThrow(/^option '--token <string>' argument is invalid\.$/);
    expect(() => parse(command, ['--help'])).toThrow(/^(?!.*hidden).*--keys <string>\n/s);
  });

  test('requires a known command in a group with empty positionals', () => {
    const group = { name: 'cli', positionals: {}, commands: [{ name: 'a', run: () => {} }] };

    expect(() => parse(group, ['b'])).toThrow("unknown command 'b'");
    expect(() => parse(group, [])).toThrow("missing command for 'cli'");
  });

  test('leaves no trailing spaces on the blank lines of a description', () => {
    const command = { name: 'cli', options: { a: { type: 'string', description: 'First.\n\nSecond.' } } } as const;

    expect(() => parse(command, ['--help'])).toThrow(/First\.\n\n {2,}Second\./);
  });

  test('stops at the first positional when options come first', () => {
    const command = { ...forward, optionsFirst: true };

    expect(parse(command, ['-d', 'say', '--id', '--', '--help']).args).toEqual({
      debug: true,
      args: ['say', '--id', '--', '--help'],
    });
    expect(parse(command, ['--', '- fix', '--', 'x']).args).toEqual({ args: ['- fix', '--', 'x'] });
  });
});

describe('commands', () => {
  const rank = defineCommand({
    name: 'rank',
    options: { top: { type: 'number' } },
    positionals: { target: { type: 'string', default: '.' } },
  });
  const database = defineCommand({
    name: 'database',
    aliases: ['db'],
    doubleDash: 'separate',
    unknownOptions: 'positional',
    positionals: { args: { type: 'string', variadic: true, required: true } },
    commands: [{ name: 'migrate', positionals: { args: { type: 'string', variadic: true } } }],
  });
  const root = defineCommand({
    name: 'tool',
    version: '1.2.3',
    versionAlias: 'V',
    options: { workingDir: { type: 'string', alias: 'w', default: '.' } },
    defaultCommand: 'rank',
    commands: [rank, database, { name: 'group', commands: [{ name: 'leaf' }] }],
  });

  test.each<[string[], string[], Record<string, unknown>, string[]?]>([
    [[], ['rank'], { target: '.' }],
    [['src', '--top', '3'], ['rank'], { target: 'src', top: 3 }],
    [['--top', '3', 'src'], ['rank'], { target: 'src', top: 3 }],
    [['--', 'database'], ['rank'], { target: 'database' }],
    [['-w', 'x', 'rank', 'src'], ['rank'], { target: 'src', workingDir: 'x' }],
    [['rank', 'src', '-w', 'x'], ['rank'], { target: 'src', workingDir: 'x' }],
    [['db', 'migrate', '--name', 'init', '--', 'x'], ['database', 'migrate'], { args: ['--name', 'init'] }, ['x']],
    [['db', 'push', 'migrate'], ['database'], { args: ['push', 'migrate'] }],
    [['group', 'leaf'], ['group', 'leaf'], {}],
  ])('selects the command of %p', (argv, path, args, rest = []) => {
    expect(parse(root, argv)).toMatchObject({ path, args: { workingDir: '.', ...args }, rest });
  });

  test.each<[string[], string]>([
    [['group'], "missing command for 'group'"],
    [['group', 'x', '--y'], "unknown command 'x'"],
    [['group', 'leaf', 'x'], "too many arguments for 'leaf'. Expected 0 arguments but got 1: x."],
    [['db'], "missing required argument 'args'"],
  ])('rejects %p', (argv, message) => {
    expect(usageError(root, argv).message).toBe(message);
  });

  test('lets a command redefine an inherited option', () => {
    const command = defineCommand({
      name: 'tool',
      options: { height: { type: 'number', alias: 'h' }, level: { type: 'string', alias: 'l' } },
      commands: [{ name: 'child', options: { level: { type: 'number' } } }],
    });

    expect(parse(command, ['child', '--level', '2', '-h', '5'])).toMatchObject({ args: { level: 2, height: 5 } });
    expect(usageError(command, ['child', '-l', '2']).message).toBe("unknown option '-l'");
  });

  test.each<[string, Option, Option, string[], unknown]>([
    ['multiple', { type: 'string' }, { type: 'string', multiple: true }, ['a'], ['a']],
    ['no multiple', { type: 'string', multiple: 'greedy' }, { type: 'string' }, ['a'], 'a'],
    ['another type', { type: 'string' }, { type: 'number' }, ['1'], 1],
    ['a value instead of a flag', { type: 'boolean' }, { type: 'string' }, ['a'], 'a'],
    ['a conversion', { type: 'string' }, { type: 'string', parse: (value) => value.length }, ['a'], 1],
  ])('takes an option redefined with %s only after the command', (_, parent, child, values, expected) => {
    const nested: Command = { name: 'nested', options: { tag: child } };
    const command: Command = {
      name: 'tool',
      repeatedOptions: 'error',
      options: { tag: parent, verbose: { type: 'boolean' } },
      commands: [
        { name: 'child', options: { tag: child } },
        { name: 'group', commands: [nested], defaultCommand: 'nested' },
      ],
    };
    const given = ['--tag', ...(parent.type === 'boolean' ? [] : values), '--verbose'];

    expect(parse(command, ['child', '--tag', ...values]).args).toEqual({ tag: expected });
    for (const [path, name] of [
      [['child'], 'child'],
      [['child', '--tag', ...values], 'child'],
      [['group', 'nested'], 'nested'],
      [['group'], 'nested'],
    ] as const) {
      expect(usageError(command, [...given, ...path]).message).toMatch(
        new RegExp(`^option '--tag <.+>' must be given after '${name}'$`, 'u')
      );
    }
    expect(request(command, [...given, 'child', '--help'])).toMatch(/^Usage: tool child/u);
  });

  test('checks what a parent accepts against the definitions of a subcommand', () => {
    const command: Command = {
      name: 'tool',
      options: {
        dryRun: { type: 'boolean' },
        color: { type: 'boolean' },
        level: { type: 'string', valueOptional: 'inline' },
      },
      commands: [
        {
          name: 'child',
          options: {
            dryRun: { type: 'boolean', negation: 'forbid' },
            color: { type: 'boolean', negation: 'only' },
            level: { type: 'string' },
          },
        },
      ],
    };

    expect(parse(command, ['--dry-run', '--no-color', '--level=1', 'child']).args).toEqual({
      dryRun: true,
      color: false,
      level: '1',
    });
    expect(usageError(command, ['--level', 'child']).message).toBe("option '--level <string>' argument missing");
    expect(usageError(command, ['--no-dry-run', 'child']).message).toBe(
      "option '--dry-run' does not take the value 'false'"
    );
    expect(usageError(command, ['--color', 'child']).message).toBe("option '--color' does not take the value 'true'");
  });

  test('keeps the conflicts and the repetitions of a named positional that a subcommand replaces', () => {
    const command: Command = {
      name: 'tool',
      repeatedOptions: 'error',
      options: { all: { type: 'boolean', conflicts: ['file'] } },
      positionals: { file: { type: 'string', named: true } },
      commands: [{ name: 'child', positionals: { file: { type: 'string' } } }],
    };

    for (const argv of [
      ['--all', '--file', 'a', 'child'],
      ['--all', 'child', 'a'],
    ]) {
      expect(usageError(command, argv).message).toBe("option '--all' cannot be used with option '--file <string>'");
    }
    expect(usageError(command, ['--file', 'a', '--file', 'b', 'child']).message).toBe(
      "option '--file <string>' cannot be repeated"
    );
    expect(parse(command, ['--file', 'a', 'child']).args).toEqual({ file: 'a' });
  });

  test('counts the occurrences before a subcommand that allows only one', () => {
    const command: Command = {
      name: 'tool',
      options: { only: { type: 'string' } },
      commands: [{ name: 'child', options: { only: { type: 'string', once: true } } }, { name: 'other' }],
    };

    expect(usageError(command, ['--only', 'a', '--only', 'b', 'child']).message).toBe(
      "option '--only <string>' cannot be repeated"
    );
    expect(parse(command, ['--only', 'a', 'child']).args).toEqual({ only: 'a' });
    expect(parse(command, ['--only', 'a', '--only', 'b', 'other']).args).toEqual({ only: 'b' });
  });

  test('passes a value that a wider definition lies between', () => {
    const safe: Option = { type: 'string', multiple: true, choices: ['safe'], parse: (text) => text.toUpperCase() };
    const leaf: Command = { name: 'leaf', options: { mode: safe } };
    const group: Command = {
      name: 'group',
      options: { mode: { ...safe, choices: ['safe', 'fast'] } },
      commands: [leaf],
    };
    const command: Command = { name: 'tool', options: { mode: { ...safe } }, commands: [group] };

    expect(parse(command, ['--mode', 'safe', 'group', 'leaf']).args).toEqual({ mode: ['SAFE'] });
    expect(usageError(command, ['--mode', 'safe', 'group', '--mode', 'fast', 'leaf']).message).toBe(
      "option '--mode <string>' argument 'fast' is invalid. Allowed choices are safe."
    );
  });

  test.each<[string, Positional, string[], unknown]>([
    ['variadic', { type: 'string', variadic: true }, ['1', '2'], ['1', '2']],
    ['of another type', { type: 'number' }, ['1'], 1],
  ])('replaces a named positional with one that is %s', (_, file, words, expected) => {
    const command: Command = {
      name: 'tool',
      positionals: { file: { type: 'string', named: true } },
      commands: [{ name: 'child', positionals: { file } }],
    };

    expect(parse(command, ['child', ...words]).args).toEqual({ file: expected });
    expect(usageError(command, ['--file', '1', 'child', ...words]).message).toBe(
      "argument 'file' must be given after 'child'"
    );
    expect(usageError(command, ['child', '--file', '1']).message).toBe("unknown option '--file'");
  });

  test('takes an option redefined with a compatible value before the command too', () => {
    const size: Option = { type: 'string', parse: (value) => value.length };
    const command: Command = {
      name: 'tool',
      options: {
        mode: { type: 'string', choices: ['b', 'a'], multiple: true },
        size,
        force: { type: 'boolean' },
      },
      commands: [
        {
          name: 'child',
          options: {
            mode: {
              type: 'string',
              choices: ['a', 'b', 'c'],
              multiple: 'greedy',
              valueOptional: true,
              alias: 'm',
              required: true,
            },
            size: { ...size, default: 0 },
            force: { type: 'boolean', negation: 'forbid' },
          },
        },
      ],
    };

    expect(parse(command, ['--mode', 'a', '--size', 'abc', '--force', 'child', '-m', 'b']).args).toEqual({
      mode: ['a', 'b'],
      size: 3,
      force: true,
    });
  });

  test('lets a command take the named positional of its parent', () => {
    const positionals = { file: { type: 'string', named: true } } as const;
    const command: Command = { name: 'tool', positionals, commands: [{ name: 'check', positionals }] };

    for (const argv of [
      ['check', 'a'],
      ['check', '--file', 'a'],
      ['--file', 'a', 'check'],
    ]) {
      expect(parse(command, argv)).toMatchObject({ path: ['check'], args: { file: 'a' } });
    }
  });

  test('requests the help and the version even when other arguments are wrong', () => {
    expect(request(root, ['group', '--nope', '--help'])).toMatch(/^Usage: tool group/u);
    expect(request(root, ['--nope', '-h'])).toContain('rank');
    expect(request(root, ['db', '-V'])).toBe('1.2.3\n');
    expect(usageError(rank, ['--version']).message).toBe("unknown option '--version'");
  });

  test('rejects a value of the built-in options instead of skipping the command', () => {
    const options = { all: { type: 'boolean', alias: 'a' }, force: { type: 'boolean', alias: 'f' } } as const;
    const command = { name: 'cli', version: '1.2.3', versionAlias: 'v', options };

    for (const [token, name, value] of [
      ['--help=false', '--help', 'false'],
      ['--help=true', '--help', 'true'],
      ['--version=', '--version', ''],
      ['-h=junk', '-h', 'junk'],
      ['-ah=false', '-h', 'false'],
      ['-v=1', '-v', '1'],
      ['-v1', '-v', '1'],
      ['-ahfalse', '-h', 'false'],
    ] as const) {
      expect(usageError(command, [token])).toMatchObject({
        exitCode: 1,
        message: `option '${name}' does not take the value '${value}'`,
      });
    }
    expect(request(command, ['--help=false', '--help'])).toMatch(/^Usage: cli/u);
    expect(request(command, ['--help', '--help=false'])).toMatch(/^Usage: cli/u);
    expect(request(command, ['--help', 'false'])).toMatch(/^Usage: cli/u);
    expect(request(command, ['--version', '--help'])).toMatch(/^Usage: cli/u);
    expect(request(command, ['--version', 'false', '--nope'])).toBe('1.2.3\n');
    expect(request(command, ['-v', '--help=false'])).toBe('1.2.3\n');
    expect(request(command, ['-ha'])).toMatch(/^Usage: cli/u);
    expect(request(root, ['--help=false', 'group', '--help'])).toMatch(/^Usage: tool group/u);
    expect(usageError({ name: 'cli', options: { file: { type: 'string', alias: 'f' } } }, ['-hfalse']).message).toBe(
      "option '-h' does not take the value 'false'"
    );
    expect(usageError({ name: 'cli' }, ['--version=1']).message).toBe("unknown option '--version'");
    expect(parse({ name: 'cli', options: { help: { type: 'boolean' } } }, ['--help=false']).args).toEqual({
      help: false,
    });
  });

  test('passes a built-in option with a value on to a wrapped command', () => {
    const command = {
      name: 'cli',
      version: '1.2.3',
      positionals: { args: { type: 'string', variadic: true } },
    } as const;
    const argv = ['--help=all', 'x', '--version=2', '-h1'];

    expect(parse({ ...command, unknownOptions: 'positional' }, argv).args).toEqual({ args: argv });
    expect(parse({ ...command, unknownOptions: 'separate' }, [...argv, 'y'])).toMatchObject({
      args: { args: ['x', 'y'] },
      unknown: ['--help=all', '--version=2', '-h1'],
    });
    expect(request({ ...command, unknownOptions: 'positional' }, ['x', '--help'])).toMatch(/^Usage: cli/u);
  });

  test('lets the closest hook change a usage error', () => {
    const command = {
      ...root,
      commands: [
        {
          name: 'check',
          onUsageError(error: UsageError) {
            error.exitCode = 2;
          },
          commands: [{ name: 'leaf' }],
        },
      ],
      defaultCommand: undefined,
    };

    expect(usageError(command, ['check', 'leaf', '--x'])).toMatchObject({
      exitCode: 2,
      footer: "Run 'tool check leaf --help' for usage.",
    });
    expect(usageError(command, ['--x']).exitCode).toBe(1);
  });
});

describe('untrusted arguments', () => {
  test.each(['__proto__', 'constructor', 'prototype', 'toString', 'hasOwnProperty'])('cannot reach %s', (name) => {
    for (const argv of [[`--${name}`, 'x'], [`--${name}=x`], [`--${name}.polluted=x`], [`--no-${name}`]]) {
      expect(usageError(tool, argv).message).toStartWith('unknown option');
      const { args } = parse({ ...tool, unknownOptions: 'positional' }, argv);
      expect(Object.keys(args)).toEqual(['files']);
      expect(Object.getPrototypeOf(args)).toBe(Object.prototype);
    }
    expect(usageError({ name: 'tool', commands: [{ name: 'x' }] }, [name]).message).toBe(`unknown command '${name}'`);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  test('takes time linear in the length of the arguments', () => {
    const long = '9'.repeat(500_000);
    for (const argv of [[`-${long}x`], [`--${'-'.repeat(500_000)}`], [`-${'d'.repeat(500_000)}`], ['-r', `${long}x`]]) {
      const start = performance.now();
      try {
        parse(tool, argv);
      } catch (error) {
        expect(error).toBeInstanceOf(UsageError);
      }
      expect(performance.now() - start).toBeLessThan(1000);
    }
  });
});

test.each<[string, Command]>([
  [
    'two options with one spelling',
    { name: 'x', options: { a: { type: 'boolean' }, b: { type: 'boolean', alias: 'a' } } },
  ],
  ['an option and its negation', { name: 'x', options: { cache: { type: 'boolean' }, noCache: { type: 'boolean' } } }],
  [
    'an option and a positional with one key',
    { name: 'x', options: { a: { type: 'boolean' } }, positionals: { a: { type: 'string' } } },
  ],
  ['a kebab-case key', { name: 'x', options: { 'dry-run': { type: 'boolean' } } }],
  [
    'a positional after a variadic one',
    { name: 'x', positionals: { a: { type: 'string', variadic: true }, b: { type: 'string' } } },
  ],
  [
    'a required positional after an optional one',
    { name: 'x', positionals: { a: { type: 'string' }, b: { type: 'string', required: true } } },
  ],
  ['a missing default command', { name: 'x', commands: [], defaultCommand: 'a' }],
  [
    'the key of a parent option for a positional',
    {
      name: 'tool',
      options: { a: { type: 'string' } },
      commands: [{ name: 'x', positionals: { a: { type: 'string' } } }],
      defaultCommand: 'x',
    },
  ],
])('reports a definition with %s', (_, command) => {
  expect(() => parse(command, [])).toThrow("Command 'x'");
});

function usageError(command: Command, argv: string[]): UsageError {
  try {
    parse(command, argv);
  } catch (error) {
    if (error instanceof UsageError) return error;
    throw error;
  }
  throw new Error('No usage error was thrown.');
}

function request(command: Command, argv: string[]): string {
  try {
    parse(command, argv);
  } catch (error) {
    if (error instanceof CliExit && error.exitCode === 0) return error.message;
    throw error;
  }
  throw new Error('Nothing was requested.');
}

function quoteInError(value: string): string {
  throw new Error(`Cannot read ${value}.`);
}

function throwWithoutPrototype(): never {
  throw Object.create(null);
}
