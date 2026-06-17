export type Agent = "codex" | "claude";

export interface CliOptions {
  mode:
    | "launch"
    | "paste-capture"
    | "render-tabs"
    | "terminal-new"
    | "terminal-kill"
    | "terminal-next"
    | "terminal-died";
  cwd: string;
  cdProvided?: boolean;
  workspaceName?: string;
  workspaceFolders?: string[];
  agent?: Agent;
  setDefaultAgent?: Agent;
  model?: string;
  captureLines: number;
  sessionName?: string;
  tmuxSession?: string;
  terminalPane?: string;
  targetPane?: string;
  terminalCwd?: string;
  deadPane?: string;
}

const DEFAULT_CAPTURE_LINES = 500;

function readValue(argv: string[], index: number, name: string): [string, number] {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`Missing value for ${name}.`);
  }
  return [value, index + 1];
}

export function readAgent(value: string, flagName: string): Agent {
  if (value === "codex" || value === "claude") {
    return value;
  }
  throw new Error(`Invalid ${flagName} value: ${value}`);
}

function readCaptureLines(value: string): number {
  const lines = Number(value);
  if (!Number.isInteger(lines) || lines < 1 || lines > 10000) {
    throw new Error(`Invalid --capture-lines value: ${value}`);
  }
  return lines;
}

export function parseArgs(argv: string[] = process.argv.slice(2), fallbackCwd = process.cwd()): CliOptions {
  const options: CliOptions = {
    mode: "launch",
    cwd: fallbackCwd,
    cdProvided: false,
    captureLines: DEFAULT_CAPTURE_LINES,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--paste-capture") {
      options.mode = "paste-capture";
      continue;
    }

    if (arg === "--render-tabs") {
      options.mode = "render-tabs";
      continue;
    }

    if (arg === "--terminal-new") {
      options.mode = "terminal-new";
      continue;
    }

    if (arg === "--terminal-kill") {
      options.mode = "terminal-kill";
      continue;
    }

    if (arg === "--terminal-next") {
      options.mode = "terminal-next";
      continue;
    }

    if (arg === "--terminal-died") {
      options.mode = "terminal-died";
      continue;
    }

    if (arg === "--terminal-cwd") {
      const [value, nextIndex] = readValue(argv, index, "--terminal-cwd");
      options.terminalCwd = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--terminal-cwd=")) {
      options.terminalCwd = arg.slice("--terminal-cwd=".length);
      continue;
    }

    if (arg === "--dead-pane") {
      const [value, nextIndex] = readValue(argv, index, "--dead-pane");
      options.deadPane = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--dead-pane=")) {
      options.deadPane = arg.slice("--dead-pane=".length);
      continue;
    }

    if (arg === "--cd") {
      const [value, nextIndex] = readValue(argv, index, "--cd");
      options.cwd = value;
      options.cdProvided = true;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--cd=")) {
      options.cwd = arg.slice("--cd=".length);
      options.cdProvided = true;
      continue;
    }

    if (arg === "--workspace") {
      const [value, nextIndex] = readValue(argv, index, "--workspace");
      options.workspaceName = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--workspace=")) {
      options.workspaceName = arg.slice("--workspace=".length);
      continue;
    }

    if (arg === "--model") {
      const [value, nextIndex] = readValue(argv, index, "--model");
      options.model = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--model=")) {
      options.model = arg.slice("--model=".length);
      continue;
    }

    if (arg === "--agent") {
      const [value, nextIndex] = readValue(argv, index, "--agent");
      options.agent = readAgent(value, "--agent");
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--agent=")) {
      options.agent = readAgent(arg.slice("--agent=".length), "--agent");
      continue;
    }

    if (arg === "--set-default") {
      const [value, nextIndex] = readValue(argv, index, "--set-default");
      options.setDefaultAgent = readAgent(value, "--set-default");
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--set-default=")) {
      options.setDefaultAgent = readAgent(arg.slice("--set-default=".length), "--set-default");
      continue;
    }

    if (arg === "--capture-lines") {
      const [value, nextIndex] = readValue(argv, index, "--capture-lines");
      options.captureLines = readCaptureLines(value);
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--capture-lines=")) {
      options.captureLines = readCaptureLines(arg.slice("--capture-lines=".length));
      continue;
    }

    if (arg === "--session-name") {
      const [value, nextIndex] = readValue(argv, index, "--session-name");
      options.sessionName = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--session-name=")) {
      options.sessionName = arg.slice("--session-name=".length);
      continue;
    }

    if (arg === "--tmux-session") {
      const [value, nextIndex] = readValue(argv, index, "--tmux-session");
      options.tmuxSession = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--tmux-session=")) {
      options.tmuxSession = arg.slice("--tmux-session=".length);
      continue;
    }

    if (arg === "--terminal-pane") {
      const [value, nextIndex] = readValue(argv, index, "--terminal-pane");
      options.terminalPane = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--terminal-pane=")) {
      options.terminalPane = arg.slice("--terminal-pane=".length);
      continue;
    }

    if (arg === "--target-pane") {
      const [value, nextIndex] = readValue(argv, index, "--target-pane");
      options.targetPane = value;
      index = nextIndex;
      continue;
    }

    if (arg.startsWith("--target-pane=")) {
      options.targetPane = arg.slice("--target-pane=".length);
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      throw new Error(helpText());
    }

    throw new Error(`Unknown argument: ${arg}`);
  }

  return options;
}

export function helpText(): string {
  return [
    "Usage: tandem [options]",
    "",
    "Options:",
    "  --agent <agent>                codex | claude. Overrides the saved default.",
    "  --set-default <agent>          Save codex | claude as the default, then launch.",
    "  --cd <path>                    Workspace directory. Defaults to cwd.",
    "  --workspace <name>             Launch a saved multi-folder workspace.",
    "  --model <model>                Optional agent model override.",
    "  --capture-lines <n>            Terminal tail size. Defaults to 500.",
    "  --session-name <name>          Optional tmux session name.",
    "  -h, --help                     Show help.",
  ].join("\n");
}
