# Branch memory

English · [简体中文](memory.zh-CN.md) · [lmtp](../README.md)

Each local repository uses one [Hindsight](https://hindsight.ai/oss/developer/observations) bank. Agents read their branch, inherited experience and shared repository knowledge. New notes stay on the current branch. Ask the agent to handle branch operations and use `/memory` to inspect or manage stored knowledge.

**Before enabling memory**, decide which provider may receive project data. The memory model can process notes and, during promotion, excerpts from committed files. Remote embedding services also receive text. Avoid storing secrets. Model calls may incur charges.

## Repository memory manager

After configuring Hindsight, run `/memory` on a named branch. Stored data remains manageable with automatic memory disabled. An asterisk marks the current branch. Deleted local branches appear as `[deleted]`.

First startup may download local models. Press Esc to leave the loading screen while startup continues in the background. Use `/memory status` or **Settings → Memory → Status** to check progress and document counts.

Use arrows to navigate, Enter for documents, evidence and jobs, `g` for shared memory, `/` to filter, `s` to sort and `r` to refresh. Space toggles a branch and `a` toggles all visible branches. Filtering keeps selections. With no selection, actions apply to the highlighted row.

- `p` promotes against committed evidence on each branch without checking it out. Deleted branches are skipped.
- `d` submits a separate consolidation job for each branch.
- `x` removes branch references and promotion progress. Segments used elsewhere, global knowledge, Git branches and sessions survive.

Check all branches and pending counts at confirmation. Esc cancels remaining branches during execution. Completed actions stay in effect.

## Enable memory

1. Install `python3` and `uv`. The launcher uses uv to create a Python 3.12 environment. Allow network access and disk space for dependencies and local models.
2. Start lmtp on a named Git branch. In `/settings` → **Memory → Hindsight**, select a Pi **Model** with tool calling and structured output. Choose **Effort**. **Test model** checks for a valid JSON response.
3. Choose **Embeddings** before initializing the database. The default is local ONNX. For remote embeddings, select an OpenAI-compatible provider and supply an embedding model ID. Chat access alone may be insufficient. Changing embeddings later requires database migration. **Reranker** supports a local model or reciprocal rank fusion (`rrf`).
4. Select **Save**, run `/memory on`, then `/memory status` to check the branch and document counts. Use `/memory off` to disable memory while preserving data.

## Automatic inheritance and promotion

With memory enabled, lmtp checks Git refs and reflogs around the main agent’s shell calls. New local branches inherit identifiable snapshots. A verified fast-forward or two-parent merge imports experience and submits only newly inherited notes for model review. Review may incur charges. No new notes means no review.

Unresolved conflicts, ambiguous sources, squash merges and commands run in another terminal do not trigger this workflow. Ask the agent to import and review experience explicitly in those cases.

## Ask the agent

- “Create an auth branch and bring our experience along.” The agent can create and switch Git branches directly. Both branches retain earlier notes and write to separate new segments. Later notes stay isolated.
- “I made this branch myself. Inherit the auth snapshot from that point.” The agent can list and select sealed snapshots. Git cannot reconstruct earlier notes. If no snapshot exists, explicitly choose whether to inherit present-day experience.
- “I merged the code externally. Bring in auth's experience and promote the durable lessons.” A memory merge adds references to existing segments without running Git merge. Promotion reviews committed evidence on the target branch. Only supported lessons approved by the model with a score of at least 3/5 enter global memory. Original notes survive. Rejected documents also count as processed.
- “Has another branch encountered this issue?” The main agent can search other branches explicitly. Automatic recall returns up to five results and explicit search up to ten. Check remembered claims against current code.

Include repository-relative evidence paths when saving facts. Promotion reads up to the first 3,000 characters of each linked file. Resume an interrupted batch at the same commit. Inspect evidence and audits in branch details.

## Sharing boundaries

Worktrees sharing a Git common directory share the index. Independent clones have separate storage. Moving a repository changes its local identity. External Git operations do not automatically merge or promote memory. Observed branch deletions archive the old identity. Deleting and recreating the same name between checks can go undetected. Switching branches keeps the current conversation.

Managed worktrees use isolated segments. A task based on the current HEAD inherits a branch snapshot. Other starting points see only task and global knowledge. Applying a patch offers to bring back experience. Ordinary detached HEADs have no branch memory.

Use **Settings → Dreaming** to configure automatic consolidation or consolidate branch and global knowledge manually. Consolidation respects segment boundaries. Sealed facts can still produce new summaries. Job status covers the whole repository. Initial startup can download models. See `hindsight/logs/server.log` for troubleshooting. Old multi-bank data is not imported automatically.
