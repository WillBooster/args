import { describe, expect, test } from 'bun:test';

import { type Command, parse, UsageError } from '../../src/index.js';

const marker = 'DUMMY';
const words = [
  marker,
  '--',
  '--keys',
  `--keys=${marker}`,
  `--keys${marker}`,
  `--no-keys=${marker}`,
  `-k${marker}`,
  `-${marker}`,
  `-f${marker}`,
  `-f=${marker}`,
  `-fk${marker}`,
  `--force=${marker}`,
  `--no-force=${marker}`,
  `--help=${marker}`,
  `-h${marker}`,
  `--version=${marker}`,
  `-V${marker}`,
  '--mode',
  `--mode=${marker}`,
  '--count',
  '--json',
  '--pattern',
  '--strict',
  '--list',
  '--once=1',
  'deploy',
  'nested',
];

describe('a command line with a misplaced secret', () => {
  const settings: Partial<Command>[] = [
    {},
    { detachedBooleans: true, doubleDash: 'separate' },
    { unknownOptions: 'positional' },
    { unknownOptions: 'separate', optionsFirst: true },
  ];
  const secret = { type: 'string', alias: 'k', secret: true, choices: ['x'] } as const;

  test.each<[string, (setting: Partial<Command>, isSecret: boolean) => Command]>([
    ['the command', (setting, isSecret) => tool({ ...setting, options: { keys: { ...secret, secret: isSecret } } })],
    [
      'a positional',
      (setting, isSecret) => tool({ ...setting, positionals: { keys: { ...secret, secret: isSecret } } }),
    ],
    [
      'a subcommand',
      (setting, isSecret) =>
        tool({ ...setting, commands: [tool({ name: 'deploy', options: { keys: { ...secret, secret: isSecret } } })] }),
    ],
    [
      'a parent',
      (setting, isSecret) =>
        tool({ ...setting, options: { keys: { ...secret, secret: isSecret } }, commands: [tool({ name: 'deploy' })] }),
    ],
    [
      'the default command',
      (setting, isSecret) => ({
        ...setting,
        name: 'tool',
        commands: [tool({ name: 'deploy', options: { keys: { ...secret, secret: isSecret } } })],
        defaultCommand: 'deploy',
      }),
    ],
    [
      'a subcommand beside the default command',
      (setting, isSecret) => ({
        ...setting,
        name: 'tool',
        commands: [
          tool({ name: 'start', commands: [tool({ name: 'nested' })] }),
          tool({ name: 'deploy', options: { keys: { ...secret, secret: isSecret } } }),
        ],
        defaultCommand: 'start',
      }),
    ],
  ])('never has it quoted when %s declares it', (_, create) => {
    for (const setting of settings) {
      expect(messages(create(setting, true)).filter((message) => message.includes(marker))).toEqual([]);
    }
    // The same command lines do quote it when nothing is declared as a secret.
    expect(messages(create({}, false)).some((message) => message.includes(marker))).toBe(true);
  });

  test('is reported with everything that cannot hold it', () => {
    const command = tool({ options: { keys: secret }, commands: [tool({ name: 'deploy' })] });

    expect(messageOf(command, ['--mode', `--keys=${marker}`])).toBe(
      "option '--mode <string>' argument is invalid. Allowed choices are a."
    );
    expect(messageOf(command, ['--force', `--keys${marker}`])).toBe('unknown option in argument 2');
    expect(messageOf(command, [marker])).toBe('unknown command. Available commands are deploy.');
    expect(messageOf(command, ['deploy', '--', '--keys', marker])).toBe(
      "too many arguments for 'deploy'. Expected 0 arguments but got 2."
    );
    expect(messageOf(command, [`--help=${marker}`])).toBe("option '--help' does not take this value");
    expect(messageOf(command, ['--strict', marker])).toBe("option '--strict <string>' argument is invalid. Use 1.");
  });
});

function tool(definition: Partial<Command>): Command {
  return {
    name: 'tool',
    version: '1.0.0',
    versionAlias: 'V',
    ...definition,
    options: {
      force: { type: 'boolean', alias: 'f' },
      mode: { type: 'string', choices: ['a'], allowDashValue: true },
      count: { type: 'number', allowDashValue: true },
      json: { type: 'string', allowDashValue: true, parse: (value) => JSON.parse(value) as unknown },
      pattern: { type: 'string', allowDashValue: true, parse: (value) => new RegExp(`${value}(`, 'u') },
      strict: { type: 'string', allowDashValue: true, parse: rejectWithUsageError },
      list: { type: 'number', multiple: 'greedy' },
      once: { type: 'string', once: true },
      ...definition.options,
    },
  };
}

function rejectWithUsageError(): never {
  throw new UsageError('Use 1.');
}

/** What is reported for every sequence of up to three words. */
function messages(command: Command): string[] {
  const observed: string[] = [];
  const observing = {
    ...command,
    onUsageError: ({ message, footer }: UsageError) => {
      observed.push(`${message} ${footer}`);
    },
  };
  for (const first of words) {
    for (const second of words) {
      for (const argv of [[first], [first, second], ...words.map((third) => [first, second, third])]) {
        const message = messageOf(observing, argv);
        if (message !== undefined) observed.push(message);
      }
    }
  }
  return observed;
}

function messageOf(command: Command, argv: string[]): string | undefined {
  try {
    parse(command, argv);
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}
