import type { AgentRegistry } from "./agent-registry.ts";
import { blankResult, validateTaskSpec, type TaskResult, type TaskSnapshot, type TaskSpec } from "./contracts.ts";
import type { PiTaskRunner } from "./runner.ts";
import { prepareWorkspace } from "./workspace.ts";

interface TaskRecord {
  spec: TaskSpec;
  snapshot: TaskSnapshot;
  controller: AbortController;
  completion: Promise<TaskResult>;
  resolve: (result: TaskResult) => void;
}

export class TaskManager {
  readonly #records = new Map<string, TaskRecord>();
  readonly #queue: TaskRecord[] = [];
  #active = 0;

  constructor(
    readonly registry: AgentRegistry,
    readonly runner: PiTaskRunner,
    readonly stateRoot: string,
    readonly maxConcurrency = 4,
  ) {}

  submit(spec: TaskSpec): TaskSnapshot {
    validateTaskSpec(spec);
    this.registry.get(spec.agent);
    if (this.#records.has(spec.taskId)) throw new Error(`Duplicate taskId: ${spec.taskId}`);

    let resolve!: (result: TaskResult) => void;
    const completion = new Promise<TaskResult>((done) => { resolve = done; });
    const record: TaskRecord = {
      spec,
      snapshot: {
        taskId: spec.taskId,
        agent: spec.agent,
        objective: spec.objective,
        status: "queued",
        createdAt: new Date().toISOString(),
      },
      controller: new AbortController(),
      completion,
      resolve,
    };
    this.#records.set(spec.taskId, record);
    this.#queue.push(record);
    this.#pump();
    return structuredClone(record.snapshot);
  }

  list(taskIds?: string[]): TaskSnapshot[] {
    const selected = taskIds?.length ? taskIds.map((id) => this.#records.get(id)).filter(Boolean) : [...this.#records.values()];
    return selected.map((record) => structuredClone(record!.snapshot));
  }

  async wait(taskId: string): Promise<TaskResult> {
    const record = this.#records.get(taskId);
    if (!record) throw new Error(`Unknown taskId: ${taskId}`);
    return await record.completion;
  }

  cancel(taskId: string): boolean {
    const record = this.#records.get(taskId);
    if (!record || ["completed", "failed", "blocked", "cancelled"].includes(record.snapshot.status)) return false;
    record.controller.abort();
    this.runner.cancel(taskId);
    if (record.snapshot.status === "queued") {
      const index = this.#queue.indexOf(record);
      if (index >= 0) this.#queue.splice(index, 1);
      const result = blankResult(taskId, "cancelled", "Task was cancelled before it started.");
      this.#finish(record, result);
    }
    return true;
  }

  #pump(): void {
    while (this.#active < this.maxConcurrency && this.#queue.length > 0) {
      const record = this.#queue.shift()!;
      this.#active += 1;
      void this.#run(record).finally(() => {
        this.#active -= 1;
        this.#pump();
      });
    }
  }

  async #run(record: TaskRecord): Promise<void> {
    record.snapshot.status = "running";
    record.snapshot.startedAt = new Date().toISOString();
    let timer: NodeJS.Timeout | undefined;
    try {
      const prepared = await prepareWorkspace(record.spec, this.stateRoot);
      record.spec = prepared;
      timer = setTimeout(() => record.controller.abort(), prepared.timeoutSeconds * 1000);
      const result = await this.runner.run(
        prepared,
        this.registry.get(prepared.agent),
        record.controller.signal,
      );
      this.#finish(record, result);
    } catch (error) {
      const cancelled = record.controller.signal.aborted;
      const result = blankResult(
        record.spec.taskId,
        cancelled ? "cancelled" : "failed",
        cancelled ? "Task was cancelled or timed out." : `Task runner failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.#finish(record, result);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  #finish(record: TaskRecord, result: TaskResult): void {
    record.snapshot.status = result.status;
    record.snapshot.finishedAt = new Date().toISOString();
    record.snapshot.result = result;
    record.resolve(result);
  }
}
