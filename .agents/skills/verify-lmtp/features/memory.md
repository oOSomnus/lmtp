# Memory startup

Inspect repository memory progress and return to settings while the service is busy.

## Sub-features

- `memory-progress` shows download progress and lets the user stop waiting.
- `memory-status` shows the busy service through settings.

## How to get to it (user POV)

Enter `/memory` directly or open the memory section in `/lmtp-settings`.

## Driving it with the PTY

Preconditions: Run `.agents/skills/verify-lmtp/verify drive`. The fixture initializes a Git project, creates an incomplete 1 MiB model file and simulates a busy Hindsight service.

- **Progress.** Open `/memory`. Require `Loading repository memory` and `1.0 MiB downloaded`. Press Esc and require `Stopped waiting for memory`.
- **Settings.** Open `/lmtp-settings`, press Down three times and Enter. Require `Connecting to Hindsight`. Press Esc, Down twice and Enter. Confirm `starting or busy` and `Back` alongside the memory trace event.

## Gotchas

The fixture cannot demonstrate a completed download or a healthy live service. If menu ordering changes, check the visible labels before changing the key sequence.
