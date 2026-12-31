# Task mail

Send a multiline request, answer a question, reopen the result and inspect a worker failure.

## Sub-features

- `mail-submit` preserves both lines and opens a question.
- `mail-reply` continues the same thread and delivers a result.
- `mail-followup` requires a new review before another delivery.
- `mail-failure` exposes the failing reviewer and preserves the project.

## How to get to it (user POV)

Enter `/poteto-kanban` in the terminal. Use Send for a new request and Tab for Inbox. Reopen the same command to read the delivery.

## Driving it with the PTY

Preconditions: Run `.agents/skills/verify-lmtp/verify drive` with its offline operator fixture and reviewer model.

- **Compose.** Wait for POTETO KANBAN. Type `board-probe`, Enter, `second line`, Ctrl+S and Tab. Require `Board preference?`.
- **Reply.** Press r, type `board-answer`, press Enter twice and Esc. Require `1 unread`. Reopen `/poteto-kanban` and press Tab. Require `Board verified delivery`.
- **Follow-up.** Press r, type `board-followup` and press Ctrl+S. Require `Board revised delivery` after the operator records the new result.
- **Failure.** Esc, reopen the board and send `board-failure` with Ctrl+S. Tab to Assistance, Up and Enter. Require `mock/review failed`, `review endpoint offline`, `No automatic model switch` and then `1 failed` after closing details.
- **Persistence.** Check the mailbox event. The first job retains the multiline prompt. Its SQLite thread contains Question, Reply, Delivery, Reply and Delivery in order. Neither `Stale result` nor `Progress only` may appear as a delivery. Confirm the failed job, reviewer choice and false premature_write flag.

## Gotchas

The failure is deliberate. The fixture attempts an edit before planning. A created premature.txt, missing worker event or absent delivery fails the run. This journey tests the terminal board. A browser Assistance message alone cannot prove delivery.
