import { expect, expectTypeOf, test } from 'bun:test';

import {
  type Args,
  type ArgsOf,
  type Command,
  defineCommand,
  type Options,
  parse,
  parseOrExit,
  type ParseResult,
  runCli,
} from '../../src/index.js';

test('infers the arguments from the definitions', () => {
  const command = defineCommand({
    name: 'tool',
    options: {
      dryRun: { type: 'boolean', alias: ['dry', 'd'] },
      force: { type: 'boolean', default: false },
      syncBase: { type: 'boolean', negation: 'only' },
      outDir: { type: 'string', required: true },
      mode: { type: 'string', choices: ['fast', 'safe'] },
      level: { type: 'string', choices: ['low', 'high'], default: 'low' },
      retry: { type: 'number', default: 3 },
      include: { type: 'string', multiple: 'greedy' },
      ignore: { type: 'string', multiple: true, default: ['.git'] },
      endpoint: { type: 'string', valueOptional: true },
      progress: { type: 'string', valueOptional: 'inline' },
      since: { type: 'string', parse: (value) => new Date(value) },
    },
    positionals: {
      target: { type: 'string', default: '.' },
      pid: { type: 'number' },
      files: { type: 'string', variadic: true },
    },
    run(args) {
      expectTypeOf(args).toEqualTypeOf<Expected>();
    },
  });
  interface Expected {
    dryRun?: boolean;
    force: boolean;
    syncBase: boolean;
    outDir: string;
    mode?: 'fast' | 'safe';
    level: 'low' | 'high';
    retry: number;
    include?: string[];
    ignore: string[];
    endpoint?: string | true;
    progress?: string | true;
    since?: Date;
    target: string;
    pid?: number;
    files: string[];
  }

  expectTypeOf<ArgsOf<typeof command>>().toEqualTypeOf<Expected>();
  expectTypeOf(parse(command, ['--out-dir', 'dist']).args).toEqualTypeOf<Expected>();
  expectTypeOf(() => parseOrExit(command)).returns.toEqualTypeOf<Expected>();
  expect(parse(command, ['--out-dir', 'dist']).args.outDir).toBe('dist');
});

test('infers the arguments of functions written directly in a call', async () => {
  interface Expected {
    all?: boolean;
    retry: number;
    file: string;
  }
  const parsed = parse(
    {
      name: 'tool',
      options: { all: { type: 'boolean' }, retry: { type: 'number', default: 3 } },
      positionals: { file: { type: 'string', required: true } },
      before(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
      check(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
      run(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
    },
    ['a.txt']
  );
  expectTypeOf(parsed.args).toEqualTypeOf<Expected>();
  const args = parseOrExit(
    {
      name: 'tool',
      options: { all: { type: 'boolean' }, retry: { type: 'number', default: 3 } },
      positionals: { file: { type: 'string', required: true } },
      before(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
      check(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
      run(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
    },
    ['a.txt']
  );
  expectTypeOf(args).toEqualTypeOf<Expected>();
  await runCli(
    {
      name: 'tool',
      options: { all: { type: 'boolean' }, retry: { type: 'number', default: 3 } },
      positionals: { file: { type: 'string', required: true } },
      commands: [defineCommand({ name: 'sub', options: { force: { type: 'boolean' } } })],
      before(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
      check(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
      run(args) {
        expectTypeOf(args).toEqualTypeOf<Expected>();
      },
    },
    ['a.txt']
  );
  expect(parsed.args).toEqual(args);
});

test('infers the arguments of the root command beside subcommands written directly in a call', () => {
  const { args } = parse(
    {
      name: 'tool',
      options: { all: { type: 'boolean' } },
      commands: [
        {
          name: 'sub',
          run(args) {
            void args;
          },
        },
      ],
      check(args) {
        expectTypeOf(args).toEqualTypeOf<{ all?: boolean }>();
      },
    },
    ['sub']
  );
  expectTypeOf(args.all).toEqualTypeOf<boolean | undefined>();
  expectTypeOf(args.other).toEqualTypeOf<unknown>();
  expect(args).toEqual({});
});

test('accepts commands whose type is a choice, generic, or given explicitly', async () => {
  const build = defineCommand({ name: 'build', options: { out: { type: 'string', default: 'dist' } } });
  const serve = defineCommand({ name: 'serve', options: { port: { type: 'number', default: 80 } } });
  const chosen = [build, serve][process.argv.length > 0 ? 0 : 1]!;

  expectTypeOf(parse(chosen, []).args).toEqualTypeOf<{ out: string } | { port: number }>();
  expectTypeOf(parseOrExit(chosen, [])).toEqualTypeOf<{ out: string } | { port: number }>();
  await runCli(chosen, []);
  expectTypeOf(wrap(build)[1]).toEqualTypeOf<{ out: string }>();
  expectTypeOf(parse<typeof build>(build, []).args).toEqualTypeOf<{ out: string }>();
  expect(parseOrExit<typeof build>(build, [])).toEqual({ out: 'dist' });
});

test('shares options between commands', () => {
  const shared = { verbose: { type: 'boolean' }, workingDir: { type: 'string', alias: 'w' } } as const;
  const build = defineCommand({
    name: 'build',
    options: { ...shared, watch: { type: 'boolean' } },
    run({ verbose, watch, workingDir }) {
      expectTypeOf(verbose).toEqualTypeOf<boolean | undefined>();
      expectTypeOf(watch).toEqualTypeOf<boolean | undefined>();
      expectTypeOf(workingDir).toEqualTypeOf<string | undefined>();
    },
  });
  const root = defineCommand({ name: 'tool', options: shared, commands: [build] });
  // @ts-expect-error -- its arguments depend on the selected subcommand.
  void ((): unknown => parseOrExit(root));

  const { args } = parse(root, ['build', '--watch']);
  expectTypeOf<Args<typeof shared>>().toEqualTypeOf<{ verbose?: boolean; workingDir?: string }>();
  expectTypeOf(args.watch).toEqualTypeOf<unknown>();
  expectTypeOf(args.verbose).toEqualTypeOf<boolean | undefined>();
  expect(args).toEqual({ watch: true });
});

test('rejects wrong definitions', () => {
  const command = defineCommand({
    name: 'tool',
    options: {
      // @ts-expect-error -- a boolean cannot have choices.
      force: { type: 'boolean', choices: ['yes'] },
      // @ts-expect-error -- the default must be a number.
      retry: { type: 'number', default: '3' },
    },
  });
  defineCommand({
    name: 'tool',
    options: { force: { type: 'boolean' } },
    run(args, { rest }) {
      // @ts-expect-error -- the option is not defined.
      void args.unknown;
      expectTypeOf(rest).toEqualTypeOf<readonly string[]>();
    },
  });
  expect(command.name).toBe('tool');
});

test('rejects properties that the definition does not have', () => {
  defineCommand({
    name: 'tool',
    options: {
      // @ts-expect-error -- a boolean takes no values to collect.
      force: { type: 'boolean', multiple: true },
      // @ts-expect-error -- a number is converted already.
      retry: { type: 'number', parse: Number },
    },
    // @ts-expect-error -- `parse` is the property that validates.
    positionals: { key: { type: 'string', required: true, schema: /^x$/u } },
  });
  const shared = { key: { type: 'string', demandOption: true } } as const;
  // @ts-expect-error -- the shared option has an unknown property.
  defineCommand({ name: 'tool', options: { ...shared } });
  // @ts-expect-error -- the shared option has an unknown property.
  void ((): unknown => runCli({ name: 'tool', options: shared }, []));
  const since = process.argv.length > 0 ? ({ type: 'string', parse: Number } as const) : ({ type: 'number' } as const);
  defineCommand({ name: 'tool', options: { since } });
  const retry = { ...since, type: 'number', parse: Number } as const;
  // @ts-expect-error -- only a string has `parse`, also in a definition that depends on a condition.
  defineCommand({ name: 'tool', options: { retry: process.argv.length > 0 ? since : retry } });
  defineCommand({ name: 'tool', options: process.argv.length > 0 ? { since } : {} });
  defineCommand({ name: 'tool', options: process.argv.length > 0 ? { since } : { force: { type: 'boolean' } } });
  // @ts-expect-error -- one of the two sets of options has an unknown property.
  defineCommand({ name: 'tool', options: process.argv.length > 0 ? shared : { force: { type: 'boolean' } } });
  // @ts-expect-error -- an option that may be absent has an unknown property.
  defineCommand({ name: 'tool', options: { ...(process.argv.length > 0 ? shared : {}) } });
  const open: { type: 'string' } & Record<string, unknown> = { type: 'string' };
  defineCommand({ name: 'tool', options: { open } });
  // @ts-expect-error -- a command has no such setting.
  defineCommand({ name: 'tool', strict: true });

  // @ts-expect-error -- the option has an unknown property.
  parse({ name: 'tool', options: { key: { type: 'string', demandOption: true } } }, []);
  // @ts-expect-error -- the option has an unknown property.
  parseOrExit({ name: 'tool', options: { key: { type: 'string', demandOption: true } } }, []);
  // @ts-expect-error -- the option has an unknown property.
  void ((): unknown => runCli({ name: 'tool', options: { key: { type: 'string', demandOption: true } } }, []));
});

test('accepts a function that is generic in its options', () => {
  const command = withOptions({ out: { type: 'string', default: 'dist' } } as const);

  expectTypeOf(parse(command, []).args).toEqualTypeOf<{ out: string }>();
  expectTypeOf(parseOrExit(command, [])).toEqualTypeOf<{ out: string }>();
  expect(parse(command, []).args).toEqual({ out: 'dist' });
});

function withOptions<O extends Options>(options: O): Command<O> & { commands?: undefined } {
  return { name: 'tool', options };
}

function wrap<C extends Command & { commands?: undefined }>(command: C): [ParseResult<C>, ArgsOf<C>] {
  return [parse(command, []), parseOrExit(command, [])];
}
