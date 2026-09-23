import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { buildIsolatedEnv, isPathInside, pathFromToolInput } from "../src/isolation.ts";

test("allows paths inside the task root and rejects traversal", () => {
  const root = path.resolve("sandbox-root");
  assert.equal(isPathInside(root, "src/file.ts"), true);
  assert.equal(isPathInside(root, "."), true);
  assert.equal(isPathInside(root, path.join("..", "secret.txt")), false);
});

test("normalizes file URLs before enforcing the task root", () => {
  const root = path.resolve("sandbox-root");
  const inside = new URL(`file:///${path.join(root, "src", "file.ts").replaceAll("\\", "/")}`);
  const outside = new URL(`file:///${path.resolve(root, "..", "secret.txt").replaceAll("\\", "/")}`);
  assert.equal(isPathInside(root, inside.href), true);
  assert.equal(isPathInside(root, outside.href), false);
  assert.equal(isPathInside(root, "https://example.com/secret.txt"), false);
});

test("extracts current and legacy Pi path fields", () => {
  assert.equal(pathFromToolInput({ path: "a.ts" }), "a.ts");
  assert.equal(pathFromToolInput({ file_path: "b.ts" }), "b.ts");
  assert.equal(pathFromToolInput({ command: "pwd" }), undefined);
});

test("isolated environment excludes unrelated secrets", () => {
  const env = buildIsolatedEnv({
    PATH: "bin",
    OPENAI_API_KEY: "allowed-provider-key",
    DATABASE_PASSWORD: "must-not-leak",
  }, process.cwd());

  assert.equal(env.PATH, "bin");
  assert.equal(env.OPENAI_API_KEY, "allowed-provider-key");
  assert.equal(env.DATABASE_PASSWORD, undefined);
  assert.equal(env.PI_TASK_ROOT, path.resolve(process.cwd()));
});
