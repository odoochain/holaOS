import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";

import { CODEBUDDY_MODEL_PROVIDER } from "../../harnesses/src/codebuddy.js";
import type { HarnessSupportedModel } from "../../harnesses/src/types.js";
import { runClaudeStreamHarness, type ClaudeStreamHarnessOptions } from "./claude-code.js";
import { type HarnessHostCodeBuddyRequest } from "./contracts.js";
import { resolveWindowsCliInvocation } from "./windows-cli-invocation.js";

/**
 * CodeBuddy Code harness host runner.
 *
 * `codebuddy` ships the Claude Code stream-json protocol with the same flag
 * names, so this is the Claude-stream runner ({@link runClaudeStreamHarness})
 * bound to the `codebuddy` binary. Only the binding differs — see
 * {@link CODEBUDDY_STREAM_OPTIONS} for the three places CodeBuddy is not a
 * drop-in for `claude` and how each is handled.
 */
const CODEBUDDY_STREAM_OPTIONS: ClaudeStreamHarnessOptions = {
  id: "codebuddy",
  label: "codebuddy",
  defaultBinary: "codebuddy",
  binaryEnv: "HOLABOSS_CODEBUDDY_PATH",
  modelEnv: "HOLABOSS_CODEBUDDY_MODEL",
  argsEnv: "HOLABOSS_CODEBUDDY_ARGS",
  // 1. Skills. Claude Code loads `<added-dir>/.claude/skills/`, so `--add-dir`
  //    alone surfaces the staged workspace skills. CodeBuddy's project home is
  //    `<cwd>/.codebuddy` instead, and it does not read `.claude/skills` from
  //    added dirs — so the staged root is also handed to it through the env
  //    var it scans for extra skill roots. `--add-dir` is still passed, which
  //    keeps the skill folders readable for the files a SKILL.md references.
  sessionSkillDirsEnv: "CODEBUDDY_SESSION_SKILL_DIRS",
  // 2. Nesting markers. The CLI treats an inherited session id as "part of that
  //    session", so a run started from inside a CodeBuddy session must not keep
  //    the parent's. The sandbox flag is a high-risk full permission bypass that
  //    only ever belongs to a deliberate, process-local setting — never
  //    something inherited by accident. (Other `CODEBUDDY_*` config a user may
  //    rely on is left alone, mirroring how `CLAUDE_CODE_*` is handled.)
  stripEnvVars: ["CODEBUDDY_SESSION_ID", "CODEBUDDY_TOOL_CALL_ID", "CODEBUDDY_IS_SANDBOX"],
};

export async function runCodeBuddy(request: HarnessHostCodeBuddyRequest): Promise<number> {
  // 3. Binary. CodeBuddy's npm shim points at an extension-less shebang script
  //    (`bin/codebuddy`), which the Windows shim resolver handles; on every
  //    platform the Claude-stream runner's `spawn` path is otherwise identical.
  return await runClaudeStreamHarness(request, CODEBUDDY_STREAM_OPTIONS);
}

/** Label for a model id as the CLI reports it. A user's own endpoint models are
 *  namespaced `custom-local:<name>`; show the name with the origin beside it so
 *  they read as the user-configured entries they are. */
function codeBuddyModelLabel(id: string): string {
  const custom = /^custom-local:(.+)$/.exec(id);
  return custom ? `${custom[1]} (custom-local)` : id;
}

/**
 * Extract the model ids the CLI advertises in `--help`'s `--model` line:
 *
 *   --model <model>   Model for the current session. … Currently supported:
 *                     (glm-5.4, kimi-k3.1-pro, custom-local:glm-5.4, …)
 *
 * Pure (exported for unit tests). The description may be hard-wrapped to the
 * output width when stdout is not a TTY, so the option's continuation lines are
 * joined before the parenthesised list is read. Returns [] when the line or the
 * list is absent, which the caller turns into "keep the static catalogue".
 */
export function parseCodeBuddyHelpModels(helpText: string): string[] {
  const lines = helpText.split(/\r?\n/);
  const start = lines.findIndex((line) => /^\s*--model\s*</.test(line));
  if (start === -1) {
    return [];
  }
  const block: string[] = [lines[start]!];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    // A blank line ends the option's description; a line whose first
    // non-blank char is `-` is the next option. Anything else is a wrap of
    // this option's description.
    if (line.trim() === "" || /^\s*-/.test(line)) {
      break;
    }
    block.push(line);
  }
  const match = /Currently supported:\s*\(([^)]*)\)/.exec(block.join(" "));
  if (!match) {
    return [];
  }
  return match[1]!
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
}

/**
 * Map advertised ids onto the harness model shape. `defaultId` is the model
 * the CLI itself is configured to use; it carries the picker's `default` flag
 * only while the catalogue still offers it. When it is unset or has dropped
 * out, no entry is flagged and the picker falls back to its first entry —
 * never a model that cannot be run.
 */
function toSupportedModels(
  ids: readonly string[],
  defaultId: string | null,
): HarnessSupportedModel[] {
  const seen = new Set<string>();
  const models: HarnessSupportedModel[] = [];
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      label: codeBuddyModelLabel(id),
      provider: CODEBUDDY_MODEL_PROVIDER,
      ...(defaultId !== null && id === defaultId ? { default: true } : {}),
    });
  }
  return models;
}

/** The bare model id `codebuddy config get model` prints (one line). Returns
 *  null for anything that does not look like a single id, so an error message
 *  or a change to the command's output can never be read as the default
 *  model. An id is one or more `:`-separated segments, each alphanumeric-first
 *  and built from `[A-Za-z0-9._-]`: `glm-5.4` and `custom-local:glm-5.4`
 *  qualify; `Error:`, `(not found)` and a quoted string do not. Pure
 *  (exported for unit tests). */
export function parseCodeBuddyConfigModel(output: string): string | null {
  const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length !== 1) {
    return null;
  }
  const SEGMENT = "[A-Za-z0-9][A-Za-z0-9._-]*";
  return new RegExp(`^(?:${SEGMENT})(?::${SEGMENT})*$`).test(lines[0]!) ? lines[0]! : null;
}

const CLI_OUTPUT_TIMEOUT_MS = 20_000;

/**
 * Run the CLI once with `args` and collect its merged stdout + stderr. Never
 * rejects: resolves "" when the binary cannot be spawned, errors, or exceeds
 * the timeout — callers treat empty output as "nothing learned". Spawns the
 * same way the runner does (Windows shim → node).
 */
function runCodeBuddyCli(args: string[], cwd: string): Promise<string> {
  const codeBuddyBin = (process.env[CODEBUDDY_STREAM_OPTIONS.binaryEnv] ?? "").trim() ||
    CODEBUDDY_STREAM_OPTIONS.defaultBinary;
  const invocation = resolveWindowsCliInvocation(
    CODEBUDDY_STREAM_OPTIONS.defaultBinary,
    codeBuddyBin,
    args,
  );
  let child: ChildProcessByStdio<null, Readable, Readable>;
  try {
    child = spawn(invocation.command, invocation.args, {
      cwd,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return Promise.resolve("");
  }
  return new Promise<string>((resolve) => {
    let settled = false;
    let output = "";
    const finish = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(output);
    };
    const timer = setTimeout(() => {
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
      finish();
    }, CLI_OUTPUT_TIMEOUT_MS);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    // Merge stderr in case a build routes the payload there.
    child.stdout.on("data", (chunk: string) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk: string) => {
      output += chunk;
    });
    child.on("error", () => finish());
    child.on("close", () => finish());
  });
}

/**
 * Live-discover the CodeBuddy model catalogue.
 *
 * Two reads, both straight from the CLI so nothing about the catalogue is
 * assumed:
 *   • `--help` — its `--model` line is the only surface that lists the ids the
 *     signed-in account may use. The set is per account and region, includes
 *     any `custom-local:` models the user wired up, and is replaced wholesale
 *     as the vendor rotates models.
 *   • `config get model` — the model the CLI is configured to fall back to,
 *     which becomes the picker's default if (and only if) it is in that list.
 *
 * Neither makes a model request, so this is cheap enough for every refresh.
 * Never throws: returns [] on any failure so the api-server falls back to the
 * static catalogue.
 */
export async function discoverCodeBuddyModels(cwd: string): Promise<HarnessSupportedModel[]> {
  const ids = parseCodeBuddyHelpModels(await runCodeBuddyCli(["--help"], cwd));
  if (ids.length === 0) {
    return [];
  }
  const defaultId = parseCodeBuddyConfigModel(await runCodeBuddyCli(["config", "get", "model"], cwd));
  return toSupportedModels(ids, defaultId);
}
