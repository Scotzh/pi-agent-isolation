import test from "node:test";
import assert from "node:assert/strict";
import { parseTaskResult, validateTaskSpec, type TaskSpec } from "../src/contracts.ts";

const base: TaskSpec = {
  taskId: "task-1",
  agent: "scout",
  objective: "Inspect the repository",
  inputs: [],
  constraints: [],
  acceptanceCriteria: [],
  cwd: process.cwd(),
  workspaceMode: "read-only",
  timeoutSeconds: 60,
};

test("validates a complete task envelope", () => {
  assert.doesNotThrow(() => validateTaskSpec(base));
  assert.throws(() => validateTaskSpec({ ...base, objective: "" }), /objective/);
  assert.throws(() => validateTaskSpec({ ...base, timeoutSeconds: 0 }), /timeoutSeconds/);
});

test("parses a structured child result and pins the parent task id", () => {
  const result = parseTaskResult(JSON.stringify({
    version: "1",
    taskId: "untrusted-child-id",
    status: "completed",
    summary: "Done",
    findings: [],
    artifacts: [],
    validation: { commands: [], passed: true, notes: [] },
    questions: [],
    usage: { turns: 1, inputTokens: 10, outputTokens: 5 },
  }), "trusted-parent-id");

  assert.equal(result.taskId, "trusted-parent-id");
  assert.equal(result.summary, "Done");
});

test("preserves non-JSON output as a diagnostic summary", () => {
  const result = parseTaskResult("plain result", "task-2");
  assert.equal(result.summary, "plain result");
  assert.match(result.diagnostics?.[0] ?? "", /did not match/);
});
