import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  invalidateHarnessAvailabilityCache,
  listHarnessAvailability,
  resolveHarnessAvailabilityWithModels,
} from "./harness-availability.js";

// Every harness that is gated on a local CLI binary. pi/Hola runs in-process
// and has no binary requirement, so it is deliberately not in this list.
const CLI_HARNESS_IDS = ["claude-code", "codex", "codebuddy"] as const;

test("listHarnessAvailability covers every registered harness", () => {
  invalidateHarnessAvailabilityCache();
  const ids = listHarnessAvailability().map((entry) => entry.id);
  for (const expected of ["pi", ...CLI_HARNESS_IDS]) {
    assert.ok(ids.includes(expected), `missing harness ${expected}`);
  }
  // pi is always available (in-process); the CLI harnesses are PATH-gated.
  const pi = listHarnessAvailability().find((entry) => entry.id === "pi");
  assert.equal(pi?.available, true);
  assert.equal(pi?.detection, "in-process");
});

test("CLI harnesses expose a non-empty model catalogue (never the empty=pi-combobox case)", () => {
  invalidateHarnessAvailabilityCache();
  const byId = new Map(listHarnessAvailability().map((entry) => [entry.id, entry]));
  for (const id of CLI_HARNESS_IDS) {
    const entry = byId.get(id);
    assert.ok(entry, `missing ${id}`);
    assert.ok(entry!.supportedModels.length > 0, `${id} must have a static fallback catalogue`);
    assert.equal(entry!.supportedModels.filter((m) => m.default).length, 1, `${id} needs one default`);
  }
});

test("each CLI harness is probed for its own binary and names it in the install hint", () => {
  // The probe table is keyed by harness id and maps to the binary the CLI
  // actually installs. A harness missing from it would be reported as
  // "in-process" and always available even with no CLI installed — a
  // misleading "Ready" for an agent that cannot run. Run with a PATH that
  // resolves none of the binaries so every CLI harness is deterministically
  // unavailable and the hint is what gets exercised, whatever is installed.
  const originalPath = process.env.PATH;
  const originalPathExt = process.env.PATHEXT;
  // An empty dir that exists: on POSIX the probe also stat()s candidates, so
  // it must be a real directory rather than a non-existent path.
  const emptyDir = mkdtempSync(join(tmpdir(), "hb-avail-empty-path-"));
  process.env.PATH = emptyDir;
  process.env.PATHEXT = ".COM;.EXE;.BAT;.CMD";
  try {
    invalidateHarnessAvailabilityCache();
    const byId = new Map(listHarnessAvailability().map((entry) => [entry.id, entry]));
    for (const id of CLI_HARNESS_IDS) {
      const entry = byId.get(id);
      assert.ok(entry, `missing ${id}`);
      assert.equal(entry!.available, false, `${id} must be PATH-gated`);
      // The hint names the binary the user has to install, which is also what
      // the runtime spawns — the two must not drift apart.
      assert.match(entry!.detection, /install `.+` and ensure it is on PATH/);
    }
    // …while the in-process harness stays available regardless of PATH.
    assert.equal(byId.get("pi")?.available, true);
  } finally {
    if (originalPath === undefined) {
      delete process.env.PATH;
    } else {
      process.env.PATH = originalPath;
    }
    if (originalPathExt === undefined) {
      delete process.env.PATHEXT;
    } else {
      process.env.PATHEXT = originalPathExt;
    }
    rmSync(emptyDir, { recursive: true, force: true });
    invalidateHarnessAvailabilityCache();
  }
});

test("resolveHarnessAvailabilityWithModels falls back to the static catalogue for unavailable harnesses", async () => {
  invalidateHarnessAvailabilityCache();
  const staticById = new Map(listHarnessAvailability().map((entry) => [entry.id, entry]));
  const resolved = await resolveHarnessAvailabilityWithModels();

  // Same harness set + availability as the sync probe.
  assert.deepEqual(
    resolved.map((e) => ({ id: e.id, available: e.available })),
    [...staticById.values()].map((e) => ({ id: e.id, available: e.available })),
  );

  // Any harness that isn't installed keeps its static fallback models —
  // discovery only runs for available harnesses, so this is deterministic
  // regardless of which CLIs happen to be on PATH.
  for (const entry of resolved) {
    if (!entry.available) {
      assert.deepEqual(
        entry.supportedModels,
        staticById.get(entry.id)?.supportedModels,
        `${entry.id} should keep its static catalogue when unavailable`,
      );
    }
  }
});
