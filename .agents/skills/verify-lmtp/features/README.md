# LMTP terminal verification map

Start at the checkout root. Follow [Launch and Doctor](../SKILL.md) before each new build. Each invocation of `.agents/skills/verify-lmtp/verify drive` runs the same ordered journeys in a fresh private terminal with offline fixtures. Use the printed proof directory.

## Features

- [Task mail](mailbox.md) covers composing, answering, reopening, delivery and failed delegation.
- [Questions](questions.md) covers the live form, hiding, restoring and submitting answers.
- [Loops](loops.md) covers a scheduled repeat and cancellation.
- [Memory](memory.md) covers startup progress, stopping the wait and checking status in settings.

## Proof rules

Match each action in trace.jsonl to terminal.ansi and the recorded state. A green exit alone is insufficient. Report each missing entry point or precondition separately. Browser journeys require independent evidence. Update this map when a command, key, fixture or expected outcome changes.
