import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { TaskSpec } from "./contracts.ts";

function run(command: string, args: string[], cwd: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, windowsHide: true, shell: false });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += String(chunk); });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} exited with ${code}: ${stderr.trim()}`));
    });
  });
}

export async function prepareWorkspace(spec: TaskSpec, stateRoot: string): Promise<TaskSpec> {
  if (spec.workspaceMode !== "worktree") return spec;

  const worktreeRoot = path.join(stateRoot, "worktrees");
  const worktreePath = path.join(worktreeRoot, spec.taskId);
  await mkdir(worktreeRoot, { recursive: true });
  await run("git", ["-C", spec.cwd, "worktree", "add", "--detach", worktreePath, "HEAD"], spec.cwd);

  return {
    ...spec,
    cwd: worktreePath,
    constraints: [
      ...spec.constraints,
      `All file operations must remain inside the assigned worktree: ${worktreePath}`,
    ],
  };
}
