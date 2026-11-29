import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";

import {
  buildClaudeArgs,
  materializeClaudeSkills,
  parseClaudeStreamDelta,
  splitShellWords,
} from "./claude-code.js";
import { AUTO_HARNESS_MODEL_ID } from "../../harnesses/src/cli-harness-definition.js";

test("parseClaudeStreamDelta extracts text/thinking token deltas, ignores the rest", () => {
  assert.deepEqual(
    parseClaudeStreamDelta({
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hel" } },
    }),
    { kind: "text", text: "Hel" },
  );
  assert.deepEqual(
    parseClaudeStreamDelta({
      event: {
        type: "content_block_delta",
        delta: { type: "thinking_delta", thinking: "hmm" },
      },
    }),
    { kind: "thinking", text: "hmm" },
  );
  // Non-delta frames + empty deltas → null (no spurious emits).
  assert.equal(
    parseClaudeStreamDelta({ event: { type: "content_block_start" } }),
    null,
  );
  assert.equal(
    parseClaudeStreamDelta({
      event: { type: "content_block_delta", delta: { type: "text_delta", text: "" } },
    }),
    null,
  );
  assert.equal(parseClaudeStreamDelta({}), null);
});

test("splitShellWords splits plain, quoted, and escaped tokens", () => {
  assert.deepEqual(splitShellWords(undefined), []);
  assert.deepEqual(splitShellWords("   "), []);
  assert.deepEqual(splitShellWords("--model claude-opus-4-8"), [
    "--model",
    "claude-opus-4-8",
  ]);
  assert.deepEqual(splitShellWords('--add-dir "/opt/my dir" --foo'), [
    "--add-dir",
    "/opt/my dir",
    "--foo",
  ]);
  assert.deepEqual(splitShellWords("--x 'a b' c"), ["--x", "a b", "c"]);
});

test("materializeClaudeSkills returns null for empty/undefined input", () => {
  assert.equal(materializeClaudeSkills(undefined), null);
  assert.equal(materializeClaudeSkills([]), null);
  assert.equal(materializeClaudeSkills(["", "   "]), null);
});

test("materializeClaudeSkills stages SKILL.md dirs under .claude/skills, skips the rest", () => {
  const good = mkdtempSync(join(tmpdir(), "cskill-good-"));
  const bad = mkdtempSync(join(tmpdir(), "cskill-bad-"));
  writeFileSync(join(good, "SKILL.md"), "# good skill");
  try {
    const mat = materializeClaudeSkills([good, bad]);
    assert.ok(mat, "expected a materialization for a dir with SKILL.md");
    assert.ok(
      existsSync(join(mat.dir, ".claude", "skills", basename(good), "SKILL.md")),
    );
    // `skillsRoot` is the staged root a binding hands to a CLI that takes its
    // skill roots via env (see ClaudeStreamHarnessOptions.sessionSkillDirsEnv).
    assert.equal(mat.skillsRoot, join(mat.dir, ".claude", "skills"));
    assert.ok(existsSync(join(mat.skillsRoot, basename(good), "SKILL.md")));
    assert.equal(
      existsSync(join(mat.dir, ".claude", "skills", basename(bad))),
      false,
    );
    mat.cleanup();
    assert.equal(existsSync(mat.dir), false);
  } finally {
    rmSync(good, { recursive: true, force: true });
    rmSync(bad, { recursive: true, force: true });
  }
});

test("materializeClaudeSkills returns null when no dir has a SKILL.md", () => {
  const bad = mkdtempSync(join(tmpdir(), "cskill-none-"));
  try {
    assert.equal(materializeClaudeSkills([bad]), null);
  } finally {
    rmSync(bad, { recursive: true, force: true });
  }
});

// ---- --model resolution (buildClaudeArgs) --------------------------------

const MINIMAL_REQUEST = {
  workspace_id: "w",
  workspace_dir: "/tmp/w",
  session_id: "s",
  input_id: "i",
  instruction: "hi",
  debug: false,
  provider_id: "p",
  model_id: "m",
  timeout_seconds: 30,
  system_prompt: "",
  workspace_skill_dirs: [],
  mcp_servers: [],
  mcp_tool_refs: [],
  workspace_config_checksum: "c",
  run_started_payload: {},
  model_client: { model_proxy_provider: "p", api_key: "k" },
};

const NO_MODEL_OPTS = {
  id: "t",
  label: "t",
  defaultBinary: "t",
  binaryEnv: "HOLABOSS_T_PATH",
  modelEnv: "HOLABOSS_TEST_MODEL_ENV",
  argsEnv: "HOLABOSS_TEST_ARGS_ENV",
};

function modelArg(selected: string | null | undefined): string[] | null {
  const args = buildClaudeArgs({ ...MINIMAL_REQUEST, selected_model: selected }, null, null, NO_MODEL_OPTS);
  const index = args.indexOf("--model");
  return index === -1 ? null : args.slice(index, index + 2);
}

test("buildClaudeArgs forwards a real model as --model <id>", () => {
  assert.deepEqual(modelArg("glm-5.4"), ["--model", "glm-5.4"]);
  assert.deepEqual(modelArg("  custom-local:glm-5.4 "), ["--model", "custom-local:glm-5.4"]);
});

test("buildClaudeArgs passes no --model when none is selected", () => {
  assert.equal(modelArg(null), null);
  assert.equal(modelArg(undefined), null);
  assert.equal(modelArg(""), null);
  assert.equal(modelArg("   "), null);
});

test("buildClaudeArgs treats the discovery sentinel as 'no model selected'", () => {
  // A picker that only ever showed "Default (auto)" commits
  // AUTO_HARNESS_MODEL_ID. It means "use the CLI's own default" and must not
  // reach the CLI as a literal id, which it would reject.
  assert.equal(modelArg(AUTO_HARNESS_MODEL_ID), null);
});

test("buildClaudeArgs honours the per-host default model env when nothing is selected", () => {
  const previous = process.env.HOLABOSS_TEST_MODEL_ENV;
  process.env.HOLABOSS_TEST_MODEL_ENV = "glm-5.3";
  try {
    assert.deepEqual(modelArg(null), ["--model", "glm-5.3"]);
    // The sentinel falls through to that host default rather than dropping it.
    assert.deepEqual(modelArg(AUTO_HARNESS_MODEL_ID), ["--model", "glm-5.3"]);
    // An explicit session model still wins over the host default.
    assert.deepEqual(modelArg("kimi-k3-2"), ["--model", "kimi-k3-2"]);
  } finally {
    if (previous === undefined) {
      delete process.env.HOLABOSS_TEST_MODEL_ENV;
    } else {
      process.env.HOLABOSS_TEST_MODEL_ENV = previous;
    }
  }
});
