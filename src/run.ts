import { CliExit, UsageError } from './errors.js';
import { parse, type ParseResult, reportable, select, type Selection } from './parse.js';
import type { ArgsOf, Command, Context } from './types.js';

/**
 * Parses the arguments and runs the selected command. Ends the process after printing the help, the version, or a
 * usage error. Rejects with whatever else a command throws.
 */
export async function runCli(command: Command, argv: readonly string[] = process.argv.slice(2)): Promise<void> {
  const { args, scope, ...context } = exitOnRequest(() => select(command, argv));
  try {
    for (const command of scope.path) await command.before?.(args, context);
    await runCheck(scope.command, args, context);
    await scope.command.run?.(args, context);
  } catch (error) {
    exitOnRequest(() => {
      throw reportable(scope, error);
    });
  }
}

/** Parses the arguments of a command without subcommands, ending the process in the same cases as `runCli`. */
export function parseOrExit<const C extends Command & { commands?: undefined }>(
  command: C,
  argv: readonly string[] = process.argv.slice(2)
): ArgsOf<C> {
  return exitOnRequest(() => (parse(command, argv) as ParseResult & { args: ArgsOf<C> }).args);
}

async function runCheck(command: Command, args: Selection['args'], context: Context): Promise<void> {
  try {
    await command.check?.(args, context);
  } catch (error) {
    throw error instanceof CliExit ? error : new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function exitOnRequest<T>(action: () => T): T {
  try {
    return action();
  } catch (error) {
    if (!(error instanceof CliExit)) throw error;
    if (error instanceof UsageError) {
      process.stderr.write(`error: ${error.message}\n${error.footer ? `${error.footer}\n` : ''}`);
    } else {
      process.stdout.write(error.message);
    }
    process.exit(error.exitCode);
  }
}
