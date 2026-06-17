import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  buildLaunchOptions,
  findWorkspace,
  loadWorkspaceStore,
  normalizeFolders,
  renderSelector,
  saveWorkspaceStore,
  upsertWorkspace,
  validateWorkspaceFolders,
  workspaceToLaunch,
} from "../src/workspace.js";

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "tandem-workspace-test-"));
}

test("normalizeFolders resolves paths and removes duplicates", () => {
  const base = makeTempDir();
  const folders = normalizeFolders([".", base, "  "], base);
  assert.deepEqual(folders, [base]);
});

test("upsertWorkspace stores absolute folders and preserves createdAt", () => {
  const first = makeTempDir();
  const second = makeTempDir();
  const store = { version: 1 as const, workspaces: [] };

  const created = upsertWorkspace(store, " platform ", [first], new Date("2026-01-01T00:00:00.000Z"));
  const updated = upsertWorkspace(store, "platform", [first, second], new Date("2026-01-02T00:00:00.000Z"));

  assert.equal(created.createdAt, "2026-01-01T00:00:00.000Z");
  assert.equal(updated.createdAt, "2026-01-01T00:00:00.000Z");
  assert.equal(updated.updatedAt, "2026-01-02T00:00:00.000Z");
  assert.deepEqual(updated.folders, [first, second]);
  assert.equal(store.workspaces.length, 1);
});

test("workspace store round trips json", () => {
  const root = makeTempDir();
  const storePath = path.join(root, "workspaces.json");
  const folder = makeTempDir();
  const store = { version: 1 as const, workspaces: [] };
  const workspace = upsertWorkspace(store, "platform", [folder], new Date("2026-01-01T00:00:00.000Z"));

  saveWorkspaceStore(store, storePath);
  const loaded = loadWorkspaceStore(storePath);

  assert.deepEqual(findWorkspace(loaded, "PLATFORM"), workspace);
});

test("validateWorkspaceFolders rejects missing folders", () => {
  assert.throws(() => validateWorkspaceFolders([path.join(makeTempDir(), "missing")]), /does not exist/);
});

test("workspaceToLaunch validates and exposes primary cwd", () => {
  const first = makeTempDir();
  const second = makeTempDir();
  const launch = workspaceToLaunch({
    name: "platform",
    primary: first,
    folders: [first, second],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });

  assert.equal(launch.cwd, first);
  assert.equal(launch.workspaceName, "platform");
  assert.deepEqual(launch.workspaceFolders, [first, second]);
});

test("renderSelector shows modern launch affordances", () => {
  let output = "";
  const stream = {
    columns: 80,
    write(chunk: string) {
      output += chunk;
      return true;
    },
  } as unknown as NodeJS.WriteStream;

  const renderedLines = renderSelector(
    "Launch Tandem",
    [
      { label: "Current directory", hint: "fast start", detail: "/tmp/project", value: "current" },
      { label: "Saved workspace", hint: "2 saved", detail: "Open saved folders.", value: "saved" },
    ],
    1,
    stream,
  );
  const plainOutput = output.replace(/\u001b\[[0-9;]*m/g, "");

  assert.equal(renderedLines, plainOutput.split("\n").length - 1);
  assert.match(plainOutput, /tandem launcher/);
  assert.match(plainOutput, /> 2\. Saved workspace\s+2 saved/);
  assert.match(plainOutput, /Selected: Saved workspace/);
  assert.match(plainOutput, /1-9 jumps/);
});

test("buildLaunchOptions shows launch categories with saved workspace count", () => {
  const first = makeTempDir();
  const second = makeTempDir();
  const store = { version: 1 as const, workspaces: [] };
  upsertWorkspace(store, "Test", [first, second], new Date("2026-01-01T00:00:00.000Z"));

  const options = buildLaunchOptions("/tmp/current", store);

  assert.equal(options.length, 3);
  assert.deepEqual(
    options.map((option) => [option.label, option.hint]),
    [
      ["Current directory", "fast start"],
      ["Saved workspaces", "1 workspace"],
      ["New workspace", "new"],
    ],
  );
  assert.deepEqual(options.map((option) => option.value.kind), ["current", "saved-workspaces", "create"]);
});

test("renderSelector can show all folders for a saved workspace", () => {
  let output = "";
  const stream = {
    columns: 120,
    write(chunk: string) {
      output += chunk;
      return true;
    },
  } as unknown as NodeJS.WriteStream;

  renderSelector(
    "Saved workspaces",
    [
      {
        label: "Test",
        hint: "2 folders",
        detail: "/Users/louis.tricot/louis-test/test1, /Users/louis.tricot/louis-test/test2",
        value: "test",
      },
    ],
    0,
    stream,
  );
  const plainOutput = output.replace(/\u001b\[[0-9;]*m/g, "");

  assert.match(plainOutput, /Test\s+2 folders/);
  assert.match(plainOutput, /test1/);
  assert.match(plainOutput, /test2/);
});
