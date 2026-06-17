import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { parseArgs } from "../src/args.js";
import {
  loadTandemConfig,
  resolveAgent,
  saveDefaultAgent,
  tandemConfigPath,
  tandemHome,
} from "../src/config.js";

test("parseArgs uses launch mode defaults", () => {
  const options = parseArgs([], "/tmp/workspace");
  assert.equal(options.mode, "launch");
  assert.equal(options.cwd, "/tmp/workspace");
  assert.equal(options.cdProvided, false);
  assert.equal(options.captureLines, 500);
});

test("parseArgs reads paste capture options", () => {
  const options = parseArgs(
    [
      "--paste-capture",
      "--cd",
      "/repo",
      "--model=gpt-5.5",
      "--agent",
      "claude",
      "--capture-lines",
      "200",
      "--terminal-pane=%1",
      "--target-pane=%2",
    ],
    "/tmp",
  );

  assert.equal(options.mode, "paste-capture");
  assert.equal(options.cwd, "/repo");
  assert.equal(options.cdProvided, true);
  assert.equal(options.model, "gpt-5.5");
  assert.equal(options.agent, "claude");
  assert.equal(options.captureLines, 200);
  assert.equal(options.terminalPane, "%1");
  assert.equal(options.targetPane, "%2");
});

test("parseArgs reads agent and set-default", () => {
  const options = parseArgs(["--agent=codex", "--set-default", "claude"], "/tmp");
  assert.equal(options.agent, "codex");
  assert.equal(options.setDefaultAgent, "claude");
});

test("parseArgs rejects unknown agents", () => {
  assert.throws(() => parseArgs(["--agent", "other"], "/tmp"), /Invalid --agent value: other/);
  assert.throws(() => parseArgs(["--set-default=other"], "/tmp"), /Invalid --set-default value: other/);
});

test("parseArgs rejects removed permission flags as unknown", () => {
  assert.throws(() => parseArgs(["--sandbox", "workspace-write"], "/tmp"), /Unknown argument: --sandbox/);
  assert.throws(() => parseArgs(["--permission-mode", "acceptEdits"], "/tmp"), /Unknown argument: --permission-mode/);
});

test("parseArgs reads saved workspace name", () => {
  const options = parseArgs(["--workspace", "platform"], "/tmp");
  assert.equal(options.workspaceName, "platform");
  assert.equal(options.cdProvided, false);
});

test("Tandem config persists and loads the default agent", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tandem-config-test-"));
  const configPath = path.join(root, "config.json");

  saveDefaultAgent("claude", configPath);

  assert.deepEqual(loadTandemConfig(configPath), { defaultAgent: "claude" });
  assert.equal(fs.readFileSync(configPath, "utf8"), '{\n  "defaultAgent": "claude"\n}\n');
});

test("resolveAgent precedence is flag, config, fallback", () => {
  assert.equal(resolveAgent({ agent: "claude" }, { defaultAgent: "codex" }), "claude");
  assert.equal(resolveAgent({}, { defaultAgent: "claude" }), "claude");
  assert.equal(resolveAgent({}, {}), "codex");
});

test("resolveAgent ignores environment variables", () => {
  const env = { TANDEM_AGENT: "claude", TANDEM_HOME: "/tmp/custom" };

  assert.equal(resolveAgent({}, {}), "codex");
  assert.equal(tandemHome(env), "/tmp/custom");
  assert.equal(tandemConfigPath(env), "/tmp/custom/config.json");
});
