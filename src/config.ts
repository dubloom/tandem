import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Agent } from "./args.js";

export interface TandemConfig {
  defaultAgent?: Agent;
}

export function tandemHome(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.TANDEM_HOME || path.join(os.homedir(), ".tandem"));
}

export function tandemConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(tandemHome(env), "config.json");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readDefaultAgent(value: unknown, configPath: string): Agent | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === "codex" || value === "claude") {
    return value;
  }
  throw new Error(`Invalid Tandem config: defaultAgent in ${configPath} must be "codex" or "claude".`);
}

export function loadTandemConfig(configPath = tandemConfigPath()): TandemConfig {
  if (!fs.existsSync(configPath)) {
    return {};
  }

  const parsed: unknown = JSON.parse(fs.readFileSync(configPath, "utf8"));
  if (!isObject(parsed)) {
    throw new Error(`Invalid Tandem config: ${configPath}`);
  }

  return {
    defaultAgent: readDefaultAgent(parsed.defaultAgent, configPath),
  };
}

export function saveTandemConfig(config: TandemConfig, configPath = tandemConfigPath()): void {
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

export function saveDefaultAgent(agent: Agent, configPath = tandemConfigPath()): void {
  saveTandemConfig({ ...loadTandemConfig(configPath), defaultAgent: agent }, configPath);
}

export function resolveAgent(options: { agent?: Agent; setDefaultAgent?: Agent }, config: TandemConfig): Agent {
  return options.agent ?? options.setDefaultAgent ?? config.defaultAgent ?? "codex";
}
