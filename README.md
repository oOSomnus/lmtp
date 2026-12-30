# lmtp

English · [简体中文](README.zh-CN.md)

lmtp is a coding agent built on [Pi](https://github.com/earendil-works/pi). Use it in the terminal or browser to search the web, trace callers and delegate work to subagents.

Run lmtp in a trusted project. Agents and extensions can edit files and run commands with your permissions. Model calls may incur charges.

## Run from source

Install Node.js 24.12 or later, npm and Git. The commands below assume a Unix shell. Linux x64 is the primary test platform.

For terminal use only, replace `npm run build` with `npm run build:cli`.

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

Only one web launcher per port can run under the same LMTP_HOME. Reuse the displayed URL and the password from the original terminal. Press Ctrl+C to stop. If Ctrl+Z suspended the job, run `jobs -l` in the original shell and resume with `fg %1` (replace 1 with the job number). Use `--port 30142` for a separate instance.

```sh
lmtp web --project /path/to/project --port 30141 --no-open
```

Switch projects, sessions and worktrees in the sidebar. Use the tool rail to open a panel or tap the board icon on narrow screens. Run `/lmtp-settings` in chat for extension settings.

The browser and terminal share `LMTP_HOME`. Avoid editing the same session in both. Press Ctrl+C in the launch terminal to stop the server.

## Tools and defaults

- **Web search** uses built-in SearXNG on first search. Queries can reach external search engines. **Gortex** downloads a code indexer on first use. See [requirements and settings](docs/settings.md) to configure or disable either tool.
- **Context compression** defaults to Bili. Use `/context status` to check the active threshold. Both parent and worker models support percentages and fixed token counts.
- **[Local plugins](docs/settings.md#local-plugins)** support async questions, recurring checks, terminal and browser verification, and skill creation. Toggle them independently in `/settings`.
- **[pstack](docs/settings.md#pstack)** is enabled by default. Try `/poteto-mode <task>` or `/poteto-help`. The first command downloads the plugin.
- **Memory** is off. To try it, follow the [branch memory guide](docs/memory.md) in a Git repository on a named branch.

## Documentation

- [Models, tools, data storage and troubleshooting](docs/settings.md)
- [Subagents, worktrees, tasks and runtime limits](docs/agents.md)
- [Background jobs with Poteto Kanban](docs/kanban.md) (`/poteto-kanban`)
- [Branch memory, promotion and cleanup](docs/memory.md)
- [Updating lmtp and Pi](docs/updates.md)
- [Contributing and running tests](CONTRIBUTING.md)

## License

[MIT](LICENSE)

The frontend incorporates [pi-web 0.26.1](https://github.com/agegr/pi-web/tree/b23d9973c5c92431c52dd30d8a3d97395daad5ce) under its [MIT license](web/LICENSE).
