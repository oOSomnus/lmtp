# Contributing to lmtp

English · [简体中文](CONTRIBUTING.zh-CN.md) · [lmtp](README.md)

For a bug report, include the OS, `node --version`, the lmtp commit, `lmtp --version` (Pi), steps to reproduce and expected and actual behavior. Remove credentials, private prompts and repository data from logs.

## Run the core tests

Use the [source setup](README.md). From the checkout, run the same commands as [CI](.github/workflows/test.yml).

```sh
npm ci --ignore-scripts
npm test
```

`npm test` compiles TypeScript and runs the core suite with temporary Git repositories and mock providers. Allow local loopback connections.

## Choose integration tests for your change

| Command | Requirements |
| `npm run test:runtime` | Offline runtime tests. Use `npm run test:runtime:recovery` for recovery cases or `npm run benchmark:runtime` for benchmarks. |
| --- | --- |
| `npm run test:web` | Checks Git operations, session isolation, liveness and recovery with temporary data. |
| `npm run test:web:e2e` | Run `npm run build` first. Requires local loopback and Playwright Chromium. Set `CHROMIUM_PATH` to a local browser executable or install it with `(cd web && npx playwright install chromium)`. Uses a local mock provider. |
| `npm run test:plugins` | Real upstream resources and mock models. Append `-- /path/to/archive.tar.gz` for offline use, otherwise it downloads the pinned archive from GitHub. |
| `npm run test:terminal` | Unix, Python 3 and PTY. Uses the mock provider for async questions and a real 10-second loop. |
| `npm run test:ui -- /path/to/chromium` | Local Chromium and a loopback port. Checks screenshot, accessibility tree and private profile cleanup. |
| `npm run test:memory` | Real Hindsight and embedded PostgreSQL with temporary data and a mock provider. Requires [memory dependencies](docs/memory.md). |
| `npm run test:bili` | Bundled Bili and a local loopback port. |
| `npm run test:gortex` | Gortex, a temporary Unix socket and a separate index. |

For the standalone frontend suite, follow the [browser regression guide](web/e2e/README.md).

The memory and Gortex tests may download dependencies. To reuse local artifacts, append `-- /path/to/venv` to the memory command or `-- /path/to/gortex` to the Gortex command. Use a disposable virtual environment because setup can install packages into it.

## Review changes

- The [launcher](src/cli.ts) loads [extension factories](src/plugins.ts) through Pi. Edit TypeScript sources and Python helpers, then rebuild. Keep generated output out of commits.
- For [Pi upgrades](docs/updates.md), use `npm run upstream:check` and `npm run upstream:update`. Review the lockfile, TypeBox alignment and command registration. Bili and Gortex are pinned separately. For Gortex, verify the release checksums and CLI arguments in [the extension](extensions/gortex.ts).
- Explain the behavior change and test results in the pull request. Add regression coverage and keep the relevant English and Simplified Chinese pages in sync.
