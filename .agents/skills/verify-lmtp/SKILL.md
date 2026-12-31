---
name: verify-lmtp
description: Drive the real LMTP terminal in a disposable PTY to verify task mail, agent questions, loops and memory settings. Use after CLI or operator changes and when collecting reproducible interaction evidence.
---

# Verify LMTP

Read [the feature map](features/README.md) first. Run commands from the checkout root on Linux or WSL with Git, Python 3, npm and a Node version matching package.json. No API key, user session or server is needed.

## Launch

If dependencies are absent, run `npm ci --ignore-scripts`. Build once before driving.

```bash
npm run build:cli
v=.agents/skills/verify-lmtp/verify
"$v" doctor
```

The drive starts `node --import tests/mock.js dist/src/cli.js --model mock/test` with absolute file paths inside a new 110×40 PTY. It creates an empty project and disposable HOME and LMTP_HOME. The fixture supplies model metadata, a reviewer override, Pi compaction and an offline pstack file. LMTP initializes its databases. Readiness requires seeing AskUser and opening /subagents through Max agents. Each drive owns its PTY and state. Concurrent drives can share a finished build. Avoid rebuilding during a run.

## Doctor

Run `.agents/skills/verify-lmtp/verify doctor` first on trouble. This read-only preflight checks Node compatibility, compiled files against source timestamps, fixture availability, Python assertions and PTY access. Rebuild after a branch change even if timestamps match. For a running drive inspect its trace for the ready event and PID. A build check alone does not prove the app accepted input.

## Drive

```bash
proof=$(.agents/skills/verify-lmtp/verify drive)
printf '%s\n' "$proof"
cat "$proof/exit-code" "$proof/run.log"
grep -v '"event": "input"' "$proof/trace.jsonl"
```

The helper runs all mapped terminal journeys in tests/terminal.integration.py. It prints a unique directory under /tmp/verify-lmtp.* before starting. On failure inspect doctor.log and run.log there. Require exit-code 0 and the matching feature evidence. Run each new attempt from baseline.

The browser is a separate surface. For browser changes run `npm run build` then `npm run test:web:e2e` with loopback and Playwright Chromium available. The browser harness starts its own port and local provider, signs in via #web-login-password and closes its own browser and process. Its pstack-disabled mailbox expects Assistance. Do not use it to claim operator delivery. Keep LMTP_SCREENSHOT unset for concurrent runs because its screenshot paths are shared.

## Evidence

Use trace.jsonl input records and byte offsets into terminal.ansi to locate the action and resulting screen. Inspect escaped text with Python, never replay raw control codes into a live shell. Compare visible results with the recorded SQLite thread or provider observations. Capture the exact command, exit status, feature ID and entry point. Keep the proof directory path with the report. Copy it to durable storage before temporary files expire if needed.

Drive actual controls. Never seed a passing result through database writes or internal setters. The mock provider scripts model decisions and rejects non-mock fetch requests. The memory fixture simulates a busy service. These runs cannot prove model judgment, live provider access, real pstack downloads or successful memory synchronization. Check observed effects before making any claim about skipped actions.

## Cleanup

The PTY harness terminates only its child, waits, closes the PTY and removes the temporary home and project on normal completion or assertion failure. The helper checks that scratch disappeared and proof survived. On interruption inspect the launch path and ready PID, verify ownership and stop only that run. Never remove the proof directory as part of cleanup.

## Helpers

`verify doctor` and `verify drive` are the two commands of the executable shown above. Drive collects stdout and stderr in run.log. The stop record is the app's teardown status. The separate exit-code file is the verification result.
