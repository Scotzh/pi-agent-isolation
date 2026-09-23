import test from "node:test";
import assert from "node:assert/strict";
import { parsePiJsonLines } from "../src/jsonl.ts";

test("extracts the final assistant message and measured usage", () => {
  const stream = [
    JSON.stringify({ type: "session", id: "abc" }),
    JSON.stringify({
      type: "message_end",
      message: {
        role: "assistant",
        stopReason: "end",
        content: [{ type: "text", text: "first" }],
        usage: { input: 12, output: 3, cost: { total: 0.01 } },
      },
    }),
    JSON.stringify({
      type: "message_end",
      message: {
        role: "assistant",
        stopReason: "end",
        content: [{ type: "text", text: "final" }],
        usage: { input: 20, output: 7, cost: { total: 0.02 } },
      },
    }),
  ].join("\n");

  const parsed = parsePiJsonLines(stream);
  assert.equal(parsed.finalText, "final");
  assert.equal(parsed.usage.turns, 2);
  assert.equal(parsed.usage.inputTokens, 32);
  assert.equal(parsed.usage.outputTokens, 10);
  assert.equal(parsed.usage.cost, 0.03);
});

test("retains malformed lines for diagnostics", () => {
  const parsed = parsePiJsonLines("not-json\n");
  assert.deepEqual(parsed.malformedLines, ["not-json"]);
});
