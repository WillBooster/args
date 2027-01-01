# @willbooster/args

[![npm version](https://img.shields.io/npm/v/@willbooster/args.svg)](https://www.npmjs.com/package/@willbooster/args)
[![license](https://img.shields.io/npm/l/@willbooster/args.svg)](https://www.npmjs.com/package/@willbooster/args)
[![Test](https://github.com/WillBooster/args/actions/workflows/test.yml/badge.svg)](https://github.com/WillBooster/args/actions/workflows/test.yml)
[![semantic-release](https://img.shields.io/badge/%20%20%F0%9F%93%A6%F0%9F%9A%80-semantic--release-e10079.svg)](https://github.com/semantic-release/semantic-release)
[![wbfy](https://img.shields.io/badge/wbfy-22.24.0-1e90ff.svg)](https://github.com/WillBooster/shared/tree/main/packages/wbfy)

Zero-dependency command-line argument parser written in TypeScript.

- One declaration of a command gives the parser, the argument types, and the help.
- Runs on Node.js and Bun, as ES modules and CommonJS.
- Ambiguous input is an error instead of being silently reinterpreted.

## Usage

```ts
import { defineCommand, type Options, type Positionals, runCli, UsageError } from '@willbooster/args';

const build = defineCommand({
  name: 'build',
  description: 'Build a package',
  options: {
    outDir: { type: 'string', alias: 'o', default: 'dist', description: 'Output directory' },
    format: { type: 'string', choices: ['esm', 'cjs'], description: 'Module format' },
    external: { type: 'string', multiple: true, description: 'Package to leave out of the bundle' },
    minify: { type: 'boolean', default: true, description: 'Minify the output' },
  } as const satisfies Options,
  positionals: {
    packageDir: { type: 'string', required: true, description: 'Package to build' },
  } as const satisfies Positionals,
  async run({ packageDir, outDir, format, external, minify }) {
    // packageDir: string, outDir: string, format?: 'esm' | 'cjs', external?: string[], minify: boolean
    if (format === 'cjs' && !minify) throw new UsageError('--no-minify needs --format esm');
  },
});

await runCli(
  defineCommand({
    name: 'tool',
    version: '1.0.0',
    options: { verbose: { type: 'boolean', alias: 'v', description: 'Show details' } },
    commands: [build],
  })
);
```

```sh
tool build packages/app --out-dir=lib --external react --external zod --no-minify -v
tool build --help
```

Write `options` and `positionals` before the functions of a command, so that TypeScript can infer the arguments. `as const satisfies Options` and `as const satisfies Positionals` make every unknown property written directly in them a type error, typos included, and without `as const` there, the values of `choices` become `string`.

`runCli` prints the help and the version to stdout and exits with 0. It prints a usage error to stderr and exits with 1. Any other error that a command throws rejects the promise of `runCli`.

Two functions parse without running a command:

- `parseOrExit(command)` returns the arguments of a command without subcommands, and prints and exits as `runCli` does. It calls `check`, which must be synchronous, but neither `before` nor `run`.
- `parse(command, argv)` has no side effects. It throws `UsageError`, or `CliExit` when the help or the version is requested. It calls no function of the command but `onUsageError` and the `parse` of a value.

When `runCli` or `parseOrExit` detects an AI coding agent subprocess, `--help` prints a compact single-line-per-entry format that includes parser rules and option constraints, unless a test-environment variable (`NODE_ENV=test`, `VITEST`, `JEST_WORKER_ID`, or `NODE_TEST_CONTEXT`) is set. Set `AI_AGENT=0` to force the human format, or set `AI_AGENT=1` with those test-environment variables unset to force the compact format.

### Options

Keys are in camelCase. The key `outDir` accepts `--out-dir` and `--outDir`, and a key of one letter is a short option such as `-c`. Values can be given as `--name value`, `--name=value`, `-n value`, `-nvalue`, and `-n=value`, and short booleans can be combined as in `-abc`. `--name=` gives a string option the empty string.

| Property         | Meaning                                                                                                              |
| ---------------- | -------------------------------------------------------------------------------------------------------------------- |
| `type`           | `'boolean'`, `'string'`, or `'number'`                                                                               |
| `alias`          | Other names, given as one string or an array                                                                         |
| `required`       | Reports an error when the option is missing                                                                          |
| `default`        | Value when the option is not given                                                                                   |
| `choices`        | Allowed values                                                                                                       |
| `parse`          | Converts a value. A thrown error becomes a usage error. The result for the previous occurrence is passed             |
| `multiple`       | `true` takes one value per occurrence, `'greedy'` takes all the words up to the next option                          |
| `once`           | Rejects a second occurrence, also as `--no-x`. `false` allows it. Unset, `multiple` or `repeatedOptions` decides     |
| `conflicts`      | Keys of options that cannot be given together with this one                                                          |
| `valueOptional`  | An occurrence without a value gives `true`. `'inline'` takes a value only in the same argument, as in `--name=value` |
| `allowDashValue` | Accepts a value that starts with a dash                                                                              |
| `negation`       | For booleans: `'allow'` (default) also accepts `--no-x`, `'forbid'` neither it nor `false`, `'only'` only it         |
| `hidden`         | Leaves the option out of the help                                                                                    |
| `placeholder`    | Name of the value in the help and in error messages                                                                  |
| `secret`         | Keeps the value, the default, the choices, and the message of `parse` out of the help and error messages. See below  |

Set `negation: 'forbid'` for a safety flag such as `--dry-run`, also in a subcommand that defines it again, so that no argument appended to a script that contains it can turn it off.

A subcommand can define an option of its parent again. Giving the option before the name of the subcommand is then an error if the definition of the subcommand does not accept every value that the one of the parent read. That is so with another `type` or `parse` function, with only one of them `multiple`, and with a value that the `choices`, `valueOptional`, or `negation` of the subcommand does not allow. Let both use the same `parse` function, as two functions count as different.

Set `repeatedOptions: 'error'` on a command whose options limit what it deletes, sends, or runs, so that repeating an option in an argument appended to a script is an error instead of replacing the limit stated there. Subcommands inherit it. The setting and the options of the selected command also count for the options before its name, so a subcommand with `'last'` or `once: false` gives up this protection.

A secret value can end up anywhere on a malformed command line, for example as the value of another option. When the selected command, one of its parents, or a subcommand below it declares a `secret`, no error message of this package therefore quotes the command line:

- An unknown option is reported by its position, because its name can contain the value, as in `--keysVALUE`.
- What `parse` throws is shown only when it is a `UsageError`, because errors such as that of `JSON.parse` quote the value.
- What `check` throws is always shown, so it must not contain a value, and neither must a `UsageError`.
- A value given to a subcommand beside the one that declares the `secret` can still be quoted, except to a default command that was selected without its name.

`--help` and `-h` are built in, and so are `--version` and its letter when `version` is set, unless the command defines an option of that name. They take no value, and win over everything else on the command line, errors included: `--help false` and `--help --help=false` print the help and exit with 0, and `--version false` prints the version. The help wins over the version given separately. Of both in combined letters, as in `-vh`, the first one counts. With a value in the same argument, as in `--help=false`, they count as an unknown option, which is an error by default, and do not cancel such a request.

Like any other option, they are ordinary words after `--` and after the first positional with `optionsFirst`, and a value where an option with `allowDashValue` takes the next word.

Options that several commands or packages share are a constant, whose arguments `Args` types:

```ts
export const environmentOptions = {
  environment: { type: 'string', description: 'Environment to load' },
  quiet: { type: 'boolean' },
} as const satisfies Options;
export type EnvironmentArgs = Args<typeof environmentOptions>;

const start = defineCommand({
  name: 'start',
  options: { ...environmentOptions, port: { type: 'number', default: 3000 } },
  run: (args) => loadEnvironment(args), // takes EnvironmentArgs
});
```

### Positionals

Positionals are filled in the order of their keys. They accept `type`, `required`, `default`, `choices`, `parse`, and `secret` as options do. A `variadic` positional takes all the remaining words, and a `named` one can also be given as `--key value`. A key cannot be that of an option of the command or its parents.

A negative number such as `-5` is a plain word, not an option. Set `optionsFirst` for free text, whose later words can then start with a dash. With the default `doubleDash`, users write `--` before a first word that does.

### Commands

| Property                  | Meaning                                                                                                                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `commands`                | Subcommands, which also accept the options of their parents                                                                                                                                                                    |
| `defaultCommand`          | Name of the subcommand to select when the first word names none                                                                                                                                                                |
| `before`, `check`, `run`  | Called in this order. `before` of every parent runs first. A plain error thrown by `check` is a usage error                                                                                                                    |
| `doubleDash`              | `'separate'` puts the arguments after `--` in `context.rest`. By default they are positionals                                                                                                                                  |
| `unknownOptions`          | `'positional'` keeps unknown options in place among the positionals, `'separate'` collects them with their values in `context.unknown`. The built-in help and version options with a value, as in `--help=x`, count as unknown |
| `optionsFirst`            | Treats everything from the first positional on as positionals                                                                                                                                                                  |
| `detachedBooleans`        | Accepts `--flag true` and, unless its negation is forbidden, `--flag false`                                                                                                                                                    |
| `repeatedOptions`         | `'error'` rejects a second occurrence of a `named` positional and of every option, except with `once: false`, or with `multiple` and no `once: true`. By default it is allowed                                                 |
| `onUsageError`            | Observes a usage error, and can change its message, exit code, and footer. Throwing another error keeps the process alive                                                                                                      |
| `version`, `versionAlias` | Text that `--version` prints, and a letter that prints it too                                                                                                                                                                  |
| `epilogue`                | Text at the end of the help                                                                                                                                                                                                    |

At run time, `run` also receives the options of the parents, which its types do not show, so `...rest` in `run({ file, ...rest })` contains them.

### Tests

Test the arguments with `parse`, and the output and the exit code with a child process. `runCli` ends the process on a usage error, so a test that calls it in its own process needs an `onUsageError` that throws another error.

## Migrating from yargs

| yargs                                                   | @willbooster/args                                   |
| ------------------------------------------------------- | --------------------------------------------------- |
| `yargs(hideBin(process.argv)).options(o).strict().argv` | `parseOrExit({ name, options })`                    |
| `.command({ command: 'run <file> [args..]', handler })` | `{ name: 'run', positionals: { file, args }, run }` |
| `.command('$0 [paths..]', …)`                           | `positionals` and `run` of the parent command       |
| `'dry-run': { … }`                                      | `dryRun: { … }`                                     |
| `describe`, `demandOption`, `coerce`                    | `description`, `required`, `parse`                  |
| `type: 'array'`                                         | `type: 'string', multiple: 'greedy'`                |
| `.middleware(f)`, `.check(f)`                           | `before`, `check`                                   |
| `argv._[0]`, `argv['--']`                               | `context.path[0]`, `context.rest`                   |
| `parserConfiguration({ 'populate--': true })`           | `doubleDash: 'separate'`                            |
| `.strict(false)`                                        | `unknownOptions: 'positional'` or `'separate'`      |
| `InferredOptionTypes`, `ArgumentsCamelCase`             | `Args<typeof options, typeof positionals>`          |

What changes for the users of the command:

- An option without its value and a number that is not a number are errors. yargs passes an empty string or `NaN` on.
- Values stay as they were typed. yargs turns the positional `1.0` into `1`.
- The last of repeated options wins by default, unless its `parse` combines it with the previous result. `multiple` collects them, and `once` and `repeatedOptions` decide whether repeating one is an error. yargs makes an array of them.
- `--no-x` works only for booleans, and `--flag false` needs `detachedBooleans`.
- Options of a subcommand must follow its name.
- Too many positionals are always an error. yargs ignores them in some commands that have subcommands.
- A usage error prints one line and a hint about `--help` instead of the whole help, and only the first problem.
- `--version` exists only when `version` is set.
- A value given to the built-in help and version options, as in `--help=false`, is an error unless `unknownOptions` keeps it. yargs prints the help or the version for `=true`, and runs the command for any other value.
- `--help false`, `--version false`, and `--help --help=false` print the help or the version and exit with 0, and so does `-h` in place of `--help`. With the long names, yargs runs the command.

## Migrating from commander

| commander                                                           | @willbooster/args                                                                               |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `.option('-o, --out-dir <dir>', text, value)`                       | `outDir: { type: 'string', alias: 'o', placeholder: 'dir', description: text, default: value }` |
| `.requiredOption(…)`, `.hideHelp()`, `.choices(…)`, `.conflicts(…)` | `required`, `hidden`, `choices`, `conflicts`                                                    |
| `'--name [value]'`, `'--name <values...>'`                          | `valueOptional: true`, `multiple: 'greedy'`                                                     |
| `'--no-color'`                                                      | `color: { type: 'boolean', negation: 'only' }`                                                  |
| `.argument('<files...>')`                                           | `files: { type: 'string', required: true, variadic: true }`                                     |
| `.command('x', { isDefault: true })`                                | `defaultCommand: 'x'`                                                                           |
| `.passThroughOptions()`, `.allowUnknownOption()`                    | `optionsFirst: true`, `unknownOptions: 'positional'`                                            |
| `command.error(message)`                                            | `throw new UsageError(message)`                                                                 |
| `.exitOverride(f)`, `.showHelpAfterError(text)`                     | `onUsageError`                                                                                  |
| `.addHelpText('after', text)`                                       | `epilogue: text`                                                                                |

What changes for the users of the command:

- An option does not take a value that starts with a dash, except a negative number, unless `allowDashValue` is set.
- Booleans also accept `--no-x`, `--x=true`, and `--x=false`. Set `negation: 'forbid'` to reject `--no-x` and `--x=false`.
- `--outDir` is accepted as well as `--out-dir`.
- Words after `--` never select a command.
- Every usage error starts with `error: `, including one thrown by a command.
- There is no `help` command, and an unknown name brings no suggestion.
- A value given to the built-in version letter, as in `-V=1`, is an error unless `unknownOptions` keeps it, as for the other built-in options. commander prints the version.
- `--help` together with `--version` prints the help. commander prints the version.
