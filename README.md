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

## What runs by default

- Use `/logo` to preview the startup logo. Press ↑↓ to change lettering, ←→ to change colors, Enter to save or Esc to cancel.
- **Web search** uses built-in SearXNG on first search. Queries can reach external search engines. **Gortex** downloads a code indexer on first use. See [requirements and settings](docs/settings.md) to configure or disable either tool.
- **Context compression** defaults to Bili. Use `/context status` to check the active threshold. Both parent and worker models support percentages and fixed token counts.
- Use `/subagents` to inspect and manage workers (eight slots by default) and `/memory` to manage branch memories across the current repository.
- **Subagents** support shared directories, read-only reviews and isolated Git worktrees. Use `/tasks` to see progress. Commands and extensions have your user's filesystem permissions. Start lmtp in a project you trust.
- **[Local plugins](docs/settings.md#local-plugins)** support async questions, recurring checks, terminal and browser verification, and skill creation. Toggle them independently in `/settings`.
- **[pstack](docs/settings.md#pstack)** is enabled by default. Try `/poteto-mode <task>` or `/poteto-help`. The first command downloads the plugin.
- **Memory** is off. To try it, follow the [branch memory guide](docs/memory.md) in a Git repository on a named branch.

## Poteto Kanban

Open `/poteto-kanban` in the terminal. In **Send**, paste a request, use Enter for new lines and Ctrl+S to send. Esc focuses the sent list. Use ↑↓ and Enter for details, `n` to compose, `r` to add instructions, `c` to cancel or `t` to retry a failed or cancelled request.

Tab switches to **Inbox**. Only questions, requests for assistance and reviewed deliveries appear there. Press `r` to answer a form or write a reply. Replying to a delivery continues the same thread. Esc backs out. Work continues while the board is closed. After exiting LMTP, reopen the board in the original directory and branch to resume.

Keep pstack and Subagents enabled. The first task may download pstack. Each request uses a separate operator session with the selected model, configured skills, compression and optional branch memory. Up to three operators share the board's worker limit per repository. Background work can edit files, run commands and incur model charges. Cancellation does not undo completed actions. Local history lives under `$LMTP_HOME/kanban`.

Kanban workers use the role model you configured, then the Subagents default, then the operator model if neither is set. The operator cannot override this choice. A failed worker stops the job and sends an Assistance message with the model and error. Check the cause and press `t` in the details to retry. Kanban never switches providers or models on failure.

## Documentation

- [Models, tools, data storage and troubleshooting](docs/settings.md)
- [Branch memory, promotion and cleanup](docs/memory.md)
- [Updating lmtp and Pi](docs/updates.md)
- [Contributing and running tests](CONTRIBUTING.md)

## License

[MIT](LICENSE)
