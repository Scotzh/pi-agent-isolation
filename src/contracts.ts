export type AgentName = "scout" | "planner" | "worker" | "reviewer" | string;

export type WorkspaceMode = "read-only" | "shared-write" | "worktree";

export interface TaskInput {
  type: "file" | "directory" | "text" | "artifact";
  value: string;
}

export interface TaskSpec {
  taskId: string;
  agent: AgentName;
  objective: string;
  inputs: TaskInput[];
  constraints: string[];
  acceptanceCriteria: string[];
  cwd: string;
  workspaceMode: WorkspaceMode;
  timeoutSeconds: number;
  model?: string;
  thinking?: string;
}

export type TaskStatus = "queued" | "running" | "completed" | "blocked" | "failed" | "cancelled";

export interface TaskFinding {
  claim: string;
  evidence: string[];
  confidence: "high" | "medium" | "low";
}

export interface TaskArtifact {
  path: string;
  type: "file" | "diff" | "commit" | "report";
}

export interface TaskResult {
  version: "1";
  taskId: string;
  status: Exclude<TaskStatus, "queued" | "running">;
  summary: string;
  findings: TaskFinding[];
  artifacts: TaskArtifact[];
  validation: {
    commands: string[];
    passed: boolean;
    notes: string[];
  };
  questions: string[];
  usage: {
    turns: number;
    inputTokens: number;
    outputTokens: number;
    cost?: number;
  };
  diagnostics?: string[];
}

export interface TaskSnapshot {
  taskId: string;
  agent: string;
  objective: string;
  status: TaskStatus;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  result?: TaskResult;
}

export function validateTaskSpec(spec: TaskSpec): void {
  if (!spec.taskId.trim()) throw new Error("taskId is required");
  if (!spec.agent.trim()) throw new Error("agent is required");
  if (!spec.objective.trim()) throw new Error("objective is required");
  if (!spec.cwd.trim()) throw new Error("cwd is required");
  if (!Number.isFinite(spec.timeoutSeconds) || spec.timeoutSeconds < 1 || spec.timeoutSeconds > 86_400) {
    throw new Error("timeoutSeconds must be between 1 and 86400");
  }
}

export function blankResult(taskId: string, status: TaskResult["status"], summary: string): TaskResult {
  return {
    version: "1",
    taskId,
    status,
    summary,
    findings: [],
    artifacts: [],
    validation: { commands: [], passed: false, notes: [] },
    questions: [],
    usage: { turns: 0, inputTokens: 0, outputTokens: 0 },
  };
}

export function parseTaskResult(text: string, taskId: string): TaskResult {
  const trimmed = text.trim();
  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.unshift(fenced[1].trim());

  for (const candidate of candidates) {
    try {
      const value = JSON.parse(candidate) as Partial<TaskResult>;
      if (value && value.version === "1" && typeof value.summary === "string") {
        return {
          version: "1",
          taskId,
          status: value.status === "blocked" || value.status === "failed" || value.status === "cancelled"
            ? value.status
            : "completed",
          summary: value.summary,
          findings: Array.isArray(value.findings) ? value.findings : [],
          artifacts: Array.isArray(value.artifacts) ? value.artifacts : [],
          validation: value.validation ?? { commands: [], passed: false, notes: [] },
          questions: Array.isArray(value.questions) ? value.questions : [],
          usage: value.usage ?? { turns: 0, inputTokens: 0, outputTokens: 0 },
          diagnostics: value.diagnostics,
        };
      }
    } catch {
      // Try the next representation and fall back to a plain summary.
    }
  }

  return {
    ...blankResult(taskId, "completed", trimmed || "Subagent produced no final text."),
    diagnostics: ["Subagent output did not match task-result-v1; preserved as summary."],
  };
}
