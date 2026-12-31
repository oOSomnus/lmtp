# Agent questions

A user can dismiss an incoming form and resume it without losing the pending question.

## Sub-features

- `question-open` displays the live question.
- `question-resume` restores the form and submits three answers.

## How to get to it (user POV)

Type `ask-probe` in chat. The form opens automatically. Press Esc and use `/questions` to reopen it.

## Driving it with the PTY

Preconditions: Run `.agents/skills/verify-lmtp/verify drive` with AskUser available.

- **Open.** Confirm the mock receives independent work while the question is pending. Look for `选择数据库` in the terminal.
- **Resume.** After reopening, choose Postgres with Down and Enter. Select A and B with Space, Down, Space and Enter. Type `ok` and press Enter twice.
- **Confirm.** The answers event must show Postgres, both A and B and the custom text ok in the provider's received answers.

## Gotchas

Esc hides this form. A visible question without the returned answers is incomplete. These prompts depend on the offline provider.
