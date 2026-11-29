import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  discoverCodeBuddyModels,
  parseCodeBuddyConfigModel,
  parseCodeBuddyHelpModels,
} from "./codebuddy.js";

// The `--model` option as `codebuddy --help` prints it on a wide terminal —
// one line, description and the parenthesised catalogue included. Verbatim
// shape from CodeBuddy Code 2.187.0 (ids trimmed to a representative set).
const WIDE_HELP = [
  "Usage: codebuddy|cbc [options] [command] [prompt]",
  "",
  "Options:",
  "  -V, --version                                    output the version number",
  "  --model <model>                                  Model for the current session. Please provide the model ID. Currently supported: (hy4std, hy4flash-free, glm-5.4, kimi-k3.1-pro, custom-local:glm-5.4, custom-local:copilot)",
  "  --text-to-image-model <model>                    Model for text-to-image generation",
  "  --add-dir <directories...>                       Extra directories that tools may access",
  "",
  "Commands:",
  "  mcp                                              Configure and manage MCP servers",
].join("\n");

// The same option hard-wrapped to a narrow output width — what a non-TTY
// spawn gets. The description (and so the catalogue) runs over several lines,
// and the option that follows starts its own description on the next line.
const WRAPPED_HELP = [
  "Options:",
  "  --verbose                                        Override verbose mode setting",
  "  --model <model>                                  Model for the current session. Please",
  "                                                   provide the model ID. Currently supported:",
  "                                                   (glm-5.4, kimi-k3.1-pro,",
  "                                                   custom-local:glm-5.4)",
  "  --text-to-image-model <model>",
  "                                                   Model for text-to-image generation",
].join("\n");

test("parseCodeBuddyHelpModels reads the catalogue from a single-line --model entry", () => {
  assert.deepEqual(parseCodeBuddyHelpModels(WIDE_HELP), [
    "hy4std",
    "hy4flash-free",
    "glm-5.4",
    "kimi-k3.1-pro",
    "custom-local:glm-5.4",
    "custom-local:copilot",
  ]);
});

test("parseCodeBuddyHelpModels joins a hard-wrapped description before reading it", () => {
  // The catalogue must not be cut at the first wrap, nor may the next option
  // be swallowed into it.
  assert.deepEqual(parseCodeBuddyHelpModels(WRAPPED_HELP), [
    "glm-5.4",
    "kimi-k3.1-pro",
    "custom-local:glm-5.4",
  ]);
});

test("parseCodeBuddyHelpModels tolerates CRLF and stray whitespace", () => {
  const crlf = WIDE_HELP.replace(/\n/g, "\r\n").replace(
    "(hy4std, hy4flash-free,",
    "( hy4std ,  hy4flash-free ,",
  );
  assert.deepEqual(parseCodeBuddyHelpModels(crlf).slice(0, 2), ["hy4std", "hy4flash-free"]);
});

test("parseCodeBuddyHelpModels returns [] when there is nothing to read", () => {
  // No --model option at all.
  assert.deepEqual(parseCodeBuddyHelpModels("Usage: codebuddy\n  --verbose\n"), []);
  // A --model option whose description lists nothing (a future CLI change):
  // an empty result makes the caller keep the static catalogue.
  assert.deepEqual(
    parseCodeBuddyHelpModels("  --model <model>   Model for the current session.\n"),
    [],
  );
  // Empty / non-string-ish input.
  assert.deepEqual(parseCodeBuddyHelpModels(""), []);
});

test("parseCodeBuddyHelpModels does not mistake another *-model option for --model", () => {
  // `--text-to-image-model` and `--fallback-model` also end in `-model <…>`;
  // only the bare `--model` option carries the catalogue.
  const help = [
    "  --text-to-image-model <model>   Model for text-to-image generation",
    "  --fallback-model <model>        Model to switch to automatically",
    "  --model <model>                 Currently supported: (glm-5.4)",
  ].join("\n");
  assert.deepEqual(parseCodeBuddyHelpModels(help), ["glm-5.4"]);
});

test("parseCodeBuddyConfigModel reads the single id `config get model` prints", () => {
  assert.equal(parseCodeBuddyConfigModel("glm-5.4\n"), "glm-5.4");
  assert.equal(parseCodeBuddyConfigModel("  glm-5.4  \r\n"), "glm-5.4");
  // A user-configured custom endpoint id is a legal default too.
  assert.equal(parseCodeBuddyConfigModel("custom-local:glm-5.4\n"), "custom-local:glm-5.4");
});

test("parseCodeBuddyConfigModel returns null rather than guessing", () => {
  // Nothing learned → no default flagged. Each of these is a shape the command
  // must never be read as "the default model is X" from.
  assert.equal(parseCodeBuddyConfigModel(""), null); // unset
  assert.equal(parseCodeBuddyConfigModel("\n"), null);
  // An error the CLI prints instead of a value must not become a model id.
  assert.equal(parseCodeBuddyConfigModel("Error: not logged in\n"), null);
  assert.equal(parseCodeBuddyConfigModel("Error:\n"), null);
  assert.equal(parseCodeBuddyConfigModel("(config file not found)\n"), null);
  assert.equal(parseCodeBuddyConfigModel("glm-5.4\nkimi-k3\n"), null); // two lines is ambiguous
  assert.equal(parseCodeBuddyConfigModel("(glm-5.4, kimi-k3)\n"), null); // a list, not an id
  assert.equal(parseCodeBuddyConfigModel('"glm-5.4"\n'), null); // quoted JSON, not the bare id
});

test("discoverCodeBuddyModels resolves [] rather than throwing when the CLI is absent", () => {
  // An operator-pinned path that does not exist: the spawn fails outright, so
  // discovery must settle quickly with [] (→ static catalogue), never reject
  // and never wait out its timeout.
  const previous = process.env.HOLABOSS_CODEBUDDY_PATH;
  process.env.HOLABOSS_CODEBUDDY_PATH = join(tmpdir(), "no-such-dir", "codebuddy-missing");
  const cwd = mkdtempSync(join(tmpdir(), "cb-discover-none-"));
  return discoverCodeBuddyModels(cwd).then(
    (models) => {
      assert.deepEqual(models, []);
    },
    (error) => {
      throw new Error(`discoverCodeBuddyModels must not reject: ${String(error)}`);
    },
  ).finally(() => {
    if (previous === undefined) {
      delete process.env.HOLABOSS_CODEBUDDY_PATH;
    } else {
      process.env.HOLABOSS_CODEBUDDY_PATH = previous;
    }
    rmSync(cwd, { recursive: true, force: true });
  });
});
