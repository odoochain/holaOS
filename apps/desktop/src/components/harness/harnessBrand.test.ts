import assert from "node:assert/strict";
import { test } from "node:test";

import { harnessBrand } from "./harnessBrand";

/**
 * Maps a harness id to the model-family brand whose mark represents it. This
 * is what `harnessIcon` consults to decide whether an external CLI harness
 * gets a real provider mark (and, through `harnessHasFavicon`, whether its
 * sessions show that mark instead of a generated Hola avatar).
 *
 * `harnessIcon` itself is not imported here: it pulls in vendored
 * `*.svg?raw` assets, which only Vite can load, so the Node test runner cannot
 * evaluate that module. The id → brand mapping below is the part of its
 * decision that is pure logic, and the part CodeBuddy's entry depends on.
 */

test("claude-code and codex resolve to their vendor's brand mark", () => {
  // These are matched by substring ("claude", "codex"). If that ever stops
  // recognising them they silently lose their mark and show a generated avatar.
  assert.equal(harnessBrand("claude-code"), "anthropic");
  assert.equal(harnessBrand("codex"), "openai");
});

test("pi and any Hola-named harness resolve to the Hola brand", () => {
  assert.equal(harnessBrand("pi"), "holaboss");
  assert.equal(harnessBrand("holaboss-agent"), "holaboss");
  // Matched case-insensitively, as harness ids are normalised.
  assert.equal(harnessBrand("PI"), "holaboss");
});

test("codebuddy is not handed another vendor's brand", () => {
  // "codebuddy" contains none of the substrings above, so it must resolve to
  // no model-family brand. It is not an Anthropic or OpenAI product even
  // though its CLI speaks the Claude Code protocol — giving it one of those
  // marks would misattribute it. Its icon comes from its own table entry.
  assert.equal(harnessBrand("codebuddy"), "unknown");
  assert.equal(harnessBrand("CodeBuddy"), "unknown");
  assert.equal(harnessBrand("codebuddy"), harnessBrand("some-unrelated-agent"));
});

test("an unknown or empty id resolves to no brand rather than throwing", () => {
  assert.equal(harnessBrand("not-a-harness"), "unknown");
  assert.equal(harnessBrand(""), "unknown");
});
