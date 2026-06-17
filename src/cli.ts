#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, helpText } from "./args.js";
import { loadTandemConfig, resolveAgent, saveDefaultAgent } from "./config.js";
import { commandExists } from "./process.js";
import {
  createNewTerminal,
  cycleTerminal,
  handleTerminalDied,
  killActiveTerminal,
  launchTmuxWorkspace,
  pasteTerminalCapture,
  renderWorkspaceTabs,
} from "./tmux.js";
import { findWorkspace, loadWorkspaceStore, resolveInteractiveLaunch, workspaceToLaunch } from "./workspace.js";

function requireCommand(command: string, installHint: string): void {
  if (!commandExists(command)) {
    throw new Error(`${command} is required but was not found on PATH.\n${installHint}`);
  }
}

async function main(): Promise<void> {
  const options = parseArgs();

  if (options.mode === "render-tabs") {
    if (!options.tmuxSession) {
      throw new Error("--tmux-session is required in --render-tabs mode.");
    }
    requireCommand("tmux", "Install tmux, then run tandem again. On macOS: brew install tmux.");
    renderWorkspaceTabs(options.tmuxSession);
    return;
  }

  if (
    options.mode === "terminal-new" ||
    options.mode === "terminal-kill" ||
    options.mode === "terminal-next" ||
    options.mode === "terminal-died"
  ) {
    if (!options.tmuxSession) {
      throw new Error(`--tmux-session is required in ${options.mode} mode.`);
    }
    requireCommand("tmux", "Install tmux, then run tandem again. On macOS: brew install tmux.");
    const cliPath = fileURLToPath(import.meta.url);
    if (options.mode === "terminal-new") {
      createNewTerminal(options.tmuxSession, cliPath, options.terminalCwd);
    } else if (options.mode === "terminal-kill") {
      killActiveTerminal(options.tmuxSession, cliPath);
    } else if (options.mode === "terminal-next") {
      cycleTerminal(options.tmuxSession, 1, cliPath);
    } else if (options.mode === "terminal-died") {
      if (!options.deadPane) {
        throw new Error("--dead-pane is required in terminal-died mode.");
      }
      handleTerminalDied(options.tmuxSession, options.deadPane, cliPath);
    }
    return;
  }

  if (options.mode === "paste-capture") {
    if (!options.terminalPane || !options.targetPane) {
      throw new Error("--terminal-pane and --target-pane are required in --paste-capture mode.");
    }
    pasteTerminalCapture(options.terminalPane, options.targetPane, options.captureLines);
    return;
  }

  if (options.setDefaultAgent) {
    saveDefaultAgent(options.setDefaultAgent);
  }
  options.agent = resolveAgent(options, loadTandemConfig());
  const installHint = options.agent === "codex"
    ? "Install and authenticate the Codex CLI before running tandem with --agent codex."
    : "Install and authenticate Claude Code before running tandem with --agent claude.";
  requireCommand(options.agent, installHint);

  if (options.workspaceName) {
    const workspace = findWorkspace(loadWorkspaceStore(), options.workspaceName);
    if (!workspace) {
      throw new Error(`Unknown workspace: ${options.workspaceName}`);
    }
    const launch = workspaceToLaunch(workspace);
    options.cwd = launch.cwd;
    options.workspaceName = launch.workspaceName;
    options.workspaceFolders = launch.workspaceFolders;
  } else if (options.cdProvided) {
    options.cwd = path.resolve(options.cwd);
  } else {
    const launch = await resolveInteractiveLaunch(options.cwd);
    options.cwd = launch.cwd;
    options.workspaceName = launch.workspaceName;
    options.workspaceFolders = launch.workspaceFolders;
  }

  requireCommand("tmux", "Install tmux, then run tandem again. On macOS: brew install tmux.");
  launchTmuxWorkspace(options);
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (message === helpText()) {
    console.log(message);
    process.exitCode = 0;
  } else {
    console.error(message);
    process.exitCode = 1;
  }
});
