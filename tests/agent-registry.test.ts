import test from "node:test";
import assert from "node:assert/strict";
import { parseAgentDefinition } from "../src/agent-registry.ts";

test("parses a constrained agent definition", () => {
  const profile = parseAgentDefinition(`---
name: scout
description: Read-only scout
tools: [read, grep, find, ls]
thinking: low
---
Inspect only the delegated task.
`, "scout.md");

  assert.equal(profile.name, "scout");
  assert.deepEqual(profile.tools, ["read", "grep", "find", "ls"]);
  assert.equal(profile.thinking, "low");
  assert.match(profile.systemPrompt, /delegated task/);
});
