# Frontend browser regression tests

Use this suite to check the standalone frontend in Chromium. For lmtp integration with a mock provider, run [the browser smoke test](../../CONTRIBUTING.md) from the repository root instead.

## Run locally

Start in the repository root. Stop any development server using this checkout so Next.js can acquire `.next/dev/lock`.

```sh
cd web
npm ci
npx playwright install chromium
npm run test:e2e
```

The [runner](run.mjs) starts a development server on an available loopback port. It creates temporary sessions and model fixtures under `PI_CODING_AGENT_DIR` and uses Git for linked worktrees. You do not need provider credentials.

To exercise the production server, run these commands from `web/` after installing dependencies and Chromium.

```sh
npm run build
E2E_SERVER_MODE=start npm run test:e2e
```

## Find the relevant checks

- [Session navigation](session-navigation.mjs) and [project navigation](project-navigation.mjs) cover opening tabs, reloading and preserving drafts.
- [Sidebar](sidebar.mjs), [themes](themes.mjs) and [fonts](font-preferences.mjs) cover layout and saved preferences.
- [Composer focus](composer-focus.mjs), [model selection](model-selector.mjs) and [extension dialogs](extension-dialog.mjs) cover keyboard and focus behavior. Simulated phone viewports cannot verify native keyboard behavior.
- [Production proxy checks](proxy-bypass.mjs) run in production mode.

## Diagnose a failure

From `web/`, inspect `test-results/e2e/server.log` and any `failure.png` saved by the runner. If a trace was captured, open it with the following command.

```sh
npx playwright show-trace test-results/e2e/trace.zip
```
