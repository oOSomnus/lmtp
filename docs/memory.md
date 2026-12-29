# Branch memory

English · [简体中文](memory.zh-CN.md) · [lmtp](../README.md)

[Hindsight](https://hindsight.ai/oss/developer/observations) stores knowledge in two collections called banks. Agents save to the current branch and read from both the branch and a shared repository bank. Only an explicit `/memory promote` or **Promote branch** action shares branch knowledge. Git merges and pushes leave these local banks unchanged.

**Before enabling memory**, decide which provider may receive project data. The memory model can process notes and, during promotion, excerpts from committed files. Remote embedding services also receive text. Avoid storing secrets. Model calls may incur charges.

## Repository memory manager

After configuring Hindsight, run `/memory` on a named branch. Stored data remains manageable with automatic memory disabled. An asterisk marks the current branch. Deleted local branches appear as `[deleted]`. Unverified historical banks are excluded.

First startup may download local models. Press Esc to leave the loading screen while startup continues in the background. Use `/memory status` or **Settings → Memory → Status** to check progress and document counts.

Use arrows to navigate, Enter for documents, evidence and jobs, `g` for shared memory, `/` to filter, `s` to sort and `r` to refresh. Space toggles a branch and `a` toggles all visible branches. Filtering keeps selections. With no selection, actions apply to the highlighted row.

- `p` promotes against committed evidence on each branch without checking it out. Deleted branches are skipped.
- `d` submits a separate consolidation job for each branch.
- `x` permanently deletes selected branch memories and promotion progress. Shared memory, Git branches and sessions survive.

Check all branches and pending counts at confirmation. Esc cancels remaining branches during execution. Completed actions stay in effect.

## Enable memory

1. Install `python3` and `uv`. The launcher uses uv to create a Python 3.12 environment. Allow network access and disk space for dependencies and local models.
2. Start lmtp on a named Git branch. In `/settings` → **Memory → Hindsight**, select a Pi **Model** with tool calling and structured output. Choose **Effort**. **Test model** checks for a valid JSON response.
3. Choose **Embeddings** before initializing the database. The default is local ONNX. For remote embeddings, select an OpenAI-compatible provider and supply an embedding model ID. Chat access alone may be insufficient. Changing embeddings later requires database migration. **Reranker** supports a local model or reciprocal rank fusion (`rrf`).
4. Select **Save**, run `/memory on`, then `/memory status` to check the branch and document counts. Use `/memory off` to disable memory while preserving data.

## What is shared?

| Scope | Data |
| --- | --- |
| One `LMTP_HOME` | Memory model, embeddings and reranker. Changing the main chat model leaves these choices intact. |
| One Git repository | Memory and automatic consolidation switches, plus the shared bank called `global`. Linked worktrees share the same Git common directory. Separate clones have independent banks. |
| One branch name | Branch bank and promotion progress. Reusing the name reopens earlier notes. |

Repository identity uses the real path of the Git common directory. Moving it can change which banks appear. Memory is unavailable on detached HEAD. After switching branches, use `/new` to start without the previous chat text.

## Save and retrieve

Ask the agent to save a durable fact with a repository-relative evidence path, for example “Remember that tool defaults are defined in src/home.ts.” The agent uses `memory_save` for branch notes, `memory_search` for both banks and `memory_reflect` to reason over each bank separately.

Automatic recall supplies up to five notes. Use `/memory search <query>` for up to ten deduplicated results with sources. Use `/memory branch` or `/memory global` for highlights. Verify recalled claims against the current checkout.

## Share knowledge before deleting a branch

1. Stay on the source branch and commit the files that support the notes. `/memory promote` checks up to the first 3,000 characters of a referenced file at `HEAD`. Uncommitted edits are excluded.
2. Run `/memory promote`. The model reviews all unprocessed branch documents against file evidence and shared knowledge. Sharing requires evidence, approval and a score of at least 3/5. A completed batch requests shared consolidation and leaves branch notes intact.
3. Check `/memory audit` for the latest 20 audit entries. A completed batch marks all its source documents processed, including rejected items. If a saved batch is interrupted, retry at the same commit.

**Optional permanent cleanup.** Run `/memory clear` in an interactive terminal while the source branch is checked out. Check the repository, branch and unprocessed document count before confirming. This deletes branch memory and promotion progress, including unfinished work. It preserves shared knowledge, other branches, chats and audit records. It neither checks merge status nor deletes the Git branch. A changed branch or document list aborts confirmation.

## Consolidation and troubleshooting

- `/dream on` enables automatic consolidation after branch writes. `/dream off` leaves submitted jobs running. Use `/dream` for the current branch, `/dream global` for the shared bank and `/dream status` to inspect both. Consolidation organizes existing facts within a bank.
- If startup fails, inspect `hindsight/logs/server.log` under the [data directory](settings.md). Terminals share a local service with an embedded database. It stops after 30 idle minutes and restarts on demand.
- For a **Legacy** model connection, select and save a Pi model to use its credentials. `/memory import` reads pending and verified records from the current branch's old SQLite database without modifying it.
