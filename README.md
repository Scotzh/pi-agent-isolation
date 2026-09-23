# pi-agent-isolation

A Pi package for a planning/orchestration agent that delegates work to process-isolated Pi subagents.

The main agent receives four tools:

- `delegate_task` - submit one or more isolated tasks, synchronously or in the background.
- `task_status` - inspect queued, running, and completed tasks.
- `read_task_result` - retrieve structured task results.
- `cancel_task` - cancel queued or running tasks.

Each delegated task starts a fresh `pi` process. The child receives only its task envelope and agent-specific system prompt. It does not resume or fork the parent session.

## Isolation guarantees

For every child process this package:

- starts a new operating-system process;
- uses a unique session directory;
- disables `AGENTS.md` and `CLAUDE.md` discovery;
- disables automatic extension, skill, prompt-template, and theme discovery;
- explicitly loads only the bundled path guard;
- applies the selected agent's tool allowlist;
- starts with a dedicated system prompt;
- passes a minimal environment-variable allowlist;
- returns only a structured result to the parent agent.

File-oriented built-in tools are blocked when their path resolves outside `PI_TASK_ROOT`.
Paths are normalized before comparison, including `file:///` URLs; other URI schemes are rejected by file-oriented tools. Cross-workspace review must therefore run with the worktree itself as `cwd`, or receive evidence as task text rather than reading arbitrary paths outside its assigned root.

Important: Pi itself is not an OS sandbox. A child with `bash` can potentially access anything available to the operating-system user. The `worker` and `reviewer` profiles include `bash` so they can run validation commands. For a hard security boundary, run child Pi processes in a container, VM, Gondolin, OpenShell, or a dedicated OS account. The package's process/context isolation is not a substitute for OS isolation.

## Requirements

- Node.js 22.19.0 or newer.
- Pi installed and available as `pi` on `PATH`.
- Git for tasks using `workspaceMode: "worktree"`.
- A configured Pi model provider.

Install Pi if needed:

```powershell
npm install -g --ignore-scripts @earendil-works/pi-coding-agent
```

## Install this package

From this directory:

```powershell
pi install .
```

For one project only:

```powershell
pi install -l .
```

For development without installation:

```powershell
pi --extension .\extensions\index.ts
```

## Recommended main-agent startup

Start the main agent without Pi's built-in execution tools, leaving only the orchestration extension tools active:

```powershell
pi --no-builtin-tools --extension .\extensions\index.ts
```

If the main agent needs read-only repository access:

```powershell
pi --tools read,grep,find,ls,delegate_task,task_status,read_task_result,cancel_task `
   --extension .\extensions\index.ts
```

Inside Pi, `/isolated-agents` lists the configured child profiles.

## Agent profiles

| Agent | Default tools | Default workspace |
|---|---|---|
| `scout` | `read, grep, find, ls` | read-only |
| `planner` | `read, grep, find, ls` | read-only |
| `worker` | `read, grep, find, ls, bash, edit, write` | new detached Git worktree |
| `reviewer` | `read, grep, find, ls, bash` | read-only |

Definitions live in `agents/*.md`. Each file contains frontmatter plus the agent's private system prompt.

## Example delegation

Ask the main agent:

```text
Use scout to find the authentication code. Then delegate an implementation task
to worker in a separate worktree and have reviewer verify the result.
```

The main model calls `delegate_task` with an envelope similar to:

```json
{
  "tasks": [
    {
      "agent": "scout",
      "objective": "Locate authentication entry points and document evidence",
      "cwd": "C:/work/my-project",
      "acceptanceCriteria": [
        "List relevant files",
        "Include line-level evidence"
      ]
    }
  ],
  "wait": true
}
```

Use `wait: false` to submit background tasks. Query them later with `task_status` and `read_task_result`.

## Worktrees

`worker` defaults to `workspaceMode: "worktree"`. The task manager creates a detached worktree under:

```text
~/.pi/agent/isolation/<project-hash>/worktrees/<task-id>/
```

Worktrees are intentionally retained after completion so results remain reviewable. Remove them with normal Git worktree management after accepting or discarding the result.

To bypass automatic worktree creation explicitly, send `workspaceMode: "shared-write"`. This permits writes in the supplied `cwd` and should not be used for concurrent workers.

## State and configuration

By default, state is stored under:

```text
~/.pi/agent/isolation/<project-hash>/
```

Environment variables:

| Variable | Meaning |
|---|---|
| `PI_AGENT_ISOLATION_STATE_DIR` | Override state and session directory |
| `PI_AGENT_ISOLATION_CONCURRENCY` | Maximum child processes, default `4`, maximum `16` |
| `PI_AGENT_ISOLATION_PI_COMMAND` | Alternate Pi executable path |
| `PI_AGENT_ISOLATION_ENV_ALLOWLIST` | Extra environment keys to forward, separated by commas |

Provider API-key variables are forwarded. Unrelated environment variables are not. Pi's normal user-level credential file remains available through the user's profile directory.

On Windows, the runner does not spawn the npm `pi.cmd` or `pi.ps1` shim. It reuses the parent Pi process's Node executable and JavaScript CLI entrypoint, avoiding `spawn pi ENOENT`. If `PI_AGENT_ISOLATION_PI_COMMAND` points to a JavaScript file, the runner also launches it with the current Node executable; other overrides must be directly executable files.

## Validation

```powershell
npm install --ignore-scripts
npm run check
```

The unit suite checks task/result contracts, path containment, environment filtering, agent-profile parsing, and Pi JSONL result extraction. A live end-to-end test additionally requires an installed and authenticated Pi CLI.

