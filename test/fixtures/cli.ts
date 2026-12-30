import { defineCommand, runCli, UsageError } from '../../src/index.js';

const events: string[] = [];

await runCli(
  defineCommand({
    name: 'tool',
    version: '1.2.3',
    description: 'A tool for the tests.\nIt has a second line.',
    epilogue: 'See the manual.',
    options: {
      verbose: { type: 'boolean', alias: 'v', description: 'Show more' },
      secret: { type: 'string', hidden: true },
    },
    async before({ verbose }, { path }) {
      await Promise.resolve();
      events.push(`before ${path.join(' ')} ${String(verbose)}`);
    },
    commands: [
      defineCommand({
        name: 'run',
        aliases: ['r'],
        description: 'Run a file',
        doubleDash: 'separate',
        options: {
          mode: { type: 'string', alias: 'm', choices: ['fast', 'safe'], default: 'fast', description: 'How to run' },
          base: { type: 'string', placeholder: 'ref', description: `Long. ${'word '.repeat(20)}end` },
        },
        positionals: { file: { type: 'string', required: true, description: 'File to run' } },
        check({ mode }, { rest }) {
          events.push('check');
          if (mode === 'safe' && rest.length > 0) throw new Error('--mode safe takes no arguments.');
        },
        async run({ file, mode }, { rest }) {
          await Promise.resolve();
          console.log(JSON.stringify({ events, file, mode, rest }));
          if (file === 'usage') throw new UsageError('bad file', { exitCode: 3, footer: 'Fix it.' });
          if (file === 'crash') throw new Error('crashed');
          if (file === 'code') process.exitCode = 7;
        },
      }),
      {
        name: 'check',
        onUsageError(error) {
          error.exitCode = 2;
          error.message += ' (check)';
        },
      },
      { name: 'large', description: 'x '.repeat(200_000) },
    ],
  })
);
