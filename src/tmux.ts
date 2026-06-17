import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runCommand } from "./process.js";
import type { CliOptions } from "./args.js";

export interface TmuxLauncherOptions extends CliOptions {
  tandemBin?: string;
}

const TERMINAL_PANE_PERCENT = 15;
const WORKSPACE_TABS_TITLE = "Terminals";

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function tmux(args: string[], options?: { cwd?: string; stdio?: "pipe" | "inherit" }) {
  const result = runCommand("tmux", args, { cwd: options?.cwd, stdio: options?.stdio });
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `tmux ${args.join(" ")} failed.`);
  }
  return result.stdout.trim();
}

function defaultSessionName(): string {
  return `tandem-${process.pid}`;
}

function currentCliPath(): string {
  const currentFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(currentFile), "cli.js");
}

function buildKillSessionCommand(sessionName: string): string {
  return [
    `tmux kill-session -t ${shellQuote(buildTerminalBankSessionName(sessionName))} >/dev/null 2>&1 || true`,
    `tmux kill-session -t ${shellQuote(sessionName)} >/dev/null 2>&1 || true`,
  ].join("; ");
}

export function buildAgentSessionArgs(sessionName: string, cwd: string, agentCommand: string): string[] {
  return ["new-session", "-d", "-s", sessionName, "-n", "workspace", "-c", path.resolve(cwd), agentCommand];
}

export function buildAgentCommand(options: TmuxLauncherOptions, sessionName: string): string {
  const cwd = path.resolve(options.cwd);
  const agent = options.agent ?? "codex";
  const args = agent === "codex" ? ["codex", "--cd", shellQuote(cwd)] : ["claude"];

  for (const folder of options.workspaceFolders ?? []) {
    const resolved = path.resolve(folder);
    if (resolved !== cwd) {
      args.push("--add-dir", shellQuote(resolved));
    }
  }

  if (options.model) {
    args.push("--model", shellQuote(options.model));
  }

  return [
    args.join(" "),
    "tandem_agent_status=$?",
    buildKillSessionCommand(sessionName),
    "exit $tandem_agent_status",
  ].join("; ");
}

function buildPasteCaptureCommand(options: TmuxLauncherOptions, terminalPane: string, targetPane: string): string {
  const cliPath = options.tandemBin ?? currentCliPath();
  return [
    "node",
    shellQuote(cliPath),
    "--paste-capture",
    "--capture-lines",
    String(options.captureLines),
    "--terminal-pane",
    shellQuote(terminalPane),
    "--target-pane",
    shellQuote(targetPane),
  ].join(" ");
}

function buildAgentPaneOptionName(): string {
  return "@tandem-agent-pane";
}

function buildTerminalPaneOptionName(): string {
  return "@tandem-terminal-pane";
}

function buildActiveFolderIndexOptionName(): string {
  return "@tandem-active-folder-index";
}

function buildFolderCountOptionName(): string {
  return "@tandem-folder-count";
}

function buildFolderPathOptionName(index: number): string {
  return `@tandem-folder-${index}`;
}

function buildFolderPaneOptionName(index: number): string {
  return `@tandem-folder-pane-${index}`;
}

function buildTabsPaneOptionName(): string {
  return "@tandem-tabs-pane";
}

function buildTerminalBankSessionName(sessionName: string): string {
  return `${sessionName}-terminals`;
}

function buildFolderLabelOptionName(index: number): string {
  return `@tandem-folder-label-${index}`;
}

function buildSeqOptionName(): string {
  return "@tandem-seq";
}

function findContainingRepoName(folder: string): string | undefined {
  let current = path.resolve(folder);
  while (true) {
    if (fs.existsSync(path.join(current, ".git"))) {
      return path.basename(current) || current;
    }
    const parent = path.dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
}

export function buildFolderLabel(folder: string): string {
  const folderName = path.basename(folder) || folder;
  const repoName = findContainingRepoName(folder);
  return repoName && repoName !== folderName ? `${folderName} (${repoName})` : folderName;
}

// Wrap a string so tmux treats it as a single argument when it re-parses a
// command (e.g. a `display-menu` item action). tmux double quotes are not shell
// quotes: only backslash and double quote need escaping, and tmux performs no
// `$` expansion. The wrapped string itself may contain shell-quoted paths.
function tmuxDoubleQuote(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function setTmuxOption(sessionName: string, optionName: string, value: string): void {
  runCommand("tmux", ["set-option", "-q", "-t", sessionName, optionName, value]);
}

function unsetTmuxOption(sessionName: string, optionName: string): void {
  runCommand("tmux", ["set-option", "-qu", "-t", sessionName, optionName]);
}

function paneExists(pane: string): boolean {
  return runCommand("tmux", ["display-message", "-p", "-t", pane, "#{pane_id}"]).status === 0;
}

// Keep a terminal pane alive after its shell exits so the workspace can swap a
// sibling into its slot (or respawn it) instead of silently losing it. Never
// set on the agent pane; its exit must still tear the session down.
function setRemainOnExit(pane: string): void {
  runCommand("tmux", ["set-option", "-p", "-t", pane, "remain-on-exit", "on"]);
}

export function workspaceTabsWidth(labels: string[]): number {
  return Math.max(WORKSPACE_TABS_TITLE.length, ...labels.map((label) => label.length));
}

function showTmuxOption(sessionName: string, optionName: string): string {
  const result = runCommand("tmux", ["show-option", "-qv", "-t", sessionName, optionName]);
  return result.status === 0 ? result.stdout.trim() : "";
}

export function renderWorkspaceTabs(sessionName: string): void {
  const tabsPane = process.env.TMUX_PANE;
  let activeIndex = "0";
  let folderCount = 0;
  let rows: string[] = [];
  let rowWidth = WORKSPACE_TABS_TITLE.length;

  const readModel = (): void => {
    activeIndex = showTmuxOption(sessionName, buildActiveFolderIndexOptionName()) || "0";
    folderCount = Number(showTmuxOption(sessionName, buildFolderCountOptionName()) || "0");
    rows = Array.from({ length: folderCount }, (_, index) => {
      const label = showTmuxOption(sessionName, buildFolderLabelOptionName(index))
        || showTmuxOption(sessionName, buildFolderPathOptionName(index))
        || `term-${index + 1}`;
      return `${index + 1}. ${label}`;
    });
    rowWidth = workspaceTabsWidth(rows);
  };

  const readActiveIndex = (): void => {
    activeIndex = showTmuxOption(sessionName, buildActiveFolderIndexOptionName()) || "0";
  };

  const render = (clear: boolean, reload = false): void => {
    if (reload) {
      readModel();
    }
    const lines = [WORKSPACE_TABS_TITLE.padEnd(rowWidth, " "), ""];

    for (let index = 0; index < rows.length; index += 1) {
      const padded = rows[index].padEnd(rowWidth, " ");
      lines.push(String(index) === activeIndex ? `[7m${padded}[0m` : padded);
    }

    process.stdout.write(`${clear ? "[2J" : ""}[?25l[H${lines.join("\n")}\n`);
  };

  const switchToIndex = (index: number): void => {
    if (!Number.isInteger(index) || index < 0 || index >= folderCount) {
      return;
    }

    const nextPane = showTmuxOption(sessionName, buildFolderPaneOptionName(index));
    const nextFolder = showTmuxOption(sessionName, buildFolderPathOptionName(index));
    const terminalPane = showTmuxOption(sessionName, buildTerminalPaneOptionName());
    if (!nextPane || !terminalPane) {
      return;
    }

    if (nextPane !== terminalPane) {
      runCommand("tmux", ["swap-pane", "-s", nextPane, "-t", terminalPane]);
      runCommand("tmux", ["set-option", "-q", "-t", sessionName, buildTerminalPaneOptionName(), nextPane]);
    }

    runCommand("tmux", ["set-option", "-q", "-t", sessionName, buildActiveFolderIndexOptionName(), String(index)]);
    activeIndex = String(index);
    render(false);
    runCommand("tmux", ["select-pane", "-t", nextPane]);
    if (nextFolder) {
      runCommand("tmux", ["display-message", `Terminal: ${nextFolder}`]);
    }
  };

  readModel();
  render(true);
  // tmux delivers SIGWINCH when the pane is resized. The terminal switcher also
  // sends it after updating the active index, avoiding a full sidebar respawn.
  process.on("SIGWINCH", () => render(true, true));
  if (process.stdin.isTTY) {
    process.stdin.setRawMode(true);
  }
  const cleanup = (): void => {
    process.stdout.write("\u001b[?25h");
  };
  process.once("exit", cleanup);
  process.once("SIGTERM", () => {
    cleanup();
    process.exit(0);
  });
  process.once("SIGINT", () => {
    cleanup();
    process.exit(0);
  });
  process.stdin.resume();
  process.stdin.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    if (text === "\f") {
      readActiveIndex();
      render(false);
      return;
    }
    const nextIndex = text.trim();
    if (/^\d+$/.test(nextIndex)) {
      // Rows are shown 1-based (the number the user sees and presses).
      switchToIndex(Number(nextIndex) - 1);
    }
  });
}

function setPaneOptions(sessionName: string, agentPane: string, terminalPane: string): void {
  tmux(["set-option", "-q", "-t", sessionName, buildAgentPaneOptionName(), agentPane]);
  tmux(["set-option", "-q", "-t", sessionName, buildTerminalPaneOptionName(), terminalPane]);
}

function buildDynamicPanePrelude(): string[] {
  const agentOption = buildAgentPaneOptionName();
  const terminalOption = buildTerminalPaneOptionName();
  return [
    `session='#{session_name}';`,
    `agent="$(tmux show-option -qv -t "$session" ${agentOption})";`,
    `terminal="$(tmux show-option -qv -t "$session" ${terminalOption})";`,
    `if [ -z "$agent" ] || [ -z "$terminal" ]; then exit 0; fi;`,
    `tmux display-message -p -t "$agent" '##{pane_id}' >/dev/null 2>&1 || exit 0;`,
    `tmux display-message -p -t "$terminal" '##{pane_id}' >/dev/null 2>&1 || exit 0;`,
  ];
}

function buildDynamicSwitchFocusCommand(): string {
  return [
    ...buildDynamicPanePrelude(),
    `if [ '#{window_zoomed_flag}' = 1 ]; then`,
    `tmux resize-pane -Z -t "$agent";`,
    `tmux select-pane -t "$terminal";`,
    `elif [ '#{pane_id}' = "$agent" ]; then`,
    `tmux select-pane -t "$terminal";`,
    "else",
    `tmux select-pane -t "$agent";`,
    "fi",
  ].join(" ");
}

function buildDynamicToggleTerminalCommand(): string {
  return [
    ...buildDynamicPanePrelude(),
    `if [ '#{window_zoomed_flag}' = 1 ]; then`,
    `tmux resize-pane -Z -t "$agent";`,
    `tmux select-pane -t "$terminal";`,
    "else",
    `tmux select-pane -t "$agent";`,
    `tmux resize-pane -Z -t "$agent";`,
    "fi",
  ].join(" ");
}

function buildDynamicFocusAgentAndHideTerminalCommand(): string {
  return [
    ...buildDynamicPanePrelude(),
    `tmux select-pane -t "$agent";`,
    `if [ '#{window_zoomed_flag}' = 0 ]; then tmux resize-pane -Z -t "$agent"; fi;`,
  ].join(" ");
}

function buildDynamicPasteCaptureCommand(options: TmuxLauncherOptions): string {
  const cliPath = options.tandemBin ?? currentCliPath();
  return [
    ...buildDynamicPanePrelude(),
    "node",
    shellQuote(cliPath),
    "--paste-capture",
    "--capture-lines",
    String(options.captureLines),
    "--terminal-pane",
    '"$terminal"',
    "--target-pane",
    '"$agent"',
  ].join(" ");
}

function setWorkspaceFolderOptions(sessionName: string, folders: string[]): void {
  tmux(["set-option", "-q", "-t", sessionName, buildActiveFolderIndexOptionName(), "0"]);
  tmux(["set-option", "-q", "-t", sessionName, buildFolderCountOptionName(), String(folders.length)]);
  for (const [index, folder] of folders.entries()) {
    tmux(["set-option", "-q", "-t", sessionName, buildFolderPathOptionName(index), folder]);
    tmux(["set-option", "-q", "-t", sessionName, buildFolderLabelOptionName(index), buildFolderLabel(folder)]);
  }
  tmux(["set-option", "-q", "-t", sessionName, buildSeqOptionName(), String(folders.length)]);
}

function setWorkspaceFolderPaneOption(sessionName: string, index: number, pane: string): void {
  tmux(["set-option", "-q", "-t", sessionName, buildFolderPaneOptionName(index), pane]);
}

function setTabsPaneOption(sessionName: string, pane: string): void {
  tmux(["set-option", "-q", "-t", sessionName, buildTabsPaneOptionName(), pane]);
}

function createTerminalBank(sessionName: string, folders: string[]): string[] {
  const bankSessionName = buildTerminalBankSessionName(sessionName);
  const panes: string[] = [];

  for (const [index, folder] of folders.entries()) {
    let pane: string;
    if (index === 0) {
      tmux(["new-session", "-d", "-s", bankSessionName, "-n", `term-${index + 1}`, "-c", folder]);
      pane = tmux(["display-message", "-p", "-t", `${bankSessionName}:term-${index + 1}`, "#{pane_id}"]);
    } else {
      pane = tmux(["new-window", "-P", "-F", "#{pane_id}", "-t", bankSessionName, "-n", `term-${index + 1}`, "-c", folder]);
    }
    setRemainOnExit(pane);
    panes.push(pane);
  }

  return panes;
}

export function buildSwitchFocusCommand(agentPane: string, terminalPane: string): string {
  return [
    `if [ '#{window_zoomed_flag}' = 1 ]; then`,
    `tmux resize-pane -Z -t ${shellQuote(agentPane)};`,
    `tmux select-pane -t ${shellQuote(terminalPane)};`,
    `elif [ '#{pane_id}' = ${shellQuote(agentPane)} ]; then`,
    `tmux select-pane -t ${shellQuote(terminalPane)};`,
    "else",
    `tmux select-pane -t ${shellQuote(agentPane)};`,
    "fi",
  ].join(" ");
}

export function buildToggleTerminalCommand(agentPane: string, terminalPane: string): string {
  return [
    `if [ '#{window_zoomed_flag}' = 1 ]; then`,
    `tmux resize-pane -Z -t ${shellQuote(agentPane)};`,
    `tmux select-pane -t ${shellQuote(terminalPane)};`,
    "else",
    `tmux select-pane -t ${shellQuote(agentPane)};`,
    `tmux resize-pane -Z -t ${shellQuote(agentPane)};`,
    "fi",
  ].join(" ");
}

export function buildFocusAgentAndHideTerminalCommand(agentPane: string): string {
  return [
    `tmux select-pane -t ${shellQuote(agentPane)};`,
    `if [ '#{window_zoomed_flag}' = 0 ]; then tmux resize-pane -Z -t ${shellQuote(agentPane)}; fi;`,
  ].join(" ");
}

export function buildKillSessionWhenAgentPaneExitsHook(sessionName: string, agentPane: string): string {
  return [
    "if-shell",
    "-F",
    shellQuote(`#{==:#{hook_pane},${agentPane}}`),
    shellQuote(buildKillSessionCommand(sessionName)),
  ].join(" ");
}

export function capturePane(paneId: string, lineCount: number): string {
  const result = runCommand("tmux", ["capture-pane", "-p", "-J", "-S", `-${lineCount}`, "-t", paneId]);
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || `Failed to capture terminal pane ${paneId}.`);
  }
  return result.stdout.replace(/\s+$/u, "");
}

export function buildTerminalCapturePrompt(terminalOutput: string, terminalPane: string): string {
  const timestamp = new Date().toISOString();
  return [
    "Attached terminal output:",
    "",
    `\`\`\`terminal pane=${terminalPane} captured_at=${timestamp}`,
    terminalOutput || "[terminal capture was empty]",
    "```",
    "",
  ].join("\n");
}

export function pasteTerminalCapture(terminalPane: string, targetPane: string, lineCount: number): void {
  const text = buildTerminalCapturePrompt(capturePane(terminalPane, lineCount), terminalPane);
  const bufferName = `tandem-capture-${process.pid}`;
  const load = runCommand("tmux", ["load-buffer", "-b", bufferName, "-"], { input: text });
  if (load.status !== 0) {
    throw new Error(load.stderr.trim() || "Failed to load terminal capture into tmux buffer.");
  }

  tmux(["paste-buffer", "-b", bufferName, "-t", targetPane]);
  tmux(["delete-buffer", "-b", bufferName]);
}

function attachOrSwitchSession(sessionName: string): void {
  if (process.env.TMUX) {
    tmux(["switch-client", "-t", sessionName], { stdio: "inherit" });
    return;
  }
  tmux(["attach-session", "-t", sessionName], { stdio: "inherit" });
}

interface TerminalEntry {
  pane: string;
  label: string;
  cwd: string;
}

interface TerminalState {
  agentPane: string;
  terminalPane: string;
  tabsPane: string;
  activeIndex: number;
  count: number;
  seq: number;
  terminals: TerminalEntry[];
}

function readTerminalState(sessionName: string): TerminalState {
  const count = Number(showTmuxOption(sessionName, buildFolderCountOptionName()) || "0");
  const activeIndex = Number(showTmuxOption(sessionName, buildActiveFolderIndexOptionName()) || "0");
  const terminals: TerminalEntry[] = [];
  for (let index = 0; index < count; index += 1) {
    terminals.push({
      pane: showTmuxOption(sessionName, buildFolderPaneOptionName(index)),
      label: showTmuxOption(sessionName, buildFolderLabelOptionName(index)),
      cwd: showTmuxOption(sessionName, buildFolderPathOptionName(index)),
    });
  }
  return {
    agentPane: showTmuxOption(sessionName, buildAgentPaneOptionName()),
    terminalPane: showTmuxOption(sessionName, buildTerminalPaneOptionName()),
    tabsPane: showTmuxOption(sessionName, buildTabsPaneOptionName()),
    activeIndex: Number.isInteger(activeIndex) ? activeIndex : 0,
    count,
    seq: Number(showTmuxOption(sessionName, buildSeqOptionName()) || String(count)),
    terminals,
  };
}

// Persist the (possibly resized) terminal list densely as session options and
// clear any indices left over from a larger previous list.
function writeTerminalList(
  sessionName: string,
  terminals: TerminalEntry[],
  activeIndex: number,
  terminalPane: string,
  seq: number,
  previousCount: number,
): void {
  setTmuxOption(sessionName, buildFolderCountOptionName(), String(terminals.length));
  setTmuxOption(sessionName, buildActiveFolderIndexOptionName(), String(activeIndex));
  setTmuxOption(sessionName, buildTerminalPaneOptionName(), terminalPane);
  setTmuxOption(sessionName, buildSeqOptionName(), String(seq));
  terminals.forEach((terminal, index) => {
    setTmuxOption(sessionName, buildFolderPaneOptionName(index), terminal.pane);
    setTmuxOption(sessionName, buildFolderLabelOptionName(index), terminal.label);
    setTmuxOption(sessionName, buildFolderPathOptionName(index), terminal.cwd);
  });
  for (let index = terminals.length; index < previousCount; index += 1) {
    unsetTmuxOption(sessionName, buildFolderPaneOptionName(index));
    unsetTmuxOption(sessionName, buildFolderLabelOptionName(index));
    unsetTmuxOption(sessionName, buildFolderPathOptionName(index));
  }
}

export function buildTerminalRowLabels(terminals: { label: string }[]): string[] {
  return terminals.map((terminal, index) => `${index + 1}. ${terminal.label}`);
}

function tabsPaneWidth(terminals: TerminalEntry[]): number {
  return workspaceTabsWidth(buildTerminalRowLabels(terminals));
}

// Re-render the strip after the terminal list changes. The pane width is only
// chosen when the pane is first created, so user resizing is preserved.
function refreshTabsPane(sessionName: string, cliPath: string): void {
  const state = readTerminalState(sessionName);
  if (!state.tabsPane || !paneExists(state.tabsPane)) {
    return;
  }
  runCommand("tmux", ["respawn-pane", "-k", "-t", state.tabsPane, buildTabsPaneCommandFor(cliPath, sessionName)]);
}

function redrawTabsPane(sessionName: string, cliPath: string): void {
  const tabsPane = showTmuxOption(sessionName, buildTabsPaneOptionName());
  if (!tabsPane || !paneExists(tabsPane)) {
    return;
  }
  const redraw = runCommand("tmux", ["send-keys", "-t", tabsPane, "C-l"]);
  if (redraw.status !== 0) {
    refreshTabsPane(sessionName, cliPath);
  }
}

function ensureTabsPane(sessionName: string, cliPath: string): void {
  const state = readTerminalState(sessionName);
  if (state.tabsPane && paneExists(state.tabsPane)) {
    refreshTabsPane(sessionName, cliPath);
    return;
  }
  const width = tabsPaneWidth(state.terminals);
  const tabsPane = tmux([
    "split-window",
    "-h",
    "-l",
    String(width),
    "-P",
    "-F",
    "#{pane_id}",
    "-t",
    state.terminalPane,
    buildTabsPaneCommandFor(cliPath, sessionName),
  ]);
  setTabsPaneOption(sessionName, tabsPane);
  runCommand("tmux", ["select-pane", "-t", state.terminalPane]);
}

function removeTabsPane(sessionName: string): void {
  const tabsPane = showTmuxOption(sessionName, buildTabsPaneOptionName());
  if (tabsPane && paneExists(tabsPane)) {
    runCommand("tmux", ["kill-pane", "-t", tabsPane]);
  }
  unsetTmuxOption(sessionName, buildTabsPaneOptionName());
  runCommand("tmux", ["set-hook", "-u", "-t", sessionName, "window-resized"]);
}

// Swap the requested terminal into the visible bottom slot. Pane ids stay bound
// to their content across a swap, so only the active index and the "visible
// terminal pane" option change; the per-index pane map is untouched.
function activateTerminal(sessionName: string, targetIndex: number, cliPath: string): void {
  const state = readTerminalState(sessionName);
  if (targetIndex < 0 || targetIndex >= state.count) {
    return;
  }
  const targetPane = state.terminals[targetIndex].pane;
  if (!targetPane || !paneExists(targetPane)) {
    return;
  }
  if (targetPane !== state.terminalPane) {
    runCommand("tmux", ["swap-pane", "-s", targetPane, "-t", state.terminalPane]);
    setTmuxOption(sessionName, buildTerminalPaneOptionName(), targetPane);
  }
  setTmuxOption(sessionName, buildActiveFolderIndexOptionName(), String(targetIndex));
  runCommand("tmux", ["select-pane", "-t", targetPane]);
  redrawTabsPane(sessionName, cliPath);
  const folder = state.terminals[targetIndex].cwd;
  if (folder) {
    runCommand("tmux", ["display-message", `Terminal: ${folder}`]);
  }
}

export function createNewTerminal(sessionName: string, cliPath: string, requestedCwd?: string): void {
  const state = readTerminalState(sessionName);
  const cwd = requestedCwd
    ? path.resolve(requestedCwd)
    : state.terminals[state.activeIndex]?.cwd || state.terminals[0]?.cwd || process.cwd();
  const bankSessionName = buildTerminalBankSessionName(sessionName);
  const seq = state.seq + 1;
  const windowName = `term-${seq}`;
  let pane: string;
  if (runCommand("tmux", ["has-session", "-t", bankSessionName]).status !== 0) {
    tmux(["new-session", "-d", "-s", bankSessionName, "-n", windowName, "-c", cwd]);
    pane = tmux(["display-message", "-p", "-t", `${bankSessionName}:${windowName}`, "#{pane_id}"]);
  } else {
    pane = tmux(["new-window", "-P", "-F", "#{pane_id}", "-t", bankSessionName, "-n", windowName, "-c", cwd]);
  }
  setRemainOnExit(pane);

  const newIndex = state.count;
  const terminals = [...state.terminals, { pane, label: buildFolderLabel(cwd), cwd }];
  writeTerminalList(sessionName, terminals, state.activeIndex, state.terminalPane, seq, state.count);
  if (terminals.length >= 2) {
    ensureTabsPane(sessionName, cliPath);
  }
  activateTerminal(sessionName, newIndex, cliPath);
}

export function killActiveTerminal(sessionName: string, cliPath: string): void {
  const state = readTerminalState(sessionName);
  if (state.count === 0) {
    return;
  }
  if (state.count === 1) {
    // Nothing to fall back to; give the user a clean shell instead of an empty slot.
    const cwd = state.terminals[0].cwd || process.cwd();
    runCommand("tmux", ["respawn-pane", "-k", "-c", cwd, "-t", state.terminalPane]);
    return;
  }
  removeTerminalAt(sessionName, state.activeIndex, cliPath);
}

export function handleTerminalDied(sessionName: string, deadPane: string, cliPath: string): void {
  const state = readTerminalState(sessionName);
  const index = state.terminals.findIndex((terminal) => terminal.pane === deadPane);
  if (index < 0) {
    return;
  }
  if (state.count === 1) {
    // The user exited the only terminal; respawn it so the workspace keeps one.
    const cwd = state.terminals[0].cwd || process.cwd();
    runCommand("tmux", ["respawn-pane", "-k", "-c", cwd, "-t", deadPane]);
    return;
  }
  removeTerminalAt(sessionName, index, cliPath);
}

// Remove terminal `index` from the list. If it is the visible one, a sibling is
// first swapped into the slot so the layout never collapses; the removed pane
// (alive after an explicit kill, or held by remain-on-exit after `exit`) is then
// destroyed. Callers must guarantee count > 1.
function removeTerminalAt(sessionName: string, index: number, cliPath: string): void {
  const state = readTerminalState(sessionName);
  const removedPane = state.terminals[index].pane;
  let terminalPane = state.terminalPane;
  let activeIndex = state.activeIndex;

  if (index === state.activeIndex) {
    const siblingIndex = index > 0 ? index - 1 : index + 1;
    const siblingPane = state.terminals[siblingIndex].pane;
    runCommand("tmux", ["swap-pane", "-s", siblingPane, "-t", removedPane]);
    terminalPane = siblingPane;
  }
  if (removedPane && paneExists(removedPane)) {
    runCommand("tmux", ["kill-pane", "-t", removedPane]);
  }

  const remaining = state.terminals.filter((_, position) => position !== index);
  if (index === state.activeIndex) {
    activeIndex = remaining.findIndex((terminal) => terminal.pane === terminalPane);
  } else if (index < state.activeIndex) {
    activeIndex = state.activeIndex - 1;
  }
  if (activeIndex < 0) {
    activeIndex = 0;
  }

  writeTerminalList(sessionName, remaining, activeIndex, terminalPane, state.seq, state.count);
  if (remaining.length <= 1) {
    removeTabsPane(sessionName);
  } else {
    refreshTabsPane(sessionName, cliPath);
  }
  if (terminalPane && paneExists(terminalPane)) {
    runCommand("tmux", ["select-pane", "-t", terminalPane]);
  }
}

export function cycleTerminal(sessionName: string, delta: number, cliPath: string): void {
  const state = readTerminalState(sessionName);
  if (state.count < 2) {
    return;
  }
  const next = ((state.activeIndex + delta) % state.count + state.count) % state.count;
  activateTerminal(sessionName, next, cliPath);
}

function buildTabsPaneCommandFor(cliPath: string, sessionName: string): string {
  return ["node", shellQuote(cliPath), "--render-tabs", "--tmux-session", shellQuote(sessionName)].join(" ");
}

export function buildNewTerminalCommand(cliPath: string, sessionName: string, cwd: string): string {
  return [
    "node",
    shellQuote(cliPath),
    "--terminal-new",
    "--tmux-session",
    shellQuote(sessionName),
    "--terminal-cwd",
    shellQuote(cwd),
  ].join(" ");
}

export function buildKillTerminalCommand(cliPath: string, sessionName: string): string {
  return ["node", shellQuote(cliPath), "--terminal-kill", "--tmux-session", shellQuote(sessionName)].join(" ");
}

export function buildNextTerminalCommand(cliPath: string, sessionName: string): string {
  return ["node", shellQuote(cliPath), "--terminal-next", "--tmux-session", shellQuote(sessionName)].join(" ");
}

export function buildDynamicNextTerminalCommand(): string {
  const countOption = buildFolderCountOptionName();
  const activeIndexOption = buildActiveFolderIndexOptionName();
  const terminalPaneOption = buildTerminalPaneOptionName();
  const tabsPaneOption = buildTabsPaneOptionName();
  return [
    `session='#{session_name}';`,
    `count="$(tmux show-option -qv -t "$session" ${countOption})";`,
    `case "$count" in ''|*[!0-9]*) exit 0;; esac;`,
    `if [ "$count" -lt 2 ]; then exit 0; fi;`,
    `active="$(tmux show-option -qv -t "$session" ${activeIndexOption})";`,
    `case "$active" in ''|*[!0-9]*) active=0;; esac;`,
    `next=$(( (active + 1) % count ));`,
    `target="$(tmux show-option -qv -t "$session" "@tandem-folder-pane-$next")";`,
    `terminal="$(tmux show-option -qv -t "$session" ${terminalPaneOption})";`,
    `if [ -z "$target" ] || [ -z "$terminal" ]; then exit 0; fi;`,
    `tmux display-message -p -t "$target" '#{pane_id}' >/dev/null 2>&1 || exit 0;`,
    `if [ "$target" != "$terminal" ]; then`,
    `tmux swap-pane -s "$target" -t "$terminal";`,
    `tmux set-option -q -t "$session" ${terminalPaneOption} "$target";`,
    `fi;`,
    `tmux set-option -q -t "$session" ${activeIndexOption} "$next";`,
    `tmux select-pane -t "$target";`,
    `tabs="$(tmux show-option -qv -t "$session" ${tabsPaneOption})";`,
    `if [ -n "$tabs" ]; then tmux send-keys -t "$tabs" C-l >/dev/null 2>&1 || true; fi;`,
  ].join(" ");
}

export function buildTerminalDiedHook(cliPath: string, sessionName: string): string {
  const command = [
    "node",
    shellQuote(cliPath),
    "--terminal-died",
    "--tmux-session",
    shellQuote(sessionName),
    "--dead-pane",
    "#{hook_pane}",
  ].join(" ");
  return `run-shell ${tmuxDoubleQuote(command)}`;
}

// Build the `display-menu` argument list for choosing which folder a new
// terminal opens in. Each item is a static, fully-quoted run-shell action, so
// paths with spaces are safe. Only the first nine folders get a number key.
export function buildNewTerminalMenuArgs(cliPath: string, sessionName: string, folders: string[]): string[] {
  const args = ["display-menu", "-T", "#[align=centre] New terminal "];
  folders.forEach((folder, index) => {
    const key = index < 9 ? String(index + 1) : "";
    const action = `run-shell ${tmuxDoubleQuote(buildNewTerminalCommand(cliPath, sessionName, folder))}`;
    args.push(buildFolderLabel(folder), key, action);
  });
  return args;
}

export function launchTmuxWorkspace(options: TmuxLauncherOptions): void {
  const cwd = path.resolve(options.cwd);
  const sessionName = options.sessionName ?? defaultSessionName();
  const agentCommand = buildAgentCommand(options, sessionName);
  const resolvedFolders = options.workspaceFolders?.map((folder) => path.resolve(folder));
  const folders = resolvedFolders && resolvedFolders.length > 0 ? resolvedFolders : [cwd];
  const cliPath = options.tandemBin ?? currentCliPath();

  tmux(buildAgentSessionArgs(sessionName, cwd, agentCommand));
  const agentPane = tmux(["display-message", "-p", "-t", `${sessionName}:workspace`, "#{pane_id}"]);
  const firstTerminalPane = tmux([
    "split-window",
    "-v",
    "-p",
    String(TERMINAL_PANE_PERCENT),
    "-P",
    "-F",
    "#{pane_id}",
    "-t",
    agentPane,
    "-c",
    folders[0],
  ]);
  setRemainOnExit(firstTerminalPane);
  setPaneOptions(sessionName, agentPane, firstTerminalPane);
  setWorkspaceFolderOptions(sessionName, folders);
  setWorkspaceFolderPaneOption(sessionName, 0, firstTerminalPane);

  // Seed the inactive terminals for additional workspace folders, then reveal
  // the folder strip. A single-folder workspace stays chrome-free until the user
  // creates a second terminal with Ctrl-N.
  const inactiveTerminalPanes = createTerminalBank(sessionName, folders.slice(1));
  for (const [index, pane] of inactiveTerminalPanes.entries()) {
    setWorkspaceFolderPaneOption(sessionName, index + 1, pane);
  }
  if (folders.length >= 2) {
    ensureTabsPane(sessionName, cliPath);
  }
  tmux(["select-pane", "-t", firstTerminalPane]);

  // The agent's exit must still tear down the session; terminal panes are kept
  // alive on exit (remain-on-exit) and handled by the pane-died hook instead.
  tmux(["set-hook", "-t", sessionName, "pane-exited", buildKillSessionWhenAgentPaneExitsHook(sessionName, agentPane)]);
  tmux(["set-hook", "-t", sessionName, "pane-died", buildTerminalDiedHook(cliPath, sessionName)]);
  // Enable mouse support so the agent/terminal divider can be dragged to resize,
  // panes can be clicked to focus, and scrollback works. Scoped to this session so
  // it never changes the user's other tmux sessions.
  tmux(["set-option", "-t", sessionName, "mouse", "on"]);

  const pasteCaptureCommand = buildDynamicPasteCaptureCommand(options);
  const switchFocusCommand = buildDynamicSwitchFocusCommand();
  const toggleTerminalCommand = buildDynamicToggleTerminalCommand();
  const nextTerminalCommand = buildDynamicNextTerminalCommand();
  tmux(["bind-key", "-n", "C-s", "run-shell", switchFocusCommand]);
  tmux(["bind-key", "-n", "C-t", "run-shell", toggleTerminalCommand]);
  tmux(["bind-key", "-n", "C-o", "run-shell", pasteCaptureCommand]);

  // Terminal management. When the workspace knows more than one folder, Ctrl-N
  // pops a menu to choose which folder the new terminal opens in; otherwise it
  // opens straight away in the current folder.
  if (folders.length >= 2) {
    tmux(["bind-key", "-n", "C-n", ...buildNewTerminalMenuArgs(cliPath, sessionName, folders)]);
  } else {
    tmux(["bind-key", "-n", "C-n", "run-shell", buildNewTerminalCommand(cliPath, sessionName, folders[0])]);
  }
  tmux(["bind-key", "-n", "C-f", "run-shell", nextTerminalCommand]);

  tmux(["select-pane", "-t", agentPane]);
  tmux(["resize-pane", "-Z", "-t", agentPane]);
  tmux(["display-message", "Ctrl-N new terminal - Ctrl-F next - Ctrl-D close shell"]);
  attachOrSwitchSession(sessionName);
}
