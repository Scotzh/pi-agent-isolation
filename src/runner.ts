import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { AgentProfile } from "./agent-registry.ts";
import { blankResult, parseTaskResult, type TaskResult, type TaskSpec } from "./contracts.ts";
import { buildIsolatedEnv } from "./isolation.ts";
import { parsePiJsonLines } from "./jsonl.ts";

const STDOUT_LIMIT = 16 * 1024 * 1024;
const STDERR_LIMIT = 2 * 1024 * 1024;

export interface RunnerOptions {
  packageRoot: string;
  stateRoot: string;
  piCommand?: string;
  piArgsPrefix?: string[];
  inheritedEnvKeys?: string[];
}

export interface RunUpdate {
  taskId: string;
  type: "event" | "stderr";
  value: unknown;
}

function createPrompt(spec: TaskSpec): string {
  return [
    "Execute the following isolated task. You have no access to the parent agent conversation.",
    "Make decisions independently within the supplied constraints and tool set.",
    "When finished, output only one JSON object matching task-result-v1.",
    "Do not wrap the final JSON in Markdown fences.",
    JSON.stringify({
      version: "1",
      taskId: spec.taskId,
      objective: spec.objective,
      inputs: spec.inputs,
      constraints: spec.constraints,
      acceptanceCriteria: spec.acceptanceCriteria,
      workspace: { cwd: spec.cwd, mode: spec.workspaceMode },
      requiredOutput: {
        version: "1",
        taskId: spec.taskId,
        status: "completed | blocked | failed",
        summary: "string",
        findings: [{ claim: "string", evidence: ["string"], confidence: "high | medium | low" }],
        artifacts: [{ path: "string", type: "file | diff | commit | report" }],
        validation: { commands: ["string"], passed: true, notes: ["string"] },
        questions: ["string"],
        usage: { turns: 0, inputTokens: 0, outputTokens: 0 },
      },
    }),
  ].join("\n\n");
}

export class PiTaskRunner {
  readonly #options: RunnerOptions;
  readonly #children = new Map<string, ChildProcessWithoutNullStreams>();

  constructor(options: RunnerOptions) {
    this.#options = options;
  }

  cancel(taskId: string): boolean {
    const child = this.#children.get(taskId);
    if (!child) return false;
    return child.kill();
  }

  async run(spec: TaskSpec, profile: AgentProfile, signal?: AbortSignal, onUpdate?: (update: RunUpdate) => void): Promise<TaskResult> {
    const sessionDir = path.join(this.#options.stateRoot, "sessions", spec.taskId);
    await mkdir(sessionDir, { recursive: true });

    const args = [
      "-p",
      "--mode", "json",
      "--no-context-files",
      "--no-extensions",
      "--extension", path.join(this.#options.packageRoot, "extensions", "child-guard.ts"),
      "--no-skills",
      "--no-prompt-templates",
      "--no-themes",
      "--no-approve",
      "--session-dir", sessionDir,
      "--system-prompt", profile.systemPrompt,
      "--tools", profile.tools.join(","),
    ];
    const model = spec.model ?? profile.model;
    const thinking = spec.thinking ?? profile.thinking;
    if (model) args.push("--model", model);
    if (thinking) args.push("--thinking", thinking);

    const env = buildIsolatedEnv(process.env, spec.cwd, this.#options.inheritedEnvKeys);
    const command = this.#options.piCommand ?? "pi";
    const launchArgs = [...(this.#options.piArgsPrefix ?? []), ...args];

    return await new Promise<TaskResult>((resolve, reject) => {
      const child = spawn(command, launchArgs, {
        cwd: spec.cwd,
        env,
        windowsHide: true,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
      this.#children.set(spec.taskId, child);

      let stdout = "";
      let stderr = "";
      let lineBuffer = "";
      let settled = false;

      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        this.#children.delete(spec.taskId);
        signal?.removeEventListener("abort", abort);
        fn();
      };
      const abort = () => child.kill();
      signal?.addEventListener("abort", abort, { once: true });

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        if (stdout.length > STDOUT_LIMIT) {
          child.kill();
          finish(() => reject(new Error(`Subagent stdout exceeded ${STDOUT_LIMIT} bytes`)));
          return;
        }
        lineBuffer += chunk.toString("utf8");
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          try { onUpdate?.({ taskId: spec.taskId, type: "event", value: JSON.parse(line) }); }
          catch { onUpdate?.({ taskId: spec.taskId, type: "event", value: line }); }
        }
      });

      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
        if (stderr.length > STDERR_LIMIT) stderr = stderr.slice(-STDERR_LIMIT);
        onUpdate?.({ taskId: spec.taskId, type: "stderr", value: chunk.toString("utf8") });
      });

      child.once("error", (error) => finish(() => reject(error)));
      child.once("close", (code, closeSignal) => finish(() => {
        if (signal?.aborted || closeSignal) {
          resolve({ ...blankResult(spec.taskId, "cancelled", "Subagent was cancelled."), diagnostics: [stderr.trim()].filter(Boolean) });
          return;
        }
        const parsed = parsePiJsonLines(stdout);
        if (code !== 0 || parsed.stopReason === "error") {
          resolve({
            ...blankResult(spec.taskId, "failed", parsed.finalText || `Subagent exited with code ${code}.`),
            diagnostics: [stderr.trim(), ...parsed.malformedLines].filter(Boolean),
          });
          return;
        }
        const result = parseTaskResult(parsed.finalText, spec.taskId);
        result.usage = {
          turns: parsed.usage.turns,
          inputTokens: parsed.usage.inputTokens,
          outputTokens: parsed.usage.outputTokens,
          cost: parsed.usage.cost || undefined,
        };
        if (stderr.trim()) result.diagnostics = [...(result.diagnostics ?? []), stderr.trim()];
        resolve(result);
      }));

      child.stdin.end(createPrompt(spec), "utf8");
    });
  }
}
