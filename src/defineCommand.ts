import type { Command, Options, Positionals } from './types.js';

/**
 * Returns the definition as it is, inferring the types of the arguments that its functions receive. Write `options`
 * and `positionals` before those functions, because TypeScript infers in the order of the properties.
 */
export function defineCommand<
  const O extends Options,
  const P extends Positionals,
  const S extends readonly Command[] | undefined = undefined,
>(command: Command<O, P> & { commands?: S }): Command<O, P> & { commands: S } {
  return command as Command<O, P> & { commands: S };
}
