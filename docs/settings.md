# Settings and troubleshooting

English · [简体中文](settings.zh-CN.md) · [lmtp](../README.md)

Open `/settings` and select the lmtp group, or run `/lmtp-settings` directly. Use the arrow keys and Enter. Most choices save immediately. Esc discards an open provider or Hindsight draft.

## Models & Providers

1. For a built-in provider, run `/login`. For a custom one, open **Models & Providers → Custom providers → Add provider** and choose a unique ID.
2. For a custom provider, select `openai-completions`, `openai-responses` or `anthropic-messages`. Enter the base URL and any required API key. Changing the URL clears the draft key.
3. Choose **Fetch models** or **Add model manually**. Check the context window, output limit, reasoning and image support. Select **Apply to draft**, then **Save provider**.
4. Under **Models & Providers**, use **Test model** to send a short request. Choose **Main model** and **Effort** for chat. You can also use `/model` and `/thinking`.

Model IDs appear as `provider/model-id`. Search, subagents and [memory](memory.md) have separate model selectors. Tests and background tasks can incur provider charges.

## Web Search

**Web Search → Enabled** controls both `web_search` and `web_fetch`. The default **Engine only** sends searches directly to the selected engine.

| Engine | Setup |
| --- | --- |
| Built-in SearXNG (default) | Leave the SearXNG URL empty. Use Linux or WSL with Python 3.12+ and uv, or venv and pip. |
| Custom SearXNG | Enter a base URL such as `http://localhost:8888/`. Enable JSON output on the server. |
| Brave | Switch **Fallback** to Brave and enter a Brave Search API key. |

**Test engine** runs the engine alone. The first built-in search or test downloads a pinned SearXNG archive from GitHub, verifies its SHA-256 checksum and installs dependencies. The local service can forward queries to Bing, Yahoo, 360 Search, Yandex, Startpage and Mojeek. If startup fails, inspect `searxng/service.log` under the lmtp data directory.

To try a model first, set **Search model** and select **Effort** again after changing models. **Test search** exercises the full route. A failed request, timeout or answer without an HTTP(S) URL triggers the engine. Check the returned links yourself.

`web_fetch` reads public HTTP(S) pages directly, bypassing the search engine and proxy. It limits redirects and response size and rejects private network addresses.

## Subagents and code indexing

Use `/subagents` to inspect workers, tasks, models, thresholds and progress, send messages or close a worker. Open **Defaults and role overrides** to configure workers. Managed worktree workers can recall and save isolated memories when configured. Other workers can send findings to the parent to save.

**Subagents** defaults to eight slots (range 1–64). Workers inherit the main model unless you choose another. Changing the worker model resets effort to **inherit**. Workers can edit the same files, so assign separate tasks. Disabling creation leaves existing workers available.

The agent uses `spawn_agent`, `send_message`, `list_agents`, `wait_agent` and `close_agent`. Ask it to close finished workers to free slots. Workers cannot spawn more agents.

### Roles and isolation

Use **Subagents → Role overrides** to set the model, effort and isolation per role. Model and effort resolve from call arguments, role, global subagent settings, then the parent. Unavailable models and explicit unsupported effort levels fail. An unsupported inherited level selects the lowest supported level and reports it.

- `general` and `worker` follow **Default isolation**, initially `shared`. They work in the current directory.
- `architect`, `reviewer` and `researcher` default to `readonly`. They can only use read, grep, find, ls and send_message. A call cannot override a read-only role with writable access.
- `verifier` defaults to `worktree`. A detached checkout starts at HEAD or the commit named by `base_ref`. Local changes are excluded. To verify local edits, explicitly choose shared mode or supply a commit containing the edits. Worktrees share Git metadata and OS permissions. Dependencies are not installed automatically.

Create `$LMTP_HOME/agents/auditor.json` containing `{"isolation":"readonly","prompt":"Review error handling"}` to add an auditor. Optional fields include `model` (provider/model) and `effort`. Settings overrides take precedence over role files. The parent can inspect roles and models with `list_roles` and pass `role`, `isolation` or `task_id` to `spawn_agent`.

### Tasks and recovery

Use `/tasks` to see session tasks. **Task progress** controls the widget. The parent manages dependencies and history with `task_create`, `task_update`, `task_list` and `task_get`. Workers report progress and the parent reviews results before marking tasks complete. Workers stop on exit. Reopen the original session with `lmtp --continue` or `/resume` and explicitly ask the parent to use `resume_agent` with an agent ID. Keep its transcript and worktree available.

`/worktrees` lists managed checkouts for this session. Inspect changes with `/worktrees diff agent-1` or ask the parent to use `worktree_diff`. With a clean original checkout, `/worktrees apply agent-1` checks and applies the patch without committing. Closing successful workers removes clean, unchanged checkouts unless **Clean unused worktrees** is off. Failed or modified trees stay on disk. After preserving the result and returning the checkout to its clean starting state, use `/worktrees clean agent-1`.

Task and worker records live in `$LMTP_HOME/tasks/<repo>/<session>.sqlite`, transcripts in `subagents/` and checkouts in `worktrees/`. These features work with pstack disabled.

**Gortex** requires a Git worktree and tar. On first use, lmtp downloads and checks a [Gortex](https://github.com/zzet/gortex) binary for Linux or macOS on amd64 or arm64. Check **Service and index status** or choose **Refresh index** if results are stale. The daemon can outlive a session.

## Local plugins

Each plugin is enabled by default and works independently of pstack. Toggle **Enabled** in its `/settings` group and restart. Disabling a plugin retains its data. Paths are relative to `LMTP_HOME`, normally `~/.lmtp`.

### AskUser

The parent can call `ask_user` and continue independent work. Use arrows to navigate, Space to toggle multiple choices, Enter to advance and Enter again to submit the review. Other accepts free text. Ctrl+B goes back. Esc hides the form and resets draft answers. Reopen outstanding questions with `/questions`. Recommendations require an explicit choice.

Agents can use `list_questions` or `wait_for_answer`. Pass `task_id` to mark a parent task as `waiting_input`, or `agent_id` to route an answer to an active worker through the parent. Noninteractive modes never select answers. Keep credentials and permission decisions out of questionnaires.

### Loop

Try `/loop 10m Check tests until all pass`. The first check runs when idle. Use s, m, h or d with a minimum of 10 seconds. Checks use model calls and can incur charges. Use `/loop list`, `/loop pause loop-1`, `/loop resume loop-1` and `/loop cancel loop-1`. Pause and cancel prevent future checks and leave running operations alone.

Models can set `until` and `max_runs` with `loop_create`. The model verifies the condition and calls `loop_complete`. Busy ticks coalesce. Pending questions suspend the associated loop. Three consecutive model errors pause it. On exit or session switch, checks stop. Resume manually in the original session, without replaying missed runs. Answers and prompts are readable in `sessions/<repo>/<session>.sqlite`.

### TeamKit

Use `/control-cli`, `/control-ui` and `/deslop` for terminal, browser and cleanup guidance. TeamKit shares the verified GitHub archive in `plugins/cache/` with pstack. Adapted copies live in `plugins/team-kit/`. Installation requires tar. Reuse existing local testing tools. From lmtp’s shell, run `node "$LMTP_TEAM_KIT/control-ui.mjs" http://127.0.0.1:3000 /path/to/chromium` to capture a loopback page. The browser uses a disposable profile. PNG and accessibility evidence stays in `$LMTP_WORKSPACE/artifacts/`.

### Skill Creator

Try `/create-skill Create a form verification skill for this app`. The model uses `save_skill`, targeting `$LMTP_WORKSPACE/skills/<name>/` by default or `$LMTP_HOME/agent/skills/` for explicit global requests. List with `/skills-list`, validate with `/skill-check <name> [--global]` and run immediately with `/skill:<name>`. Use `/reload` to refresh menus.

Use `check_skill` for the current revision before updating. The tool validates names, descriptions, relative links and file boundaries, preserves unlisted files, and backs up previous versions in `plugins/skill-creator/backups/`. Nonconflicting skills migrate from `pstack/workspaces/<id>/skills/`. Conflicts leave the original at its old path.

## pstack

[pstack 0.15.51](https://github.com/cursor/plugins/tree/3f7f415a493a0d5d42c8a178469f0146e8e7f6a1/pstack) is enabled by default. Toggle **pstack → Enabled** in `/settings` and restart lmtp. Disabling it keeps the files and removes pstack commands. Workspace skills remain available when Skill Creator is enabled. Existing chat history stays intact.

- Run `/poteto-mode <task>` to use the playbooks. You can also call individual skills such as `/architect`, `/swarm`, `/create-verification-skill` and `/setup-benny`. Print mode accepts `lmtp -p '/poteto-mode explain this repository'`.
- On first use lmtp downloads a pinned GitHub archive, verifies SHA-256 and extracts pstack with tar under `$LMTP_HOME/pstack/`. The package includes the skills, agent briefs, scripts, references, Benny templates and MIT license.
- lmtp routes delegation through **Subagents**. Roles can override model and effort within the shared concurrency limit. Cursor cloud services and scheduling are unavailable. Run Benny workflows manually with the required integrations.
- Generated skills, evidence and configuration belong under `$LMTP_PSTACK`, which lmtp sets to `$LMTP_HOME/workspaces/<id>`. Git worktrees of one repository share this directory. Outside Git, each working directory gets its own. Save skills at `skills/<name>/SKILL.md`, then use `/reload` and `/skill:<name>`. The adapter guards common plugin paths in write and edit calls. Shell commands still have normal filesystem access.

## Context Compression

[Bili](https://github.com/ranxianglei/billion-context) is the default. Check the running model, engine, threshold and source with `/context status`. Switch with `/context pi` or `/context billion`. Restart after changes. Plugin load failures fall back to Pi.

Under **Settings → Context Compression**, set a default or choose **Add model override**. Choose a percentage (1–90%, default 30%) or a positive token count. **Restore default** removes an override. Workers use their own model’s rule. Legacy `compressionPercent` values are read automatically. This example prompts for compression at 200,000 tokens for one model. Usage can exceed the threshold and provider limits still apply.

```json
{
  "compression": {
    "default": { "type": "percent", "value": 30 },
    "models": { "provider/model-id": { "type": "tokens", "value": 200000 } }
  }
}
```

## Data and credentials

The default data directory is `~/.lmtp`. For a separate profile, set `LMTP_HOME` to a stable path outside Git worktrees before launching. Relative paths resolve from the launch directory.

```sh
LMTP_HOME="$HOME/.lmtp-work" lmtp
```

- `config.json` stores tool preferences and any Brave key. `agent/` holds provider credentials, models, sessions, skills and extensions. Keep these files private even when keys appear masked in the UI.
- `projects/` separates Pi settings by working directory. `repositories/` tracks repository memory preferences, audits and promotion progress. `hindsight/` stores memory data.

**Missing credentials or Git identity?** lmtp redirects HOME, XDG and temporary storage and removes many inherited provider variables. Use `/login` or the provider editor. Shell commands see a private home and may need their own Git configuration. This isolation does not restrict filesystem access.

**Missing project instructions?** lmtp disables automatic context-file and skill discovery, including AGENTS.md and CLAUDE.md. It explicitly loads skills from `agent/skills/`. Ask the agent to read project instructions when needed.

**Session or startup flags rejected?** Use a session ID with `--session` or `--fork`. External session paths and the `--agent-dir`, `--session-dir` and `--api-key` flags are blocked. Use `--continue` or `--resume` for existing sessions and `-p` for a single prompt.

## Proxy and WSL

On Windows and WSL, lmtp first checks the Windows user's manual proxy. Otherwise it reads `HTTP_PROXY`, `HTTPS_PROXY` and `NO_PROXY` (lowercase also works). It adds loopback addresses to the bypass list. Restart after changes. Set `NODE_USE_ENV_PROXY=0` to disable lmtp's automatic proxy setup. Child processes may still read proxy variables.

PAC scripts are unsupported. Check that WSL can reach the Windows proxy address. WSL interactive sessions use the ANSI palette to avoid terminal color replies appearing in the prompt.
