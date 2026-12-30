# Subagents, tasks and runtime

English · [简体中文](agents.zh-CN.md) · [lmtp](../README.md)

Use `/subagents` to inspect workers, tasks, models, thresholds and progress, send messages or close a worker. Open **Defaults and role overrides** to configure workers. Managed worktree workers can recall and save isolated memories when configured. Other workers can send findings to the parent to save.

**Subagents** defaults to eight slots (range 1–64). Workers inherit the main model unless you choose another. Changing the worker model resets effort to **inherit**. Workers can edit the same files, so assign separate tasks. Disabling creation leaves existing workers available.

The agent uses `spawn_agent`, `send_message`, `list_agents`, `wait_agent` and `close_agent`. Ask it to close finished workers to free slots. Workers cannot spawn more agents.

## Roles and isolation

Use **Subagents → Role overrides** to set the model, effort and isolation per role. Model and effort resolve from call arguments, role, global subagent settings, then the parent. Unavailable models and explicit unsupported effort levels fail. An unsupported inherited level selects the lowest supported level and reports it.

- `general` and `worker` follow **Default isolation**, initially `shared`. They work in the current directory.
- `architect`, `reviewer` and `researcher` default to `readonly`. They can inspect files and message the parent. Bili may also provide context tools. A call cannot override a read-only role with writable access.
- `verifier` defaults to `worktree`. Its detached checkout starts at HEAD or the commit specified by `base_ref`. It shares Git metadata and OS permissions. Install dependencies if needed.

Create `$LMTP_HOME/agents/auditor.json` containing `{"isolation":"readonly","prompt":"Review error handling"}` to add an auditor. Optional fields include `model` (provider/model) and `effort`. Settings overrides take precedence over role files. The parent can inspect roles and models with `list_roles` and pass `role`, `isolation` or `task_id` to `spawn_agent`.

## Verify uncommitted changes

A new worktree excludes local edits by default. Choose `shared` to run checks in place. For an isolated check, resolve conflicts first and pass up to 100 repository-relative file paths in `spawn_agent.snapshot_paths`. This requires HEAD. Select only non-sensitive files because Git stores their contents as objects.

The worker diff uses that snapshot as its baseline. Review and apply the changes manually. `/worktrees apply` rejects snapshot worktrees.

## Tasks and recovery

Use `/tasks` to see session tasks. **Task progress** controls the widget. The parent manages dependencies and history with `task_create`, `task_update`, `task_list` and `task_get`. Workers report progress and the parent reviews results before marking tasks complete. Workers stop on exit. Reopen the original session with `lmtp --continue` or `/resume` and explicitly ask the parent to use `resume_agent` with an agent ID. Keep its transcript and worktree available.

`/worktrees` lists managed checkouts for this session. Inspect changes with `/worktrees diff agent-1` or ask the parent to use `worktree_diff`. For a worktree without a snapshot and a clean original checkout, `/worktrees apply agent-1` checks and applies the patch without committing. Closing successful workers removes clean, unchanged checkouts unless **Clean unused worktrees** is off. Failed or modified trees stay on disk. After preserving the result and returning the checkout to its clean starting state, use `/worktrees clean agent-1`.

Task and worker records live in `$LMTP_HOME/tasks/<repo>/<session>.sqlite`, transcripts in `subagents/` and checkouts in `worktrees/`. These features work with pstack disabled.

## Agent runtime

Use `/runtime` or open **Tasks → Runtime** to inspect recent turns, workers, token usage (including cached reads), cost estimates and tool outcomes. The model can query `runtime_status` with an optional evidence ID. A skill read does not establish use. File metadata helps detect stale reads. A prior successful command does not establish that the current workspace passes.

Runtime tracking adds no model calls. After an interruption, reopen the original session and check for partial changes before repeating commands. Workers hand off results in `awaiting_review`. Complete or cancel tasks marked `required` before [Kanban](kanban.md) delivery.

## Per-turn limits

Set these options in the `runtime` object in `$LMTP_HOME/config.json`. Each agent tracks its own limits for each turn.

| Option | Default | Effect |
| --- | --- | --- |
| `strategy` | `auto` | Set `direct`, `thorough` or `parallel` to suggest a strategy. |
| `maxCost` | `0` | Cost threshold in USD. Zero disables it. Charges can exceed the threshold because usage arrives after each request. |
| `maxSeconds` | `0` | Time limit in seconds. Zero disables it. The maximum supported value is 2,147,483. |
| `hardLimit` | `false` | By default, reaching either threshold triggers a warning. Set to `true` to request cancellation of the turn. |
