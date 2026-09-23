import { randomUUID, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import os from "node:os";
import path from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { AgentRegistry } from "../src/agent-registry.ts";
import type { TaskInput, TaskSpec, WorkspaceMode } from "../src/contracts.ts";
import { PiTaskRunner } from "../src/runner.ts";
import { TaskManager } from "../src/task-manager.ts";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const TaskInputSchema = Type.Object({
  type: Type.Union([
    Type.Literal("file"),
    Type.Literal("directory"),
    Type.Literal("text"),
    Type.Literal("artifact"),
  ]),
  value: Type.String(),
});

const DelegatedTaskSchema = Type.Object({
  agent: Type.String({ description: "Registered subagent name" }),
  objective: Type.String({ description: "Self-contained task objective" }),
  inputs: Type.Optional(Type.Array(TaskInputSchema)),
  constraints: Type.Optional(Type.Array(Type.String())),
  acceptanceCriteria: Type.Optional(Type.Array(Type.String())),
  cwd: Type.Optional(Type.String({ description: "Task working directory; defaults to the main process cwd" })),
  workspaceMode: Type.Optional(Type.Union([
    Type.Literal("read-only"),
    Type.Literal("shared-write"),
    Type.Literal("worktree"),
  ])),
  timeoutSeconds: Type.Optional(Type.Number({ minimum: 1, maximum: 86400 })),
  model: Type.Optional(Type.String()),
  thinking: Type.Optional(Type.String()),
});

export default async function orchestrator(pi: ExtensionAPI) {
  const registry = await AgentRegistry.load(path.join(packageRoot, "agents"));
  const cwd = process.cwd();
  const projectKey = createHash("sha256").update(path.resolve(cwd)).digest("hex").slice(0, 12);
  const stateRoot = process.env.PI_AGENT_ISOLATION_STATE_DIR
    ? path.resolve(process.env.PI_AGENT_ISOLATION_STATE_DIR)
    : path.join(os.homedir(), ".pi", "agent", "isolation", projectKey);
  const maxConcurrency = Math.max(1, Math.min(16, Number(process.env.PI_AGENT_ISOLATION_CONCURRENCY ?? 4)));
  const inheritedEnvKeys = (process.env.PI_AGENT_ISOLATION_ENV_ALLOWLIST ?? "")
    .split(",")
    .map((key) => key.trim())
    .filter(Boolean);
  const commandOverride = process.env.PI_AGENT_ISOLATION_PI_COMMAND?.trim();
  let piCommand: string;
  let piArgsPrefix: string[];
  if (commandOverride) {
    if (/\.(?:c?js|mjs)$/i.test(commandOverride)) {
      piCommand = process.execPath;
      piArgsPrefix = [path.resolve(commandOverride)];
    } else {
      piCommand = commandOverride;
      piArgsPrefix = [];
    }
  } else if (process.argv[1] && existsSync(process.argv[1])) {
    // Reuse the exact Pi CLI entrypoint that is running the parent. On Windows,
    // npm exposes Pi through .cmd/.ps1 shims, which cannot be spawned directly
    // with shell:false and otherwise produce `spawn pi ENOENT`.
    piCommand = process.execPath;
    piArgsPrefix = [path.resolve(process.argv[1])];
  } else {
    piCommand = "pi";
    piArgsPrefix = [];
  }
  const runner = new PiTaskRunner({ packageRoot, stateRoot, inheritedEnvKeys, piCommand, piArgsPrefix });
  const manager = new TaskManager(registry, runner, stateRoot, maxConcurrency);

  pi.registerTool({
    name: "delegate_task",
    label: "Delegate isolated tasks",
    description: [
      "Delegate one or more self-contained tasks to process-isolated Pi subagents.",
      "Subagents receive only the supplied task envelope and their own system prompt/tool allowlist.",
      "Use wait=false for background execution, then call task_status or read_task_result.",
    ].join(" "),
    parameters: Type.Object({
      tasks: Type.Array(DelegatedTaskSchema, { minItems: 1, maxItems: 8 }),
      wait: Type.Optional(Type.Boolean({ description: "Wait for all delegated tasks; defaults to true" })),
    }),
    async execute(_toolCallId, params, signal) {
      const taskIds: string[] = [];
      for (const input of params.tasks) {
        const taskId = randomUUID();
        const workspaceMode = (input.workspaceMode
          ?? (input.agent === "worker" ? "worktree" : "read-only")) as WorkspaceMode;
        const spec: TaskSpec = {
          taskId,
          agent: input.agent,
          objective: input.objective,
          inputs: (input.inputs ?? []) as TaskInput[],
          constraints: input.constraints ?? [],
          acceptanceCriteria: input.acceptanceCriteria ?? [],
          cwd: path.resolve(input.cwd ?? cwd),
          workspaceMode,
          timeoutSeconds: input.timeoutSeconds ?? 600,
          model: input.model,
          thinking: input.thinking,
        };
        manager.submit(spec);
        taskIds.push(taskId);
      }

      const wait = params.wait ?? true;
      if (!wait) {
        return {
          content: [{ type: "text", text: JSON.stringify({ status: "accepted", taskIds }, null, 2) }],
          details: { taskIds, snapshots: manager.list(taskIds), results: [] },
        };
      }

      const cancel = () => taskIds.forEach((taskId) => manager.cancel(taskId));
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        const results = await Promise.all(taskIds.map((taskId) => manager.wait(taskId)));
        const successCount = results.filter((result) => result.status === "completed").length;
        return {
          content: [{
            type: "text",
            text: JSON.stringify({ summary: `${successCount}/${results.length} tasks completed`, results }, null, 2),
          }],
          details: { taskIds, snapshots: manager.list(taskIds), results },
          isError: successCount === 0 && results.length > 0,
        };
      } finally {
        signal?.removeEventListener("abort", cancel);
      }
    },
  });

  pi.registerTool({
    name: "task_status",
    label: "Task status",
    description: "List isolated subagent tasks and their current status.",
    parameters: Type.Object({
      taskIds: Type.Optional(Type.Array(Type.String())),
    }),
    async execute(_toolCallId, params) {
      const snapshots = manager.list(params.taskIds);
      return {
        content: [{ type: "text", text: JSON.stringify(snapshots, null, 2) }],
        details: { snapshots },
      };
    },
  });

  pi.registerTool({
    name: "read_task_result",
    label: "Read task result",
    description: "Read completed structured results for one or more isolated tasks.",
    parameters: Type.Object({ taskIds: Type.Array(Type.String(), { minItems: 1 }) }),
    async execute(_toolCallId, params) {
      const snapshots = manager.list(params.taskIds);
      return {
        content: [{ type: "text", text: JSON.stringify(snapshots, null, 2) }],
        details: { snapshots },
      };
    },
  });

  pi.registerTool({
    name: "cancel_task",
    label: "Cancel task",
    description: "Cancel queued or running isolated subagent tasks.",
    parameters: Type.Object({ taskIds: Type.Array(Type.String(), { minItems: 1 }) }),
    async execute(_toolCallId, params) {
      const cancelled = params.taskIds.filter((taskId) => manager.cancel(taskId));
      return {
        content: [{ type: "text", text: JSON.stringify({ cancelled }, null, 2) }],
        details: { cancelled },
      };
    },
  });

  pi.registerCommand("isolated-agents", {
    description: "List process-isolated subagent profiles",
    handler: async (_args, ctx) => {
      const text = registry.list()
        .map((agent) => `${agent.name}: ${agent.description} [${agent.tools.join(", ")}]`)
        .join("\n");
      ctx.ui.notify(text || "No subagent profiles found.", "info");
    },
  });

  pi.on("session_shutdown", async () => {
    for (const task of manager.list()) {
      if (task.status === "queued" || task.status === "running") manager.cancel(task.taskId);
    }
  });
}
