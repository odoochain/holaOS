import assert from "node:assert/strict";
import { test } from "node:test";

import { AUTO_HARNESS_MODEL_ID } from "./cli-harness-definition.js";
import {
  CODEBUDDY_MODEL_PROVIDER,
  codeBuddyHarnessDefinition,
} from "./codebuddy.js";

/**
 * The CodeBuddy harness reads its model catalogue live from the CLI — the ids
 * from `codebuddy --help`, the default from `codebuddy config get model` (see
 * harness-host discoverCodeBuddyModels). That is deliberate: the vendor's
 * catalogue was replaced wholesale between two runs an hour apart, so any list
 * written down here would be stale on arrival and would offer models the CLI
 * cannot run.
 *
 * These tests pin that decision, so moving back to a hand-maintained list is a
 * deliberate change rather than a silent one.
 */

const adapter = codeBuddyHarnessDefinition.runtimeAdapter;
const models = adapter.supportedModels;

test("live discovery is on, which is what keeps a stale list out of the picker", () => {
  assert.equal(adapter.dynamicModelDiscovery, true);
  assert.equal(adapter.hostCommand, "run-codebuddy");
  assert.equal(codeBuddyHarnessDefinition.id, "codebuddy");
});

test("the static catalogue is only a 'use the CLI default' placeholder", () => {
  // It is what the picker is left with when discovery fails — i.e. when the
  // CLI could not be run — so it must stay non-empty (an empty list would send
  // the desktop to the Hola provider picker, wrong for a CLI harness) while
  // naming no model of its own. The runner treats this id as "no --model flag",
  // so it can never fail on an id that no longer exists.
  assert.equal(models.length, 1);
  assert.equal(models[0]?.id, AUTO_HARNESS_MODEL_ID);
  assert.equal(models[0]?.provider, CODEBUDDY_MODEL_PROVIDER);
  assert.ok(models[0]?.label?.trim());
  // The placeholder IS the default, which is what makes "no real model named"
  // and "the picker has a default" both true at once.
  assert.equal(models[0]?.default, true);
});
