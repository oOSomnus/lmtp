import assert from "node:assert/strict";
import test from "node:test";
import { renderSession } from "./__fixtures__/agent-session-harness.mjs";
import { lmtpCommandTarget } from "../lib/lmtp-command.ts";

test("bare management commands map to their workbench panels", () => {
  assert.deepEqual(lmtpCommandTarget("memory", ""), { tab: "memory" });
  assert.deepEqual(lmtpCommandTarget("lmtp-settings", ""), { tab: "settings", group: "plugins" });
  assert.deepEqual(lmtpCommandTarget("subagents", ""), { tab: "agents" });
  assert.deepEqual(lmtpCommandTarget("tasks", ""), { tab: "tasks" });
  assert.deepEqual(lmtpCommandTarget("questions", ""), { tab: "questions" });
  assert.deepEqual(lmtpCommandTarget("loop", ""), { tab: "loops" });
  assert.deepEqual(lmtpCommandTarget("worktrees", ""), { tab: "git" });
  assert.deepEqual(lmtpCommandTarget("poteto-kanban", ""), { tab: "board" });
  assert.deepEqual(lmtpCommandTarget("context", ""), { tab: "settings", group: "context" });
});

test("management commands with arguments keep native semantics", () => {
  assert.equal(lmtpCommandTarget("memory", "clear"), null);
  assert.equal(lmtpCommandTarget("tasks", "add a task"), null);
  assert.equal(lmtpCommandTarget("loop", "1h check"), null);
  assert.equal(lmtpCommandTarget("worktrees", "diff agent-1"), null);
  assert.equal(lmtpCommandTarget("context", "billion"), null);
});

test("a bare management command opens its panel without creating a session or a request", async (t) => {
  const opened = [];
  const { hook, step, commands, notices, teardown } = await renderSession(t, {
    props: { onOpenLmtp: (tab, group) => opened.push([tab, group]) },
  });
  const run = async (text) => {
    const result = await hook.result.handleBuiltinSlashCommand(text);
    await step();
    return result;
  };
  assert.deepEqual(await run("/memory"), { handled: true, action: "openLmtp" });
  assert.deepEqual(await run("/context"), { handled: true, action: "openLmtp" });
  assert.deepEqual(await run("/poteto-kanban"), { handled: true, action: "openLmtp" });
  assert.deepEqual(opened, [
    ["memory", undefined],
    ["settings", "context"],
    ["board", undefined],
  ]);
  assert.deepEqual(commands(), []);
  assert.deepEqual(notices(), []);
  await teardown();
});

test("without a workbench handler, bare management commands stay native", async (t) => {
  const { hook, step, commands, teardown } = await renderSession(t);
  const result = await hook.result.handleBuiltinSlashCommand("/memory");
  await step();
  assert.deepEqual(result, { handled: false });
  assert.deepEqual(commands(), []);
  await teardown();
});
