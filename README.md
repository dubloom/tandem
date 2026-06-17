# Tandem

`tandem` starts a tmux workspace with an AI coding agent and real shell terminals.

For a single folder, the agent is visible by default and a hidden shell pane sits below it:

- `Ctrl-S`: switch focus between the agent and the terminal pane
- `Ctrl-T`: show or hide the bottom terminal pane
- `Ctrl-F`: switch to the next terminal
- `Ctrl-O`: paste the latest terminal output into the agent
- `Ctrl-N`: open a new terminal

Tandem runs the selected interactive agent CLI in the top tmux pane. The terminal is a real shell in the bottom pane, hidden until you press `Ctrl-T`. Terminal output is captured only when you explicitly paste it into the agent with `Ctrl-O`.

Mouse support is enabled for the workspace session: drag the divider between the agent and the terminal to resize them, click a pane to focus it, and scroll to view history. Resizing only applies in the unzoomed split, so press `Ctrl-T` to reveal the split first. Hold `Shift` while selecting to use your terminal's native text selection instead of tmux copy mode.

For a saved multi-folder workspace, `tandem` starts the agent plus a bottom terminal area that can switch between workspace folders. When the terminal is visible, a narrow side panel lists the workspace folders and highlights the active one. Codex is launched with the primary folder as `--cd` and every other folder as repeated `--add-dir`; Claude Code runs from the primary folder and receives every other folder as repeated `--add-dir`.

## Requirements

- Node.js 20+
- `tmux`
- Installed and authenticated `codex` CLI when using `--agent codex`
- Installed and authenticated `claude` CLI when using `--agent claude`

## Usage

```bash
npm install
npm run build
npm link
tandem
tandem --agent claude
tandem --set-default claude
tandem --cd /path/to/repo
tandem --workspace platform --model opus
```

Agent selection precedence is:

- `--agent codex|claude`
- saved `defaultAgent` in `~/.tandem/config.json`
- `codex`

`tandem --set-default claude` writes `~/.tandem/config.json` and then launches immediately with Claude Code. The same applies to `codex`. Tandem does not read an environment variable for agent selection.

Running `tandem` with no launch target opens an interactive launcher. Use Up/Down or `j`/`k` to move, Enter to select, or press `1`-`9` to jump directly to a visible option:

- current directory
- saved workspaces
- new workspace

Workspace definitions are stored in `~/.tandem/workspaces.json`. To create a workspace, choose "New workspace", enter a name, then enter one folder path per line. The first folder becomes the primary agent directory. Submit an empty folder prompt when done. Folder paths are normalized to absolute paths, duplicates are removed, and each path must exist.

Inside the agent pane:

- `Ctrl-S`: show and focus the terminal pane
- `Ctrl-T`: show and focus the terminal pane when it is hidden, or hide it when visible
- `Ctrl-F`: switch to the next terminal
- `Ctrl-O`: paste the latest terminal output into the agent input
- all other controls are native to the selected agent

Inside the terminal pane:

- `Ctrl-S`: focus the agent without hiding the terminal pane
- `Ctrl-T`: hide the terminal pane
- `Ctrl-F`: switch to the next terminal
- `Ctrl-O`: paste the latest terminal output into the agent

## Managing terminals

Terminals are dynamic; you can open and close them at any time, in single- or multi-folder workspaces:

- `Ctrl-N`: open a new terminal. In a multi-folder workspace this pops a menu to choose which workspace folder it opens in (press `1`-`9`); in a single-folder workspace it opens immediately in that folder.
- `Ctrl-F`: switch to the next terminal, wrapping around.

Typing `Ctrl-D`, `exit`, or otherwise ending the shell closes that terminal: a sibling takes its place, or it respawns if it was the only one. The terminal is never lost.

Once you have two or more terminals, a narrow side panel lists them as `1. <folder>` or `1. <folder> (<repo>)` and highlights the active one. Its initial width fits the labels, but you can resize it afterward. With the panel focused, press a terminal's number to jump straight to it.

## Multi-Folder Workspaces

In a saved workspace:

- `Ctrl-S`: switch between the agent and the active terminal
- `Ctrl-T`: show or hide the bottom terminal area
- `Ctrl-F`: switch to the next terminal
- `Ctrl-O`: paste output from the active terminal pane into the agent

The first folder in the workspace is the primary working directory. Additional folders are granted to the selected agent with `--add-dir`. Each folder starts with one terminal already open; use `Ctrl-N` to add more and `Ctrl-D` or `exit` inside a shell to close it.
