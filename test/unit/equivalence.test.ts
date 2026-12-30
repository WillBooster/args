import { describe, expect, test } from 'bun:test';

import { Command as CommanderCommand, Option } from 'commander';
import yargs from 'yargs';

import { type Command, defineCommand, parse } from '../../src/index.js';

type Outcome = Record<string, unknown> | 'usage error';

const words = ['serve', 'a', '7', '-3', '', '-', '--', '-d', '--dry-run', '--no-dry-run', '--dry-run=false'];
const valued = ['--mode', '--mode=x', '--mode=', '-m', '--port', '--port=8', '--list', '--unknown', '-dm', '-z'];
const tokens = [...words, ...valued];
const combined = ['a', '-3', '--', '--dry-run', '--mode', '--list'];
const commandLines = [
  ...tokens.flatMap((first) => tokens.map((second) => [first, second])),
  ...combined.flatMap((first) => combined.flatMap((second) => combined.map((third) => [first, second, third]))),
];

const tool = defineCommand({
  name: 'tool',
  options: { dryRun: { type: 'boolean', alias: 'd' } },
  commands: [
    {
      name: 'serve',
      doubleDash: 'separate',
      options: {
        mode: { type: 'string', alias: 'm' },
        port: { type: 'number' },
        list: { type: 'string', multiple: 'greedy' },
      },
      positionals: { target: { type: 'string' } },
    },
  ],
});

describe('yargs', () => {
  test('gives the same arguments wherever both accept the command line', () => {
    const accepted = compare(tool, runYargs, (argv) => {
      // yargs collects repeated scalars into arrays, and gives a scalar without a value an empty string or nothing.
      const names = argv.map((token) => token.replace('-dm', '-m').replace(/=.*/u, '').replace(/^-m$/u, '--mode'));
      // yargs also turns a lone dash into an empty string.
      if (argv.includes('-')) return true;
      return ['--mode', '--port'].some((name) => names.filter((other) => other === name).length > 1);
    });
    expect(accepted).toBeGreaterThan(100);
  }, 60_000);
});

describe('commander', () => {
  test('gives the same arguments wherever both accept the command line', () => {
    const command = { ...tool, commands: [{ ...tool.commands[0]!, doubleDash: 'positional' as const }] };
    const accepted = compare(command, runCommander, (argv) => argv.includes('--no-dry-run'));
    expect(accepted).toBeGreaterThan(100);
  }, 60_000);
});

/** Compares all the short command lines, and returns how many of them both parsers accepted. */
function compare(
  command: Command,
  run: (argv: string[]) => Outcome,
  isDeliberateDifference: (argv: string[]) => boolean
): number {
  const differences: unknown[] = [];
  let accepted = 0;
  for (const tail of commandLines) {
    const argv = ['serve', ...tail];
    const actual = runArgs(command, argv);
    const expected = run(argv);
    if (actual === 'usage error' || expected === 'usage error' || isDeliberateDifference(argv)) continue;
    accepted++;
    if (!Bun.deepEquals(actual, expected)) differences.push({ argv, actual, expected });
  }
  expect(differences).toEqual([]);
  return accepted;
}

function runArgs(command: Command, argv: string[]): Outcome {
  try {
    const { args, rest } = parse(command, argv);
    return { ...args, rest };
  } catch {
    return 'usage error';
  }
}

function runYargs(argv: string[]): Outcome {
  let outcome: Outcome = 'usage error';
  const parser = yargs()
    .options({ dryRun: { type: 'boolean', alias: 'd' } })
    .command(
      'serve [target]',
      '',
      (command) =>
        command
          .parserConfiguration({ 'populate--': true, 'parse-positional-numbers': false })
          .positional('target', { type: 'string' })
          .options({
            mode: { type: 'string', alias: 'm' },
            port: { type: 'number' },
            list: { type: 'string', array: true },
          }),
      ({ mode, port, list, dryRun, target, '--': rest = [] }) => {
        outcome = { ...defined({ mode, port, list, dryRun, target }), rest };
      }
    )
    .strict()
    .exitProcess(false)
    .fail((message) => {
      throw new Error(message);
    });
  try {
    parser.parseSync(argv);
  } catch {
    return 'usage error';
  }
  return outcome;
}

function runCommander(argv: string[]): Outcome {
  let outcome: Outcome = 'usage error';
  const program = new CommanderCommand('tool').option('-d, --dry-run').exitOverride();
  program.configureOutput({ writeErr: () => {} });
  program
    .command('serve')
    .argument('[target]')
    .option('-m, --mode <mode>')
    .addOption(new Option('--port <port>').argParser(Number))
    .option('--list <list...>')
    .action((target: string | undefined, options: Record<string, unknown>) => {
      outcome = { ...defined({ ...program.opts(), ...options, target }), rest: [] };
    });
  try {
    program.parse(argv, { from: 'user' });
  } catch {
    return 'usage error';
  }
  return outcome;
}

function defined(values: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}
