# Repeating work

Schedule a repeat and cancel it before another run starts.

## Sub-features

- `loop-repeat` triggers a second turn.
- `loop-cancel` prevents a third turn.

## How to get to it (user POV)

Use `/loop` in chat to start work and `/loop cancel` with its displayed identifier to stop it.

## Driving it with the PTY

Preconditions: Run `.agents/skills/verify-lmtp/verify drive` in a fresh home with no previous loops.

- **Start.** Send `/loop 10s loop-probe`. Wait for `loop-1 run 2` in the provider input.
- **Cancel.** Send `/loop cancel loop-1`. Observe for another 11 seconds. The loop event must report two runs and the full observation interval.

## Gotchas

The ID depends on a fresh home. Closing the terminal before the quiet interval cannot prove cancellation.
