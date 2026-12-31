import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseOrExit, runCli, UsageError } from '../../src/index.js';

let outDir: string;

beforeAll(async () => {
  outDir = await mkdtemp(path.join(tmpdir(), 'args-'));
  await Bun.build({
    entrypoints: [path.join(import.meta.dir, '../fixtures/cli.ts')],
    naming: 'cli.mjs',
    outdir: outDir,
    target: 'node',
  });
});

afterAll(async () => {
  await rm(outDir, { force: true, recursive: true });
});

describe.each(['node', 'bun'])('runCli on %s', (runtime) => {
  test('runs before, check, and the command in this order', async () => {
    const result = await run('-v', 'r', 'a.ts', '--', '--mode', '1.0');

    expect(result).toEqual({ exitCode: 0, stderr: '', stdout: expect.any(String) });
    expect(JSON.parse(result.stdout)).toEqual({
      events: ['before run true', 'check'],
      file: 'a.ts',
      mode: 'fast',
      rest: ['--mode', '1.0'],
    });
  });

  test('keeps the exit code that the command sets', async () => {
    const { exitCode } = await run('run', 'code');
    expect(exitCode).toBe(7);
  });

  test.each<[string[], number, string]>([
    [['run'], 1, "error: missing required argument 'file'\nRun 'tool run --help' for usage.\n"],
    [
      ['run', 'a', '-m', 'safe', '--', 'b'],
      1,
      "error: --mode safe takes no arguments.\nRun 'tool run --help' for usage.\n",
    ],
    [['check', '--x'], 2, "error: unknown option '--x' (check)\nRun 'tool check --help' for usage.\n"],
    [['run', 'usage'], 3, 'error: bad file\nFix it.\n'],
  ])('reports the usage error of %p on stderr', async (argv, exitCode, stderr) => {
    expect(await run(...argv)).toMatchObject({ exitCode, stderr });
  });

  test('leaves other errors to the runtime', async () => {
    const { exitCode, stderr } = await run('run', 'crash');

    expect(exitCode).toBe(1);
    expect(stderr).toContain('crashed');
    expect(stderr).not.toContain('--help');
  });

  test('prints the help and the version on stdout', async () => {
    expect(await run('--version')).toEqual({ exitCode: 0, stderr: '', stdout: '1.2.3\n' });

    const root = await run('--help');
    expect(root).toMatchObject({ exitCode: 0, stderr: '' });
    for (const text of ['It has a second line.', 'run, r', 'Run a file', '-v, --verbose', 'See the manual.']) {
      expect(root.stdout).toContain(text);
    }
    expect(root.stdout).not.toContain('secret');

    const { stdout } = await run('run', '--help');
    for (const text of ['<file>', '--base <ref>', 'choices: fast, safe', 'default: "fast"', '-v, --verbose']) {
      expect(stdout).toContain(text);
    }
    expect(Math.max(...stdout.split('\n').map(({ length }) => length))).toBeLessThanOrEqual(80);
  });

  test('prints compact help only for high-precision AI agent subprocesses', async () => {
    const compactRoot = await spawnCli(cleanEnv({ AI_AGENT: '1' }), '--help');
    expect(compactRoot).toMatchObject({ exitCode: 0, stderr: '' });
    expect(compactRoot.stdout).toContain('Usage: tool [options] <command>\n');
    expect(compactRoot.stdout).toContain('run, r: Run a file More details for the run command.\n');
    expect(compactRoot.stdout).not.toContain('-h, --help');
    expect(compactRoot.stdout).not.toContain('\n\n');

    const compactRun = await spawnCli(cleanEnv({ CLAUDECODE: '1' }), 'run', '--help');
    expect(compactRun.stdout).toContain(
      'Parsing: -- separates remaining args from positionals; positive boolean flags accept =true/=false, and long ones accept --no-<flag>\n'
    );
    expect(compactRun.stdout).toContain(`--base <ref>: Long. ${'word '.repeat(20)}end\n`);

    const compactInspect = await spawnCli(cleanEnv({ CODEX_THREAD_ID: 'thread-1' }), 'inspect', '--help');
    expect(compactInspect.stdout).toContain(
      "Parsing: everything from the first positional on is literal, including options and --; unknown options kept as positionals; positive boolean flags accept =true/=false or separate true/false, and long ones accept --no-<flag> ('no negation' accepts only true)\n"
    );
    expect(compactInspect.stdout).toContain('Args:\ncount <number>: Max items\n');
    expect(compactInspect.stdout).toContain('--dry-run: Preview only (key: dryRun; no negation)\n');
    expect(compactInspect.stdout).toContain('--tag[=<string>]: Filter tag (repeatable)\n');
    expect(compactInspect.stdout).toContain(
      '--format <string>: First line. Second line. (once; allow-dash; conflicts with option keys: dryRun, syncBase)\n'
    );
    expect(compactInspect.stdout).not.toContain('Print the version');
    expect(compactInspect.stdout).not.toContain('hidden-');
    expect(compactInspect.stdout).not.toContain('--secret');

    for (const humanEnv of [
      {},
      { AI_AGENT: '0', CLAUDECODE: '1', ANTIGRAVITY_AGENT: '1' },
      { NODE_ENV: 'test', AI_AGENT: 'github_copilot_vscode_agent', CLAUDECODE: '1' },
      {
        CODEX_SANDBOX: 'seatbelt',
        CODEX_SANDBOX_NETWORK_DISABLED: '1',
        OPENCODE: '1',
        OPENCODE_TERMINAL: '1',
        CLINE_ACTIVE: 'true',
      },
      { CURSOR_TRACE_ID: 'trace-1', TERM_PROGRAM: 'kiro', REPL_ID: 'repl-1', JUNIE_DATA: '/tmp', GOOSE_PROVIDER: 'x' },
    ]) {
      const { stdout } = await spawnCli(cleanEnv(humanEnv), 'run', '--help');
      expect(stdout).toContain('Arguments:\n');
      expect(stdout).toContain('-h, --help');
    }
  });

  test('prints a help larger than the buffer of a pipe completely', async () => {
    const { stdout } = await run('large', '--help');
    expect(stdout).toEndWith('Print this help\n');
  });

  test('lets a hook replace the end of the process by its own error', async () => {
    const command = {
      name: 'tool',
      onUsageError: ({ message }: UsageError) => {
        throw new TypeError(message);
      },
      run: () => {
        throw new UsageError('from run');
      },
    };

    await expect(runCli(command, ['--nope'])).rejects.toThrow(new TypeError("unknown option '--nope'"));
    await expect(runCli(command, [])).rejects.toThrow(new TypeError('from run'));
  });

  async function run(...argv: string[]): Promise<{ exitCode: number; stderr: string; stdout: string }> {
    return await spawnCli(cleanEnv({}), ...argv);
  }

  async function spawnCli(
    env: Record<string, string | undefined> | undefined,
    ...argv: string[]
  ): Promise<{ exitCode: number; stderr: string; stdout: string }> {
    const args =
      runtime === 'bun'
        ? ['--no-env-file', path.join(outDir, 'cli.mjs'), ...argv]
        : [path.join(outDir, 'cli.mjs'), ...argv];
    const child = Bun.spawn([runtime, ...args], {
      env,
      stderr: 'pipe',
      stdout: 'pipe',
    });
    const [exitCode, stderr, stdout] = await Promise.all([
      child.exited,
      new Response(child.stderr).text(),
      new Response(child.stdout).text(),
    ]);
    return { exitCode, stderr, stdout };
  }
});

test('parseOrExit uses compact help for AI agents while parse stays environment-independent', async () => {
  const indexUrl = new URL('../../src/index.ts', import.meta.url).href;
  const optionDef = "{ name: 'tool', options: { dryRun: { type: 'boolean', negation: 'forbid' } } }";

  const compact = await runSnippet(
    `import { parseOrExit } from ${JSON.stringify(indexUrl)}; parseOrExit(${optionDef}, ['--help']);`,
    { AI_AGENT: '1' }
  );
  expect(compact).toBe(
    'Usage: tool [options]\nParsing: positive boolean flags accept =true only\nOptions:\n--dry-run: (no negation)\n'
  );

  const strict = await runSnippet(
    `import { parseOrExit } from ${JSON.stringify(indexUrl)}; parseOrExit({ name: 'tool', repeatedOptions: 'error', options: { out: { type: 'string' }, sum: { type: 'string', once: false }, tag: { type: 'string', multiple: 'greedy' }, label: { type: 'string', multiple: 'greedy', once: true } } }, ['--help']);`,
    { AI_AGENT: '1' }
  );
  expect(strict).toBe(
    'Usage: tool [options]\nParsing: options cannot be repeated unless marked repeatable\nOptions:\n--out <string>\n--sum <string>: (repeatable)\n--tag <string...>: (repeatable)\n--label <string...>: (once)\n'
  );

  const lenientChild = await runSnippet(
    `import { parseOrExit } from ${JSON.stringify(indexUrl)}; parseOrExit({ name: 'tool', repeatedOptions: 'error', options: { out: { type: 'string' } }, commands: [{ name: 'free', repeatedOptions: 'last' }] }, ['free', '--help']);`,
    { AI_AGENT: '1' }
  );
  expect(lenientChild).toContain('Parsing: options can be repeated unless marked once\n');

  const pure = await runSnippet(
    `import { CliExit, parse } from ${JSON.stringify(indexUrl)}; try { parse(${optionDef}, ['--help']); } catch (error) { if (error instanceof CliExit) process.stdout.write(error.message); }`,
    { AI_AGENT: '1' }
  );
  expect(pure).toContain('-h, --help');
});

async function runSnippet(code: string, overrides: Record<string, string | undefined>): Promise<string> {
  const child = Bun.spawn(['bun', '--no-env-file', '-e', code], {
    env: cleanEnv(overrides),
    stderr: 'pipe',
    stdout: 'pipe',
  });
  const [exitCode, stderr, stdout] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
    new Response(child.stdout).text(),
  ]);
  expect({ exitCode, stderr }).toEqual({ exitCode: 0, stderr: '' });
  return stdout;
}

function cleanEnv(overrides: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (
      value !== undefined &&
      !/^(?:BUN_OPTIONS|NODE_ENV|VITEST|JEST_WORKER_ID|NODE_TEST_CONTEXT|AI_AGENT|CLAUDECODE|CODEX_|GEMINI_CLI|ANTIGRAVITY_|CURSOR_|COPILOT_|CLINE_ACTIVE|OPENCODE|AUGMENT_AGENT|AMP_CURRENT_THREAD_ID)/u.test(
        key
      )
    ) {
      env[key] = value;
    }
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) env[key] = value;
  }
  return env;
}

test('parseOrExit reports what check rejects', () => {
  const command = {
    name: 'tool',
    options: { all: { type: 'boolean' }, only: { type: 'string' } },
    check: ({ all, only }: { all?: boolean; only?: string }) => {
      if (all && only) throw new Error('Choose one of --all and --only.');
    },
    onUsageError: ({ message, footer }: UsageError) => {
      throw new TypeError(`${message} ${footer}`);
    },
  } as const;

  expect(parseOrExit(command, ['--all'])).toEqual({ all: true });
  expect(() => parseOrExit(command, ['--all', '--only', 'x'])).toThrow(
    new TypeError("Choose one of --all and --only. Run 'tool --help' for usage.")
  );
  expect(() => parseOrExit({ name: 'tool', check: () => Promise.reject(new Error('late')) }, [])).toThrow(
    "Command 'tool' has an asynchronous 'check', which only 'runCli' can await."
  );
});
