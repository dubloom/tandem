import childProcess from "node:child_process";

export interface CommandResult {
  stdout: string;
  stderr: string;
  status: number | null;
}

export function runCommand(command: string, args: string[], options?: childProcess.SpawnSyncOptions): CommandResult {
  const result = childProcess.spawnSync(command, args, {
    encoding: "utf8",
    ...options,
  });

  return {
    stdout: typeof result.stdout === "string" ? result.stdout : "",
    stderr: typeof result.stderr === "string" ? result.stderr : "",
    status: result.status,
  };
}

export function commandExists(command: string): boolean {
  const result = runCommand("command", ["-v", command], { shell: true });
  return result.status === 0;
}
