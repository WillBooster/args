const falsyValues = new Set(['0', 'false', 'no', 'off']);
const testRunnerEnvVars = ['VITEST', 'JEST_WORKER_ID', 'NODE_TEST_CONTEXT'] as const;
const exactAgentEnvVars: readonly (readonly [string, readonly string[]])[] = [
  ['CLAUDECODE', ['1']],
  ['CODEX_SANDBOX_NETWORK_DISABLED', ['1']],
  ['GEMINI_CLI', ['1']],
  ['ANTIGRAVITY_AGENT', ['1']],
  ['CURSOR_AGENT', ['1', 'true']],
  ['COPILOT_AGENT', ['1']],
  ['COPILOT_CLI', ['1']],
  ['CLINE_ACTIVE', ['true']],
  ['OPENCODE', ['1']],
  ['AUGMENT_AGENT', ['1', 'true']],
];
const nonEmptyAgentEnvVars = ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'AMP_CURRENT_THREAD_ID'] as const;

/**
 * Detects AI coding agent subprocesses with high precision. IDE-wide, user-config, install-path, filesystem, and TTY
 * heuristics are omitted so human terminals are not misclassified.
 */
export function isAiAgent(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  // Test suites launched by a coding agent inherit its env vars; keep CLI output deterministic under test runners.
  if (env.NODE_ENV === 'test' || testRunnerEnvVars.some((name) => Boolean(env[name]))) return false;

  // Reject explicit opt-outs (e.g. `AI_AGENT=0`) before falling through to vendor-specific markers.
  const standard = env.AI_AGENT?.trim();
  if (standard !== undefined && standard !== '') return !falsyValues.has(standard.toLowerCase());

  return (
    nonEmptyAgentEnvVars.some((name) => Boolean(env[name]?.trim())) ||
    exactAgentEnvVars.some(([name, values]) => {
      const value = env[name];
      return value !== undefined && values.includes(value);
    })
  );
}
