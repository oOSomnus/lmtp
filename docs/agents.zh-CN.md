# 子代理、任务与运行时

[English](agents.md) · 简体中文 · [lmtp](../README.zh-CN.md)

用 `/subagents` 查看当前会话的子代理、任务、模型、压缩阈值和进度，向代理发送消息或关闭代理。选择 **Defaults and role overrides** 管理默认值和角色。启用记忆并配置模型后，托管工作树中的子代理可以检索和保存隔离的记忆。其他子代理可把发现发给主代理保存。

**Subagents** 默认提供 8 个名额，可设置为 1–64。子代理默认继承主模型，切换子代理模型会将推理等级重置为 **inherit**。子代理能编辑相同的文件，分派任务时请避免重叠。关闭创建功能后，已有子代理仍可使用。

主代理使用 `spawn_agent`、`send_message`、`list_agents`、`wait_agent` 和 `close_agent` 管理任务。请让主代理关闭已完成的子代理以释放名额。子代理不能继续创建子代理。

## 角色和执行模式

在 **Subagents → Role overrides** 配置各角色的模型、推理等级和执行模式。模型与推理等级依次取调用参数、角色配置、全局子代理配置和主代理。指定不可用的模型或推理等级会报错。继承的等级不可用时改用模型支持的最低等级，并在启动结果中说明。

- `general` 和 `worker` 默认使用 **Default isolation**，初始为 `shared`，直接操作当前目录。
- `architect`、`reviewer` 和 `researcher` 默认 `readonly`，可查看文件并向主代理发消息，启用 Bili 时还可使用上下文工具。只读角色不能通过调用参数切换到可写模式。
- `verifier` 默认使用 `worktree`，从 HEAD 或 `base_ref` 指定的提交创建分离工作树。工作树共享 Git 元数据和系统权限，依赖需按需安装。

在 `$LMTP_HOME/agents/auditor.json` 写入 `{"isolation":"readonly","prompt":"检查错误处理"}` 可新增 auditor 角色。可选字段还有 `model`（供应商/模型）和 `effort`。设置界面的覆盖项优先于角色文件。主代理通过 `list_roles` 查看可用角色和模型，向 `spawn_agent` 传入 `role`、`isolation` 或 `task_id`。

## 验证未提交的修改

新工作树默认不包含本地修改。可选 `shared` 在原目录运行检查。如需隔离验证，请先解决冲突，再通过 `spawn_agent.snapshot_paths` 指定最多 100 个仓库相对文件路径。此功能仅支持 HEAD。文件内容会写入 Git 对象库，请勿选择敏感文件。

子代理的差异以该快照为基准。请手动审查并应用修改，`/worktrees apply` 不接受快照工作树。

## 任务和恢复

`/tasks` 显示当前会话任务。**Task progress** 控制进度组件。主代理用 `task_create`、`task_update`、`task_list`、`task_get` 管理任务、依赖和历史。子代理汇报进度后，主代理验收结果并标记完成。退出时子代理停止。用 `lmtp --continue` 或 `/resume` 恢复原会话，然后明确要求主代理用 `resume_agent` 继续指定代理。需要保留其会话文件和工作树。

`/worktrees` 列出本会话的托管工作树。用 `/worktrees diff agent-1` 查看改动，或让主代理调用 `worktree_diff`。未使用快照且原工作树干净时执行 `/worktrees apply agent-1`，检查补丁后应用到工作目录，不提交。关闭成功的代理时默认回收没有额外提交和本地文件的工作树，可关闭 **Clean unused worktrees**。失败或有改动的工作树会保留。保存成果并恢复到创建时的干净状态后，可用 `/worktrees clean agent-1` 清理。

任务和代理记录位于 `$LMTP_HOME/tasks/<仓库>/<会话>.sqlite`，对话位于 `subagents/`，工作树位于 `worktrees/`。独立于 pstack 开关。

## 共享运行时

终端输入 `/runtime` 或在 Web 打开「任务 → Runtime」，查看最近轮次、子代理、含缓存读取的 token 用量、估算费用和工具结果。模型可通过 `runtime_status` 按证据 ID 查询。读取技能文件只能说明已读。文件元数据用于提示变化，历史命令成功也不能保证当前工作区仍通过检查。

记录运行信息不会额外调用模型。中断后请恢复原会话，检查已有修改再重新执行命令。子代理交付结果后进入 `awaiting_review`。[看板](kanban.zh-CN.md)交付前必须完成或取消标记为 `required` 的任务。

## 每轮限制

在 `$LMTP_HOME/config.json` 的 `runtime` 对象中设置以下选项。每个代理每轮单独计量。

| 选项 | 默认值 | 作用 |
| --- | --- | --- |
| `strategy` | `auto` | 可选 `direct`、`thorough` 或 `parallel`，仅作为策略提示。 |
| `maxCost` | `0` | 美元费用阈值。0 表示关闭。费用在请求返回后统计，可能超过阈值。 |
| `maxSeconds` | `0` | 每轮时间限制，单位为秒。0 表示关闭，最大支持 2,147,483 秒。 |
| `hardLimit` | `false` | 默认仅告警。设为 `true` 后，达到任一阈值时请求中止当前轮次。 |
