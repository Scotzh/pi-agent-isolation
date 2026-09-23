import path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isPathInside, pathFromToolInput } from "../src/isolation.ts";

const PATH_TOOLS = new Set(["read", "write", "edit", "grep", "find", "ls"]);

export default function childGuard(pi: ExtensionAPI) {
  const taskRoot = path.resolve(process.env.PI_TASK_ROOT ?? process.cwd());

  pi.on("tool_call", async (event) => {
    if (!PATH_TOOLS.has(event.toolName)) return undefined;
    const candidate = pathFromToolInput(event.input as Record<string, unknown>);
    if (!candidate || isPathInside(taskRoot, candidate)) return undefined;
    return {
      block: true,
      reason: `Path is outside the assigned task root (${taskRoot}): ${candidate}`,
    };
  });
}
