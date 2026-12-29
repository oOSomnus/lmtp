# lmtp

English · [简体中文](README.zh-CN.md)

lmtp is a terminal coding agent built on [Pi](https://github.com/earendil-works/pi). It can search the web, trace callers in a codebase and delegate work to subagents. With memory enabled, notes stay on the current branch until you ask the model to review them for sharing across the repository.

## Run from source

Install Node.js 24.12 or later, npm and Git. The commands below assume a Unix shell. Linux x64 is the primary test platform.

```sh
git clone https://github.com/oOSomnus/lmtp.git
cd lmtp
npm ci --ignore-scripts
npm run build
./dist/src/cli.js
```

1. In lmtp, run `/login` for a built-in provider or [add a custom provider](docs/settings.md). lmtp uses its own credentials under `~/.lmtp`.
2. Run `/model` to choose a model. Try asking “Where does this CLI register its extensions?”
3. Exit with `/quit`. To use lmtp in another project, launch it from that project's directory.

If `~/.local/bin` is on your PATH, run these commands from the lmtp checkout once. Keep the checkout and its dependencies in place.

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/dist/src/cli.js" "$HOME/.local/bin/lmtp"
```

## Browser workspace

After building, run `lmtp web` from a trusted project or `node dist/src/cli.js web` from this checkout. Enter the per-launch password printed in the terminal when the browser opens. The server listens on loopback port 30141 by default.

```sh
lmtp web --project /path/to/project --port 30141 --no-open
```

Use the sidebar to switch projects, sessions and worktrees. The left rail opens Kanban, subagents, tasks, questions, loops, memory, Git and extension preferences in a right sidebar. Drag its left edge to resize it or click the same rail button to close it. In a narrow task panel, toggle Activity to see progress alongside the conversation controls. On narrow screens, tap the board icon on the right and scroll the tabs horizontally. Use `/lmtp-settings` in chat for the full LMTP extension settings.

The browser and terminal share `LMTP_HOME`. Avoid concurrent edits to a session. Closing the board leaves jobs running. Stop the server with Ctrl+C and reopen the board on the original branch to recover unfinished work. Read the [branch memory guide](docs/memory.md) before enabling memory. Agents, board jobs and terminals can modify files and execute local commands. Model calls can incur charges.

Run `npm run build:cli` for the terminal alone. The full build installs web dependencies from `web/package-lock.json`. The frontend incorporates [pi-web 0.26.1](https://github.com/agegr/pi-web/tree/b23d9973c5c92431c52dd30d8a3d97395daad5ce) under its [MIT license](web/LICENSE).

## What runs by default

- Use `/logo` to preview the startup logo. Press ↑↓ to change lettering, ←→ to change colors, Enter to save or Esc to cancel.
- **Web search** uses built-in SearXNG on first search. Queries can reach external search engines. **Gortex** downloads a code indexer on first use. See [requirements and settings](docs/settings.md) to configure or disable either tool.
- **Context compression** defaults to Bili. Use `/context status` to check the active threshold. Both parent and worker models support percentages and fixed token counts.
- Use `/subagents` to inspect and manage workers (eight slots by default) and `/memory` to manage branch memories across the current repository.
- **Subagents** support shared directories, read-only reviews and isolated Git worktrees. Use `/tasks` to see progress. Commands and extensions have your user's filesystem permissions. Start lmtp in a project you trust.
- **[Local plugins](docs/settings.md#local-plugins)** support async questions, recurring checks, terminal and browser verification, and skill creation. Toggle them independently in `/settings`.
- **[pstack](docs/settings.md#pstack)** is enabled by default. Try `/poteto-mode <task>` or `/poteto-help`. The first command downloads the plugin.
- **Memory** is off. To try it, follow the [branch memory guide](docs/memory.md) in a Git repository on a named branch.

## Agent runtime

Use `/runtime` or open **Tasks → Runtime** to inspect recent turns, workers, token usage (including cached reads), cost estimates and tool outcomes. The model can query `runtime_status` with an optional evidence ID. A skill read does not establish use. File metadata helps detect stale reads. A prior successful command does not establish that the current workspace passes.

The runtime adds no model requests. Per-session SQLite files under `$LMTP_HOME/tasks` store metadata, task checkpoints and evidence references. A dead owner leaves an interrupted run. Resume through the original entry point and verify partial changes. Loops stay paused after shutdown. Explicitly required tasks must be completed or cancelled before Kanban delivery. Workers hand off results in `awaiting_review`.

Optional `runtime` keys in `$LMTP_HOME/config.json` are `strategy` (auto, direct, thorough or parallel), `maxCost` (USD), `maxSeconds` and `hardLimit`. Strategy is a hint. Limits apply to each agent turn separately, default to zero (disabled) and warn unless hardLimit is true. Costs arrive after requests. In Kanban details use `s` or the web checkbox to queue one supplement for the next run without interrupting the current one. Ordinary replies still interrupt.

For worktree isolation, `spawn_agent.snapshot_paths` overlays up to 100 explicit repository-relative files on HEAD. Only select non-sensitive files. Git stores the selected contents as objects. The diff excludes the overlay and requires manual application. Run `npm run test:runtime` and `npm run benchmark:runtime` for offline checks.

## Poteto Kanban

The board lists registered projects together. Press `Ctrl+P` to search projects, select a worktree or enter an absolute path, and `Ctrl+O` to select the operator model. On the web, use the project picker or directory browser beside the request. Check the path and branch before submitting. The original chat stays in its own project. Press `/` in the list to filter.

Submission opens a task conversation. Reopen its `[Kanban]` entry from the session list or `/resume`. Keys `1`–`6` switch between conversation, timeline, agents, tasks, file edits and checks. Use `PgUp` for earlier activity and `f` to toggle following. A reply during execution interrupts the current run and queues the updated request. History includes public messages and tool summaries. Changes show recorded editing tools, and checks are inferred from test and build commands. The web Git panel shows workspace diffs that may include unrelated changes.

Open `/poteto-kanban` in the terminal. In **Send**, paste a request, use Enter for new lines and Ctrl+S to send. Esc focuses the sent list. Use ↑↓ and Enter for details, `n` to compose, `r` to add instructions, `c` to cancel or `t` to retry a failed or cancelled request.

Tab switches to **Inbox**. Only questions, requests for assistance and reviewed deliveries appear there. Press `r` to answer a form or write a reply. Replying to a delivery continues the same thread. Esc backs out. Work continues while the board is closed. After exiting LMTP, restore the original branch in the target directory and reopen the board to resume.

Keep pstack enabled. Delegation is optional. The first task may download pstack. Each request uses a separate operator session with the selected model, configured skills, compression and optional branch memory. Up to three operators share the board's worker limit per repository. Background work can edit files, run commands and incur model charges. Cancellation does not undo completed actions. Local history lives under `$LMTP_HOME/kanban`.

Kanban workers use the role model you configured, then the Subagents default, then the operator model if neither is set. The operator cannot override this choice. Unless explicitly marked `optional`, a failed worker stops the job and sends an Assistance message with the model and error. Check the cause and press `t` in the details to retry. Kanban never switches providers or models on failure.

## Documentation

- [Models, tools, data storage and troubleshooting](docs/settings.md)
- [Branch memory, promotion and cleanup](docs/memory.md)
- [Updating lmtp and Pi](docs/updates.md)
- [Contributing and running tests](CONTRIBUTING.md)

## License

[MIT](LICENSE)
