import assert from "node:assert/strict";
import test from "node:test";

import { HARNESS_DEFINITIONS } from "../../harnesses/src/index.js";
import type { HarnessSupportedModel } from "../../harnesses/src/types.js";
import { discoverHarnessModels, HARNESS_MODEL_DISCOVERERS } from "./model-discovery.js";

/**
 * `discoverHarnessModels` is what the `harness-host discover-models --harness
 * <id>` subcommand dispatches to, out of process, from the api-server's status
 * path. Its contract is the whole point of the module: route by harness id,
 * answer [] for anything unknown, and never let a discoverer's failure escape
 * (the caller reads [] as "keep the static catalogue").
 *
 * The real discoverers spawn their CLIs, so routing is verified by swapping the
 * registry entry for a stub rather than depending on what is installed.
 */

async function withDiscoverer(
  harnessId: string,
  stub: (cwd: string) => Promise<HarnessSupportedModel[]>,
  run: () => Promise<void>,
): Promise<void> {
  const hadOriginal = Object.prototype.hasOwnProperty.call(HARNESS_MODEL_DISCOVERERS, harnessId);
  const original = HARNESS_MODEL_DISCOVERERS[harnessId];
  HARNESS_MODEL_DISCOVERERS[harnessId] = stub;
  try {
    await run();
  } finally {
    if (hadOriginal) {
      HARNESS_MODEL_DISCOVERERS[harnessId] = original!;
    } else {
      delete HARNESS_MODEL_DISCOVERERS[harnessId];
    }
  }
}

const STUB_MODEL: HarnessSupportedModel = { id: "m1", label: "M1", provider: "stub" };

test("every harness that declares live discovery has a discoverer registered", () => {
  // The adapter flags (`dynamicModelDiscovery`) and this registry are declared
  // in different packages. A harness flagged for discovery but missing here
  // silently never discovers anything and falls back to its static list with
  // no error anywhere — so the two lists are pinned against each other.
  const flagged = HARNESS_DEFINITIONS.filter((d) => d.runtimeAdapter.dynamicModelDiscovery)
    .map((d) => d.id);
  assert.ok(flagged.length > 0, "no harness declares dynamicModelDiscovery");
  for (const id of flagged) {
    assert.equal(
      typeof HARNESS_MODEL_DISCOVERERS[id],
      "function",
      `${id} declares dynamicModelDiscovery but has no discoverer`,
    );
  }
});

test("the registry carries a discoverer for codex and codebuddy, and none for pi or claude-code", () => {
  assert.equal(typeof HARNESS_MODEL_DISCOVERERS.codex, "function");
  assert.equal(typeof HARNESS_MODEL_DISCOVERERS.codebuddy, "function");
  // pi uses the runtime provider catalogue and claude-code a static list;
  // neither is discovered live, and a stray entry here would spawn a CLI for
  // nothing on every status refresh.
  assert.equal(HARNESS_MODEL_DISCOVERERS.pi, undefined);
  assert.equal(HARNESS_MODEL_DISCOVERERS["claude-code"], undefined);
});

test("routes to the discoverer registered under the harness id and hands it the cwd", async () => {
  const seenCwd: string[] = [];
  await withDiscoverer("codebuddy", async (cwd) => {
    seenCwd.push(cwd);
    return [STUB_MODEL];
  }, async () => {
    assert.deepEqual(await discoverHarnessModels("codebuddy", "/some/workspace"), [STUB_MODEL]);
  });
  assert.deepEqual(seenCwd, ["/some/workspace"]);
});

test("an unknown harness id resolves [] rather than throwing", async () => {
  assert.deepEqual(await discoverHarnessModels("not-a-harness", "/tmp"), []);
  assert.deepEqual(await discoverHarnessModels("", "/tmp"), []);
  // Ids are matched exactly — no case folding or prefix match.
  assert.deepEqual(await discoverHarnessModels("CodeBuddy", "/tmp"), []);
});

test("a discoverer that throws synchronously is swallowed into []", async () => {
  // The status path must survive a CLI that is installed but broken.
  await withDiscoverer("codebuddy", () => {
    throw new Error("spawned CLI exploded synchronously");
  }, async () => {
    assert.deepEqual(await discoverHarnessModels("codebuddy", "/tmp"), []);
  });
});

test("a discoverer that rejects is swallowed into []", async () => {
  await withDiscoverer("codex", async () => {
    throw new Error("handshake failed");
  }, async () => {
    assert.deepEqual(await discoverHarnessModels("codex", "/tmp"), []);
  });
});

test("a stubbed discoverer is removed again after the test, restoring the real routing", () => {
  // Guards the helper itself: if it leaked a stub, later tests in this process
  // would route to a fake instead of the real discoverer.
  assert.notEqual(HARNESS_MODEL_DISCOVERERS.codebuddy, undefined);
  assert.equal(HARNESS_MODEL_DISCOVERERS["never-registered"], undefined);
});
