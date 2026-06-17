import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emitKeypressEvents } from "node:readline";
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import type { Key } from "node:readline";
import type { ReadStream, WriteStream } from "node:tty";
import { tandemHome } from "./config.js";

export interface SavedWorkspace {
  name: string;
  primary: string;
  folders: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WorkspaceStore {
  version: 1;
  workspaces: SavedWorkspace[];
}

export interface WorkspaceLaunch {
  cwd: string;
  workspaceName?: string;
  workspaceFolders?: string[];
}

const STORE_VERSION = 1;

export interface SelectOption<T> {
  label: string;
  hint?: string;
  detail?: string;
  value: T;
}

const ansi = {
  reset: "\u001b[0m",
  bold: "\u001b[1m",
  dim: "\u001b[2m",
  cyan: "\u001b[36m",
  green: "\u001b[32m",
  inverse: "\u001b[7m",
};

export function workspaceStorePath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(tandemHome(env), "workspaces.json");
}

function emptyStore(): WorkspaceStore {
  return { version: STORE_VERSION, workspaces: [] };
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Invalid workspace store: ${field} must be a non-empty string.`);
  }
  return value;
}

function readStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim() !== "")) {
    throw new Error(`Invalid workspace store: ${field} must be an array of non-empty strings.`);
  }
  return value;
}

export function normalizeWorkspaceName(name: string): string {
  const normalized = name.trim();
  if (!normalized) {
    throw new Error("Workspace name cannot be empty.");
  }
  return normalized;
}

export function normalizeFolders(folders: string[], baseDir = process.cwd()): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const folder of folders) {
    const trimmed = folder.trim();
    if (!trimmed) {
      continue;
    }

    const absolute = path.resolve(baseDir, trimmed);
    const key = process.platform === "win32" ? absolute.toLowerCase() : absolute;
    if (!seen.has(key)) {
      seen.add(key);
      normalized.push(absolute);
    }
  }

  return normalized;
}

export function validateWorkspaceFolders(folders: string[]): void {
  if (folders.length === 0) {
    throw new Error("A workspace needs at least one folder.");
  }

  for (const folder of folders) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(folder);
    } catch {
      throw new Error(`Workspace folder does not exist: ${folder}`);
    }
    if (!stat.isDirectory()) {
      throw new Error(`Workspace path is not a directory: ${folder}`);
    }
  }
}

export function loadWorkspaceStore(storePath = workspaceStorePath()): WorkspaceStore {
  if (!fs.existsSync(storePath)) {
    return emptyStore();
  }

  const parsed: unknown = JSON.parse(fs.readFileSync(storePath, "utf8"));
  if (!isObject(parsed) || parsed.version !== STORE_VERSION || !Array.isArray(parsed.workspaces)) {
    throw new Error(`Invalid workspace store: ${storePath}`);
  }

  return {
    version: STORE_VERSION,
    workspaces: parsed.workspaces.map((workspace, index) => {
      if (!isObject(workspace)) {
        throw new Error(`Invalid workspace store: workspaces[${index}] must be an object.`);
      }

      return {
        name: readString(workspace.name, `workspaces[${index}].name`),
        primary: readString(workspace.primary, `workspaces[${index}].primary`),
        folders: readStringArray(workspace.folders, `workspaces[${index}].folders`),
        createdAt: readString(workspace.createdAt, `workspaces[${index}].createdAt`),
        updatedAt: readString(workspace.updatedAt, `workspaces[${index}].updatedAt`),
      };
    }),
  };
}

export function saveWorkspaceStore(store: WorkspaceStore, storePath = workspaceStorePath()): void {
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

export function findWorkspace(store: WorkspaceStore, name: string): SavedWorkspace | undefined {
  const normalized = normalizeWorkspaceName(name).toLowerCase();
  return store.workspaces.find((workspace) => workspace.name.toLowerCase() === normalized);
}

export function upsertWorkspace(store: WorkspaceStore, name: string, folders: string[], now = new Date()): SavedWorkspace {
  const normalizedName = normalizeWorkspaceName(name);
  const normalizedFolders = normalizeFolders(folders);
  validateWorkspaceFolders(normalizedFolders);

  const existing = findWorkspace(store, normalizedName);
  const timestamp = now.toISOString();
  const workspace: SavedWorkspace = {
    name: normalizedName,
    primary: normalizedFolders[0],
    folders: normalizedFolders,
    createdAt: existing?.createdAt ?? timestamp,
    updatedAt: timestamp,
  };

  if (existing) {
    const index = store.workspaces.indexOf(existing);
    store.workspaces[index] = workspace;
  } else {
    store.workspaces.push(workspace);
  }

  store.workspaces.sort((left, right) => left.name.localeCompare(right.name));
  return workspace;
}

export function workspaceToLaunch(workspace: SavedWorkspace): WorkspaceLaunch {
  const folders = normalizeFolders(workspace.folders);
  validateWorkspaceFolders(folders);
  const primary = path.resolve(workspace.primary);
  if (!folders.includes(primary)) {
    throw new Error(`Workspace primary folder is not listed in folders: ${workspace.name}`);
  }
  return {
    cwd: primary,
    workspaceName: workspace.name,
    workspaceFolders: folders,
  };
}

function stripAnsi(value: string): string {
  return value.replace(/\u001b\[[0-9;]*m/g, "");
}

function style(value: string, ...codes: string[]): string {
  return `${codes.join("")}${value}${ansi.reset}`;
}

function visibleLength(value: string): number {
  return stripAnsi(value).length;
}

function padVisible(value: string, width: number): string {
  const padding = Math.max(0, width - visibleLength(value));
  return `${value}${" ".repeat(padding)}`;
}

function truncateMiddle(value: string, width: number): string {
  if (width <= 0 || value.length <= width) {
    return value;
  }
  if (width <= 3) {
    return value.slice(0, width);
  }

  const keepLeft = Math.ceil((width - 3) / 2);
  const keepRight = Math.floor((width - 3) / 2);
  return `${value.slice(0, keepLeft)}...${value.slice(value.length - keepRight)}`;
}

function formatPath(value: string): string {
  const home = os.homedir();
  return value === home || value.startsWith(`${home}${path.sep}`)
    ? `~${value.slice(home.length)}`
    : value;
}

function clearRenderedLines(lineCount: number, out: NodeJS.WriteStream): void {
  for (let index = 0; index < lineCount; index += 1) {
    out.write("\u001b[1A");
    out.write("\u001b[2K\r");
  }
}

function optionNumber(index: number): string {
  return index < 9 ? String(index + 1) : " ";
}

export function renderSelector<T>(
  title: string,
  options: SelectOption<T>[],
  selectedIndex: number,
  out: NodeJS.WriteStream,
): number {
  const terminalWidth = Math.max(52, Math.min(out.columns || 80, 96));
  const contentWidth = terminalWidth - 4;
  const rule = "-".repeat(contentWidth);
  const selected = options[selectedIndex];
  const lines = [
    "",
    `  ${style("tandem", ansi.bold, ansi.cyan)} ${style("launcher", ansi.dim)}`,
    `  ${style(title, ansi.bold)}`,
    `  ${style(rule, ansi.dim)}`,
  ];

  for (let index = 0; index < options.length; index += 1) {
    const option = options[index];
    const isSelected = index === selectedIndex;
    const cursor = isSelected ? ">" : " ";
    const number = `${optionNumber(index)}.`;
    const rightHint = option.hint ? style(option.hint, ansi.dim) : "";
    const labelWidth = Math.max(16, contentWidth - 8 - visibleLength(rightHint));
    const label = truncateMiddle(option.label, labelWidth);
    const row = ` ${cursor} ${number} ${padVisible(label, labelWidth)}${rightHint}`;
    lines.push(isSelected ? style(row, ansi.inverse) : row);

    if (option.detail) {
      const detail = truncateMiddle(option.detail, contentWidth - 6);
      lines.push(`     ${style(detail, isSelected ? ansi.green : ansi.dim)}`);
    }
  }

  lines.push(
    `  ${style(rule, ansi.dim)}`,
    `  ${style(`Selected: ${selected.label}`, ansi.dim)}`,
    `  ${style("Up/Down or j/k move  Enter selects  1-9 jumps  Ctrl-C cancels", ansi.dim)}`,
  );

  out.write(`${lines.join("\n")}\n`);
  return lines.length;
}

function renderSavedWorkspaceHint(workspace: SavedWorkspace): string {
  return `${workspace.folders.length} ${workspace.folders.length === 1 ? "folder" : "folders"}`;
}

function renderSavedWorkspaceDetail(workspace: SavedWorkspace): string {
  return workspace.folders.map((folder) => formatPath(path.resolve(folder))).join(", ");
}

function renderCreateWorkspaceIntro(): void {
  const lines = [
    "",
    style("Create workspace", ansi.bold),
    style("- Add one folder path per line.", ansi.dim),
    style("- The first folder becomes the primary agent directory.", ansi.dim),
    style("- Submit an empty folder prompt to save.", ansi.dim),
    "",
  ];
  console.log(lines.join("\n"));
}

type LaunchOptionValue =
  | { kind: "current" }
  | { kind: "saved-workspaces" }
  | { kind: "create" };

export function buildLaunchOptions(fallbackCwd: string, store: WorkspaceStore): SelectOption<LaunchOptionValue>[] {
  const savedWorkspaceCount = store.workspaces.length;
  return [
    {
      label: "Current directory",
      hint: "fast start",
      detail: formatPath(path.resolve(fallbackCwd)),
      value: { kind: "current" },
    },
    {
      label: "Saved workspaces",
      hint: `${savedWorkspaceCount} ${savedWorkspaceCount === 1 ? "workspace" : "workspaces"}`,
      detail: "Choose a reusable multi-folder agent workspace.",
      value: { kind: "saved-workspaces" },
    },
    {
      label: "New workspace",
      hint: "new",
      detail: "Save a reusable set of folders for future launches.",
      value: { kind: "create" },
    },
  ];
}

async function chooseExistingWorkspace(store: WorkspaceStore): Promise<SavedWorkspace> {
  if (store.workspaces.length === 0) {
    throw new Error("No saved workspaces found. Create a workspace first.");
  }

  return await selectOption(
    "Saved workspaces",
    store.workspaces.map((workspace) => ({
      label: workspace.name,
      hint: renderSavedWorkspaceHint(workspace),
      detail: renderSavedWorkspaceDetail(workspace),
      value: workspace,
    })),
  );
}

export async function selectOption<T>(
  title: string,
  options: SelectOption<T>[],
  streams: { input?: ReadStream; output?: WriteStream } = {},
): Promise<T> {
  if (options.length === 0) {
    throw new Error("No options available.");
  }

  const inStream = streams.input ?? input;
  const outStream = streams.output ?? output;
  if (!inStream.isTTY || !outStream.isTTY) {
    throw new Error("Interactive selection requires a TTY.");
  }

  let selectedIndex = 0;
  let renderedLines = 0;
  let rawModeWasEnabled = false;

  return await new Promise<T>((resolve, reject) => {
    const cleanup = (): void => {
      inStream.off("keypress", onKeypress);
      if (rawModeWasEnabled) {
        inStream.setRawMode(false);
      }
      inStream.pause();
    };

    const finish = (value: T): void => {
      cleanup();
      clearRenderedLines(renderedLines, outStream);
      const option = options[selectedIndex];
      outStream.write(`${style("Selected", ansi.green)} ${option.label}\n`);
      resolve(value);
    };

    const fail = (error: Error): void => {
      cleanup();
      clearRenderedLines(renderedLines, outStream);
      reject(error);
    };

    const rerender = (): void => {
      clearRenderedLines(renderedLines, outStream);
      renderedLines = renderSelector(title, options, selectedIndex, outStream);
    };

    const onKeypress = (_sequence: string, key: Key): void => {
      if (key.ctrl && key.name === "c") {
        fail(new Error("Cancelled."));
        return;
      }
      if (key.name === "up" || key.name === "k") {
        selectedIndex = (selectedIndex - 1 + options.length) % options.length;
        rerender();
        return;
      }
      if (key.name === "down" || key.name === "j") {
        selectedIndex = (selectedIndex + 1) % options.length;
        rerender();
        return;
      }
      if (/^[1-9]$/.test(_sequence)) {
        const requestedIndex = Number(_sequence) - 1;
        if (requestedIndex < options.length) {
          selectedIndex = requestedIndex;
          finish(options[selectedIndex].value);
        }
        return;
      }
      if (key.name === "return" || key.name === "space") {
        finish(options[selectedIndex].value);
      }
    };

    emitKeypressEvents(inStream);
    if (typeof inStream.setRawMode === "function") {
      inStream.setRawMode(true);
      rawModeWasEnabled = true;
    }
    inStream.resume();
    inStream.on("keypress", onKeypress);
    renderedLines = renderSelector(title, options, selectedIndex, outStream);
  });
}

async function ask(question: string, rl: readline.Interface): Promise<string> {
  return (await rl.question(question)).trim();
}

async function createWorkspace(store: WorkspaceStore, storePath: string, rl: readline.Interface): Promise<SavedWorkspace> {
  renderCreateWorkspaceIntro();
  const name = normalizeWorkspaceName(await ask("Workspace name: ", rl));
  const folders: string[] = [];

  for (;;) {
    const prompt = folders.length === 0 ? "Primary folder: " : `Folder ${folders.length + 1}: `;
    const answer = await ask(prompt, rl);
    if (!answer) {
      break;
    }
    folders.push(answer);
  }

  const workspace = upsertWorkspace(store, name, folders);
  saveWorkspaceStore(store, storePath);
  return workspace;
}

export async function resolveInteractiveLaunch(fallbackCwd: string, storePath = workspaceStorePath()): Promise<WorkspaceLaunch> {
  if (!input.isTTY || !output.isTTY) {
    throw new Error("Interactive workspace selection requires a TTY. Use --cd <path> or --workspace <name>.");
  }

  const store = loadWorkspaceStore(storePath);
  const launchTarget = await selectOption("Launch Tandem", buildLaunchOptions(fallbackCwd, store));

  if (launchTarget.kind === "current") {
    return { cwd: path.resolve(fallbackCwd) };
  }
  if (launchTarget.kind === "saved-workspaces") {
    return workspaceToLaunch(await chooseExistingWorkspace(store));
  }

  const rl = readline.createInterface({ input, output });
  try {
    return workspaceToLaunch(await createWorkspace(store, storePath, rl));
  } finally {
    rl.close();
  }
}
