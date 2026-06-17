import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildAgentCommand,
  buildAgentSessionArgs,
  buildFolderLabel,
  buildDynamicNextTerminalCommand,
  buildFocusAgentAndHideTerminalCommand,
  buildKillSessionWhenAgentPaneExitsHook,
  buildKillTerminalCommand,
  buildNewTerminalCommand,
  buildNewTerminalMenuArgs,
  buildNextTerminalCommand,
  buildSwitchFocusCommand,
  buildTerminalCapturePrompt,
  buildTerminalDiedHook,
  buildTerminalRowLabels,
  buildToggleTerminalCommand,
  shellQuote,
  workspaceTabsWidth,
} from "../src/tmux.js";

test("shellQuote preserves spaces and single quotes", () => {
  assert.equal(shellQuote("/tmp/a b/it's"), "'/tmp/a b/it'\\''s'");
});

test("buildTerminalCapturePrompt wraps terminal output for the agent", () => {
  const prompt = buildTerminalCapturePrompt("npm test\nok", "%1");
  assert.match(prompt, /^Attached terminal output:/);
  assert.match(prompt, /```terminal pane=%1 captured_at=/);
  assert.match(prompt, /npm test\nok/);
});

test("buildAgentCommand starts Codex in the agent pane", () => {
  const command = buildAgentCommand(
    { mode: "launch", agent: "codex", cwd: "/tmp/repo", captureLines: 500 },
    "tandem-1",
  );
  assert.match(command, /^codex --cd '\/tmp\/repo'; tandem_agent_status=\$\?; /);
  assert.match(command, /kill-session -t 'tandem-1-terminals'/);
  assert.match(command, /kill-session -t 'tandem-1'/);
  assert.match(command, /exit \$tandem_agent_status$/);
});

test("buildAgentSessionArgs starts Codex as the pane command", () => {
  const agentCommand = "codex --cd '/tmp/repo'; exit $?";
  assert.deepEqual(
    buildAgentSessionArgs("tandem-1", "/tmp/repo", agentCommand),
    ["new-session", "-d", "-s", "tandem-1", "-n", "workspace", "-c", "/tmp/repo", agentCommand],
  );
});

test("buildAgentCommand grants Codex extra workspace folders with add-dir", () => {
  const command = buildAgentCommand(
    {
      mode: "launch",
      agent: "codex",
      cwd: "/tmp/repo-a",
      workspaceFolders: ["/tmp/repo-a", "/tmp/repo b", "/tmp/repo-c"],
      model: "gpt-5",
      captureLines: 500,
    },
    "tandem-1",
  );
  assert.match(
    command,
    /^codex --cd '\/tmp\/repo-a' --add-dir '\/tmp\/repo b' --add-dir '\/tmp\/repo-c' --model 'gpt-5';/,
  );
  assert.doesNotMatch(command, /--sandbox/);
});

test("buildAgentCommand starts Claude from the primary cwd and passes add-dir and model", () => {
  const command = buildAgentCommand(
    {
      mode: "launch",
      agent: "claude",
      cwd: "/tmp/repo-a",
      workspaceFolders: ["/tmp/repo-a", "/tmp/repo b", "/tmp/repo-c"],
      model: "opus",
      captureLines: 500,
    },
    "tandem-1",
  );
  assert.match(command, /^claude --add-dir '\/tmp\/repo b' --add-dir '\/tmp\/repo-c' --model 'opus';/);
  assert.doesNotMatch(command, /--cd/);
  assert.doesNotMatch(command, /--sandbox/);
});

test("buildSwitchFocusCommand opens hidden terminal or switches panes without hiding it", () => {
  const command = buildSwitchFocusCommand("%39", "%40");
  assert.match(command, /^if \[ '#\{window_zoomed_flag\}' = 1 \]; then /);
  assert.doesNotMatch(command, /then;/);
  assert.doesNotMatch(command, /else;/);
  assert.match(command, /tmux resize-pane -Z -t '%39';/);
  assert.match(command, /tmux select-pane -t '%40';/);
  assert.match(command, /tmux select-pane -t '%39';/);
});

test("buildToggleTerminalCommand opens or closes the terminal pane", () => {
  const command = buildToggleTerminalCommand("%39", "%40");
  assert.match(command, /^if \[ '#\{window_zoomed_flag\}' = 1 \]; then /);
  assert.match(command, /tmux resize-pane -Z -t '%39';/);
  assert.match(command, /tmux select-pane -t '%40';/);
  assert.match(command, /else tmux select-pane -t '%39';/);
});

test("buildFocusAgentAndHideTerminalCommand focuses the agent and hides terminal", () => {
  const command = buildFocusAgentAndHideTerminalCommand("%39");
  assert.equal(
    command,
    "tmux select-pane -t '%39'; if [ '#{window_zoomed_flag}' = 0 ]; then tmux resize-pane -Z -t '%39'; fi;",
  );
});

test("workspaceTabsWidth fits the longest label and the title", () => {
  assert.equal(workspaceTabsWidth(["api", "apm-integration-service"]), "apm-integration-service".length);
  assert.equal(workspaceTabsWidth(["api"]), "Terminals".length);
});

test("buildTerminalRowLabels prefixes each terminal with its 1-based number", () => {
  assert.deepEqual(buildTerminalRowLabels([{ label: "api" }, { label: "web" }]), ["1. api", "2. web"]);
});

test("buildFolderLabel adds containing repo name for nested folders", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "tandem-"));
  const repo = path.join(root, "platform");
  const nested = path.join(repo, "packages", "api");
  fs.mkdirSync(path.join(repo, ".git"), { recursive: true });
  fs.mkdirSync(nested, { recursive: true });

  assert.equal(buildFolderLabel(nested), "api (platform)");
  assert.equal(buildFolderLabel(repo), "platform");
});

test("buildNewTerminalCommand opens a terminal in the given directory", () => {
  const command = buildNewTerminalCommand("/cli.js", "tandem-1", "/tmp/repo a");
  assert.equal(
    command,
    "node '/cli.js' --terminal-new --tmux-session 'tandem-1' --terminal-cwd '/tmp/repo a'",
  );
});

test("buildKillTerminalCommand and buildNextTerminalCommand target the session", () => {
  assert.equal(buildKillTerminalCommand("/cli.js", "s"), "node '/cli.js' --terminal-kill --tmux-session 's'");
  assert.equal(buildNextTerminalCommand("/cli.js", "s"), "node '/cli.js' --terminal-next --tmux-session 's'");
});

test("buildDynamicNextTerminalCommand switches terminals without spawning node", () => {
  const command = buildDynamicNextTerminalCommand();
  assert.doesNotMatch(command, /node/);
  assert.match(command, /@tandem-folder-count/);
  assert.match(command, /@tandem-active-folder-index/);
  assert.match(command, /target="\$\(tmux show-option -qv -t "\$session" "@tandem-folder-pane-\$next"\)"/);
  assert.match(command, /tmux swap-pane -s "\$target" -t "\$terminal"/);
  assert.match(command, /tmux send-keys -t "\$tabs" C-l/);
});

test("buildTerminalDiedHook wraps a run-shell that forwards the dead pane", () => {
  const hook = buildTerminalDiedHook("/cli.js", "s");
  assert.match(hook, /^run-shell "node '\/cli\.js' --terminal-died --tmux-session 's' --dead-pane #\{hook_pane\}"$/);
});

test("buildNewTerminalMenuArgs builds a numbered display-menu of folders", () => {
  const args = buildNewTerminalMenuArgs("/cli.js", "s", ["/tmp/api", "/tmp/web"]);
  assert.equal(args[0], "display-menu");
  assert.deepEqual(args.slice(3, 5), ["api", "1"]);
  assert.match(args[5], /^run-shell "node '\/cli\.js' --terminal-new --tmux-session 's' --terminal-cwd '\/tmp\/api'"$/);
  assert.deepEqual(args.slice(6, 8), ["web", "2"]);
});

test("buildKillSessionWhenAgentPaneExitsHook only kills when the agent pane exits", () => {
  const command = buildKillSessionWhenAgentPaneExitsHook("tandem-1", "%39");
  assert.match(command, /^if-shell -F '#\{==:#\{hook_pane\},%39\}' /);
  assert.match(command, /kill-session -t/);
  assert.match(command, /tandem-1/);
  assert.match(command, /tandem-1-terminals/);
});
