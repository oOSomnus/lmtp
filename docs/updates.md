# Updating lmtp and Pi

English · [简体中文](updates.zh-CN.md) · [lmtp](../README.md)

## Update the lmtp checkout

To get changes to the launcher and bundled extensions, run these commands from a clean lmtp checkout tracking the branch you want. Check `git status` first and preserve local edits, including any dependency updates.

```sh
git pull --ff-only
npm ci --ignore-scripts
npm test
```

This rebuilds the CLI using the locked dependencies. If you use the browser workspace, also run the following commands to refresh its dependencies and build.

```sh
npm --prefix web ci --include=dev
npm run build:web
```

Restart lmtp. Existing CLI symlinks still work if the checkout path is unchanged.

## Update Pi independently

`lmtp --version` reports the installed Pi version. Run `lmtp update --check` from any directory to compare it with npm's latest release. These commands assume you have [linked the CLI](../README.md).

**This changes the lmtp installation.** `lmtp update` stages Pi, its AI and TUI packages and TypeBox in a temporary directory. It runs the core tests before replacing `package.json`, `package-lock.json`, `node_modules/` and `dist/`. Download or test failures leave the installed versions in place. Restart running sessions after success.

| Command | Scope |
| --- | --- |
| `lmtp update --force` | Reinstall even when the tracked versions match. |
| `lmtp update --extensions` | Update installed Pi packages. |
| `lmtp update --extension <source>` | Update one installed package. |
| `lmtp update --all` | Update Pi, then installed packages. |
| `lmtp update --models` | Refresh the model catalog. |
