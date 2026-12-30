# Poteto Kanban

English · [简体中文](kanban.zh-CN.md) · [lmtp](../README.md)

Open `/poteto-kanban` in the terminal or select Kanban in the browser.

Keep [pstack](settings.md#pstack) enabled. The first task may download it. Delegating to workers is optional. Each request uses a separate operator session with the selected model, configured skills, compression and optional branch memory. Up to three operators share the board's worker limit per repository.

Background work can edit files, run commands and incur model charges. Cancellation does not undo completed actions. Local history lives under `$LMTP_HOME/kanban`.

## Send a request

The board lists registered projects together. Press `Ctrl+P` to search projects, select a worktree or enter an absolute path, and `Ctrl+O` to select the operator model. On the web, use the project picker or directory browser beside the request. Check the path and branch before submitting. The original chat stays in its own project. Press `/` in the list to filter.

In **Send**, paste a request, use Enter for new lines and Ctrl+S to send. Esc focuses the sent list. Use ↑↓ and Enter for details, `n` to compose, `r` to add instructions, `c` to cancel or `t` to retry a failed or cancelled request.

## Track progress

Submission opens a task conversation. Reopen its `[Kanban]` entry from the session list or `/resume`. Keys `1`–`6` switch between conversation, timeline, agents, tasks, file edits and checks. Use `PgUp` for earlier activity and `f` to toggle following. History includes public messages and tool summaries. Changes show recorded editing tools, and checks are inferred from test and build commands. The web Git panel shows workspace diffs that may include unrelated changes.

## Reply or queue instructions

A reply interrupts the current run and queues the updated request. To let the run finish, press `s` in the details or select the supplement checkbox in the browser. You can queue one supplement at a time.

Tab switches to **Inbox**. Only questions, requests for assistance and reviewed deliveries appear there. Press `r` to answer a form or write a reply. Replying to a delivery continues the same thread. Esc backs out. Work continues while the board is closed. After exiting LMTP, restore the original branch in the target directory and reopen the board to resume.

## Worker failures

Kanban workers use the role model you configured, then the Subagents default, then the operator model if neither is set. The operator cannot override this choice. Unless explicitly marked `optional`, a failed worker stops the job and sends an Assistance message with the model and error. Check the cause and press `t` in the details to retry. Kanban never switches providers or models on failure.
