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
        description: 'Run a file\nMore details for the run command.',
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
      defineCommand({
        name: 'inspect',
        description: 'Inspect targets',
        optionsFirst: true,
        unknownOptions: 'positional',
        detachedBooleans: true,
        options: {
          dryRun: { type: 'boolean', negation: 'forbid', description: 'Preview only' },
          syncBase: { type: 'boolean', negation: 'only', description: 'Skip base sync' },
          format: {
            type: 'string',
            once: true,
            allowDashValue: true,
            conflicts: ['dryRun', 'syncBase', 'secret'],
            description: 'First line.\n\nSecond line.',
          },
          tag: { type: 'string', multiple: 'greedy', valueOptional: 'inline', description: 'Filter tag' },
          version: { type: 'string', description: 'Target version' },
          token: { type: 'string', secret: true, default: 'hidden-default', choices: ['hidden-choice'] },
        },
        positionals: {
          count: { type: 'number', description: 'Max items' },
        },
      }),
      { name: 'large', description: 'x '.repeat(200_000) },
    ],
  })
);
