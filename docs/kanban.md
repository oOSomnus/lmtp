# Poteto Kanban

English · [简体中文](kanban.zh-CN.md) · [lmtp](../README.md)

Open `/poteto-kanban` in the terminal or select **Task mail** in the browser.

Keep [pstack](settings.md#pstack) enabled. The first task may download it. Delegating to workers is optional. Each request uses a separate operator session with the selected model, configured skills, compression and optional branch memory. Up to three operators share the board's worker limit per repository.

Background work can edit files, run commands and incur model charges. Cancellation does not undo completed actions. Local history lives under `$LMTP_HOME/kanban`.

## Send a request

The board lists registered projects together. Press `Ctrl+P` to search projects, select a worktree or enter an absolute path, and `Ctrl+O` to select the operator model. On the web, select **Compose**, choose the model, reasoning effort and project, then write your message. The title uses the first sentence of the first nonblank line, shortened to 60 Unicode code points including the ellipsis. The agent receives the full message. Check the path and branch before submitting. The original chat stays in its own project. Press `/` in the list to filter.

In **Send**, paste a request, use Enter for new lines and Ctrl+S to send. Esc focuses the sent list. Use ↑↓ and Enter for details, `n` to compose, `r` to add instructions, `c` to cancel or `t` to retry a failed or cancelled request.

## Workflows and plans

Task mail checks the selected directory for project guidance, manifests, test directories and CI configuration. For Node.js projects it also lists common check script names. The operator inspects relevant files and adapts or combines Poteto playbooks. Use `/poteto-mode` in chat for the same analysis.

For example, a bug fix starts with a reproduction and ends with a regression check. Performance work starts with a baseline. To request a plan alone, write “Plan only. Do not change the code.”

Open **Tasks** to see the workflow and acceptance checks on the root task. Phases can have owners and prerequisites. The operator can save larger plans as Markdown outside the checkout. Expect a recommendation and a question when a choice affects scope or acceptance.

Reports follow your language preference or the language of your latest substantive request. The operator can report milestones and blockers at any time. After at least 24 tool calls and two minutes without a public update, the operator gets a reminder. It can skip the update if nothing significant changed.

## Track progress

The web workspace opens in **Inbox** with one thread per task that has received mail. Until the first incoming message, find your request in **Sent** or **Board**. The badge counts unread messages. **Sent** sorts threads by your latest outgoing message. **Progress** shows your original request, public operator reports and correspondence. Each snapshot includes up to 50 reports. Load older reports at the top of the thread. The browser remembers your last tab per task for the current session. Select **Reply** to continue the thread or **Timeline** to inspect tool calls and worker messages. **Board** stacks the status groups vertically.

Submission opens a task conversation. Reopen its `[Kanban]` entry from the session list or `/resume`. Keys `1`–`6` switch between conversation, timeline, agents, tasks, file edits and checks. Use `PgUp` for earlier activity and `f` to toggle following. History includes public messages and tool summaries. Changes show recorded editing tools, and checks are inferred from test and build commands. The web Git panel shows workspace diffs that may include unrelated changes.

## Reply or queue instructions

A reply interrupts the current run and queues the updated request. To let the run finish, press `s` in the details or select the supplement checkbox in the browser. You can queue one supplement at a time.

Tab switches to **Inbox**. Only questions, requests for assistance and reviewed deliveries appear there. Press `r` to answer a form or write a reply. Replying to a delivery continues the same thread. Esc backs out. Work continues while the board is closed. After exiting LMTP, restore the original branch in the target directory and reopen the board to resume.

## Worker failures

Kanban workers use the role model you configured, then the Subagents default, then the operator model if neither is set. The operator cannot override this choice. Unless explicitly marked `optional`, a failed worker stops the job and sends an Assistance message with the model and error. Check the cause and press `t` in the details to retry. Kanban never switches providers or models on failure.
