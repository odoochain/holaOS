import assert from "node:assert/strict";
import { test } from "node:test";

import {
  CODE_PLAN_HINT,
  harnessLoginHint,
  isBetaHarness,
  usesExternalCodePlan,
} from "./harnessMeta";

/**
 * Per-harness presentation metadata. Pure functions over the harness id, so
 * these pin the decisions the UI is making for each shipped harness.
 */

const EXTERNAL_PLAN_HARNESSES = ["claude-code", "codex", "codebuddy"];

test("external-plan harnesses are exactly the CLI agents that bill against the user's own subscription", () => {
  // The hint ("to use with your code plan") tells users the agent runs on
  // their existing coding plan rather than the built-in model proxy. Each CLI
  // harness here does; pi/Hola is the built-in proxy and must not say so.
  for (const id of EXTERNAL_PLAN_HARNESSES) {
    assert.equal(usesExternalCodePlan(id), true, `${id} should be flagged`);
  }
  assert.equal(usesExternalCodePlan("pi"), false);
  // Any harness that is not one of ours is not claimed either way.
  assert.equal(usesExternalCodePlan("some-other-agent"), false);
  assert.equal(usesExternalCodePlan(null), false);
  assert.equal(usesExternalCodePlan(undefined), false);
  assert.equal(usesExternalCodePlan(""), false);
});

test("usesExternalCodePlan matches case-insensitively, as harness ids are normalised", () => {
  assert.equal(usesExternalCodePlan("CodeBuddy"), true);
  // No trimming: ids reach here already normalised, so padded input is not
  // one of ours. Pins the behaviour rather than silently relying on it.
  assert.equal(usesExternalCodePlan(" claude-code "), false);
});

test("the code-plan hint is a single shared string so every surface shows the same copy", () => {
  assert.equal(typeof CODE_PLAN_HINT, "string");
  assert.ok(CODE_PLAN_HINT.trim().length > 0);
});

test("each CLI harness has an exact login command, naming the binary the user runs", () => {
  // When a harness reports "needs setup", the UI shows this exact command.
  // A wrong one sends the user to a command that does not exist.
  const expected: Record<string, string> = {
    codex: "codex login",
    "claude-code": "claude  (then sign in)",
    // CodeBuddy has no `login` subcommand; starting the CLI brings up sign-in.
    codebuddy: "codebuddy  (then sign in)",
  };
  for (const [id, command] of Object.entries(expected)) {
    const hint = harnessLoginHint(id, "Display Name");
    assert.ok(hint.includes(`\`${command}\``), `${id}: expected command in hint, got "${hint}"`);
    assert.ok(hint.startsWith("Sign in to the Display Name CLI:"), `${id}: hint should name the agent`);
    assert.ok(hint.includes("re-detect"), `${id}: hint should tell the user to re-detect`);
  }
});

test("harnessLoginHint falls back to a generic instruction for a harness with no known command", () => {
  const hint = harnessLoginHint("unknown-agent", "Unknown Agent");
  assert.ok(hint.startsWith("Authenticate the Unknown Agent CLI"), `got "${hint}"`);
  assert.ok(hint.includes("re-detect"));
  // Without a display name, the id stands in so the hint is never nameless.
  assert.ok(harnessLoginHint("unknown-agent").includes("unknown-agent"));
  // A null id must not throw and still yields a usable sentence.
  assert.ok(harnessLoginHint(null, "Fallback").includes("Fallback"));
});

test("harnessLoginHint is case-insensitive on the id", () => {
  assert.ok(harnessLoginHint("CODEBUDDY", "CodeBuddy").includes("`codebuddy"));
});

test("no shipped harness is flagged Beta", () => {
  for (const id of ["pi", "claude-code", "codex", "codebuddy"]) {
    assert.equal(isBetaHarness(id), false, `${id} should not be Beta`);
  }
  assert.equal(isBetaHarness(null), false);
  assert.equal(isBetaHarness(undefined), false);
});
