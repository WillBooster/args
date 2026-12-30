/** Ends the process without running a command: printing the help or the version, or reporting a usage error. */
export class CliExit extends Error {
  // The build minifies the class names, so an error cannot take its name from them.
  override name = 'CliExit';
  exitCode: number;

  constructor(message: string, exitCode = 0) {
    super(message);
    this.exitCode = exitCode;
  }
}

/** The command line is wrong. Throw it from `run` to report a problem in the same way as the parser does. */
export class UsageError extends CliExit {
  override name = 'UsageError';
  /** Text printed below the message. It is set to a hint about `--help` unless it is given. */
  footer?: string;

  constructor(message: string, { exitCode = 1, footer }: { exitCode?: number; footer?: string } = {}) {
    super(message, exitCode);
    this.footer = footer;
  }
}

export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  try {
    return String(error);
  } catch {
    // An object without a prototype has no conversion to a string.
    return Object.prototype.toString.call(error);
  }
}
