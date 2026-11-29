import { autoModelFallback, createCliHarnessDefinition } from "./cli-harness-definition.js";

/**
 * CodeBuddy Code harness (`codebuddy` / `cbc` CLI).
 *
 * The CLI speaks the same stream-json protocol as Claude Code — `--print`,
 * `--input-format/--output-format stream-json`, `--include-partial-messages`,
 * `--model`, `--effort`, `--append-system-prompt`, `--mcp-config`,
 * `--strict-mcp-config`, `--resume` and `--add-dir` all mean what they mean for
 * `claude` — so the host runner is the Claude-stream runner bound to the
 * `codebuddy` binary (see harness-host/src/codebuddy.ts). What differs is only
 * the binary/env namespace, how workspace skills are surfaced, and the model
 * catalogue, which lives on the host side.
 */

/** Provider tag for the picker. CodeBuddy serves many vendors' models under
 *  one subscription, so the harness — not a model vendor — is the grouping. */
export const CODEBUDDY_MODEL_PROVIDER = "codebuddy";

export const codeBuddyHarnessDefinition = createCliHarnessDefinition({
  id: "codebuddy",
  displayName: "CodeBuddy",
  // The catalogue is the CLI's own and changes under us: it is per account and
  // region, lists the user's `custom-local:` models, and was wholesale
  // replaced between two runs an hour apart while this was being written.
  // So it is read live — the ids from `codebuddy --help`, the default from
  // `codebuddy config get model` (see harness-host discoverCodeBuddyModels).
  //
  // This static list is what the picker is left with when discovery fails,
  // which in practice means the CLI could not be run at all — so it is
  // deliberately a single "use the CLI's own default" placeholder rather than
  // a snapshot of ids that would be stale the moment they were written down.
  dynamicModelDiscovery: true,
  supportedModels: autoModelFallback(CODEBUDDY_MODEL_PROVIDER),
});
