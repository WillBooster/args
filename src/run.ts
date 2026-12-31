import { writeSync } from 'node:fs';

import { isAiAgent } from './agent.js';
import { CliExit, messageOf, UsageError } from './errors.js';
import { reportable, select, type Selection } from './parse.js';
import type { ArgsOf, Command, KnownProperties, KnownPropertiesOf, Options, Positionals } from './types.js';

/**
 * Parses the arguments and runs the selected command. Ends the process after printing the help, the version, or a
 * usage error. Rejects with whatever else a command throws.
 */
export function runCli<const O extends Options, const P extends Positionals>(
  command: Command<O, P> & KnownProperties<O, P>,
  argv?: readonly string[]
): Promise<void>;
export function runCli<const C extends Command>(
  command: C & KnownPropertiesOf<C>,
  argv?: readonly string[]
): Promise<void>;
export async function runCli(command: Command, argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const { args, scope, ...context } = exitOnRequest(() => select(command, argv, { compactHelp: isAiAgent() }));
  try {
    for (const command of scope.path) await command.before?.(args, context);
    try {
      await scope.command.check?.(args, context);
    } catch (error) {
      throw toUsageError(error);
    }
    await scope.command.run?.(args, context);
  } catch (error) {
    exitOnRequest(() => {
      throw reportable(scope, error);
    });
  }
}

/**
 * Parses the arguments of a command without subcommands, ending the process in the same cases as `runCli`. Calls
 * `check`, which must be synchronous, but neither `before` nor `run`.
 */
export function parseOrExit<const C, const O extends Options, const P extends Positionals>(
  command: C & Command<O, P> & { commands?: undefined } & KnownProperties<O, P>,
  argv?: readonly string[]
): ArgsOf<C>;
export function parseOrExit<const C extends Command & { commands?: undefined }>(
  command: C & KnownPropertiesOf<C>,
  argv?: readonly string[]
): ArgsOf<C>;
export function parseOrExit(command: Command, argv: readonly string[] = process.argv.slice(2)): unknown {
  const { args } = exitOnRequest(() => {
    const selection = select(command, argv, { compactHelp: isAiAgent() });
    runSynchronousCheck(command, selection);
    return selection;
  });
  return args;
}

function runSynchronousCheck(command: Command, { args, scope, ...context }: Selection): void {
  let result: void | PromiseLike<void>;
  try {
    result = command.check?.(args, context);
  } catch (error) {
    throw reportable(scope, toUsageError(error));
  }
  if (typeof result?.then === 'function') {
    // A rejection that nobody handles would end the process even when the caller catches the error below.
    Promise.resolve(result).catch(() => {});
    throw new TypeError(`Command '${command.name}' has an asynchronous 'check', which only 'runCli' can await.`);
  }
}

function toUsageError(error: unknown): CliExit {
  return error instanceof CliExit ? error : new UsageError(messageOf(error));
}

function exitOnRequest<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (!(error instanceof CliExit)) throw error;
    if (error instanceof UsageError) {
      writeFully(process.stderr.fd, `error: ${error.message}\n${error.footer ? `${error.footer}\n` : ''}`);
    } else {
      writeFully(process.stdout.fd, error.message);
    }
    process.exit(error.exitCode);
  }
}

/** `process.stdout.write` can be asynchronous when the output is a pipe, and `process.exit` then drops the rest. */
function writeFully(fd: number, text: string): void {
  let remaining = Buffer.from(text);
  while (remaining.length > 0) {
    try {
      remaining = remaining.subarray(writeSync(fd, remaining));
    } catch (error) {
      // The reader of a non-blocking pipe is behind. Any other failure, such as a closed pipe, leaves nobody to tell.
      if ((error as NodeJS.ErrnoException).code !== 'EAGAIN') return;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1);
    }
  }
}
