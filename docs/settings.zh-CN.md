# 配置与排障

[English](settings.md) · 简体中文 · [lmtp](../README.zh-CN.md)

打开 `/settings` 选择 lmtp 分组，或直接运行 `/lmtp-settings`。使用方向键和回车键操作。多数选项即时保存，在供应商或 Hindsight 编辑页按 Esc 会放弃当前草稿。

## 模型与供应商

1. 使用内置供应商时，运行 `/login`。添加自定义供应商时，进入 **Models & Providers → Custom providers → Add provider**，输入唯一的供应商 ID。
2. 自定义供应商可选 `openai-completions`、`openai-responses` 或 `anthropic-messages`。填写服务地址和所需密钥。修改地址会清空草稿中的密钥。
3. 选择 **Fetch models** 获取模型列表，或用 **Add model manually** 手动添加。核对上下文窗口、输出上限、推理及图片能力，依次选择 **Apply to draft** 和 **Save provider**。
4. 在 **Models & Providers** 使用 **Test model** 发送简短请求。用 **Main model** 和 **Effort** 设置对话模型和推理等级，也可以使用 `/model` 和 `/thinking`。

模型以 `provider/model-id` 显示。搜索、子代理和[记忆](memory.zh-CN.md)可分别选择模型。测试和后台任务可能产生模型费用。

## 联网搜索

**Web Search → Enabled** 同时控制 `web_search` 和 `web_fetch`。默认的 **Engine only** 模式直接使用所选引擎。

| 引擎 | 配置 |
| --- | --- |
| 内置 SearXNG（默认） | 留空 SearXNG 地址。在 Linux 或 WSL 中安装 Python 3.12+，并准备 uv 或 venv 与 pip。 |
| 自定义 SearXNG | 填写服务地址，如 `http://localhost:8888/`，在服务端启用 JSON 输出。 |
| Brave | 将 **Fallback** 切换为 Brave，填写 Brave Search API 密钥。 |

**Test engine** 单独测试引擎。首次使用或测试内置引擎时，lmtp 从 GitHub 下载固定版本的 SearXNG，校验 SHA-256 并安装依赖。该本地服务可能将查询转发给 Bing、Yahoo、360 搜索、Yandex、Startpage 和 Mojeek。启动失败时查看 lmtp 数据目录中的 `searxng/service.log`。

要优先使用模型，请设置 **Search model**。切换模型后需重新选择 **Effort**。用 **Test search** 测试整个流程。请求失败、超时或回答没有 HTTP(S) 链接时，系统会改用引擎。请核实返回的链接。

`web_fetch` 直连公开的 HTTP(S) 页面，不经过搜索引擎和代理。它限制重定向次数与响应大小，并拒绝私网地址。

## 子代理与代码索引

用 `/subagents` 查看当前会话的子代理、任务、模型、压缩阈值和进度，向代理发送消息或关闭代理。选择 **Defaults and role overrides** 管理默认值和角色。启用记忆并配置模型后，托管工作树中的子代理可以检索和保存隔离的记忆。其他子代理可把发现发给主代理保存。

**Subagents** 默认提供 8 个名额，可设置为 1–64。子代理默认继承主模型，切换子代理模型会将推理等级重置为 **inherit**。子代理能编辑相同的文件，分派任务时请避免重叠。关闭创建功能后，已有子代理仍可使用。

主代理使用 `spawn_agent`、`send_message`、`list_agents`、`wait_agent` 和 `close_agent` 管理任务。请让主代理关闭已完成的子代理以释放名额。子代理不能继续创建子代理。

### 角色和执行模式

在 **Subagents → Role overrides** 配置各角色的模型、推理等级和执行模式。模型与推理等级依次取调用参数、角色配置、全局子代理配置和主代理。指定不可用的模型或推理等级会报错。继承的等级不可用时改用模型支持的最低等级，并在启动结果中说明。

- `general` 和 `worker` 默认使用 **Default isolation**，初始为 `shared`，直接操作当前目录。
- `architect`、`reviewer` 和 `researcher` 默认 `readonly`，只提供 read、grep、find、ls 和 send_message。只读角色不能通过调用参数切换到可写模式。
- `verifier` 默认 `worktree`。从 HEAD 或 `base_ref` 指定的提交创建独立工作树，排除未提交的变更。要验证本地修改，请明确选择共享模式或先提供包含修改的提交。工作树共享 Git 仓库和系统权限，依赖不会自动安装。

在 `$LMTP_HOME/agents/auditor.json` 写入 `{"isolation":"readonly","prompt":"检查错误处理"}` 可新增 auditor 角色。可选字段还有 `model`（供应商/模型）和 `effort`。设置界面的覆盖项优先于角色文件。主代理通过 `list_roles` 查看可用角色和模型，向 `spawn_agent` 传入 `role`、`isolation` 或 `task_id`。

### 任务和恢复

`/tasks` 显示当前会话任务。**Task progress** 控制进度组件。主代理用 `task_create`、`task_update`、`task_list`、`task_get` 管理任务、依赖和历史。子代理汇报进度后，主代理验收结果并标记完成。退出时子代理停止。用 `lmtp --continue` 或 `/resume` 恢复原会话，然后明确要求主代理用 `resume_agent` 继续指定代理。需要保留其会话文件和工作树。

`/worktrees` 列出本会话的托管工作树。用 `/worktrees diff agent-1` 查看改动，或让主代理调用 `worktree_diff`。在原工作树干净时执行 `/worktrees apply agent-1`，检查补丁后应用到工作目录，不提交。关闭成功的代理时默认回收没有额外提交和本地文件的工作树，可关闭 **Clean unused worktrees**。失败或有改动的工作树会保留。保存成果并恢复到创建时的干净状态后，可用 `/worktrees clean agent-1` 清理。

任务和代理记录位于 `$LMTP_HOME/tasks/<仓库>/<会话>.sqlite`，对话位于 `subagents/`，工作树位于 `worktrees/`。独立于 pstack 开关。

**Gortex** 需要 Git 工作树和 tar。首次使用时，lmtp 会下载并校验适用于 Linux 或 macOS 的 amd64 或 arm64 版 [Gortex](https://github.com/zzet/gortex)。结果过时时，可查看 **Service and index status** 或选择 **Refresh index**。会话结束后守护进程可能继续运行。

## 本地插件

四个插件默认开启，独立于 pstack。在 `/settings` 选择对应插件并切换 Enabled，重启生效。关闭插件不会删除数据。`LMTP_HOME` 默认为 `~/.lmtp`。

### AskUser

主代理可以用 `ask_user` 批量提问并继续其他工作。用方向键选项、空格多选、Enter 进入下一题，复核后再按 Enter 提交。Other 支持自填，Ctrl+B 回到上题。Esc 收起后可用 `/questions` 重新打开。未提交的草稿会重置，待答问题保留。推荐项需要明确选择。

模型可用 `list_questions` 和 `wait_for_answer` 查看或等待答案。传入 `task_id` 可让主代理任务进入 `waiting_input`，传入 `agent_id` 可将答案转给活动子代理。子代理通过主代理转问。非 TUI 模式不自动作答。请勿用问卷传递密钥或代替操作授权。

### Loop

在终端执行 `/loop 10m 检查测试状态，全部通过后结束`。首次空闲时运行，间隔支持 s、m、h、d，最短 10 秒。运行时会调用模型，可能产生费用。用 `/loop list` 查看 ID，再用 `/loop pause loop-1`、`/loop resume loop-1` 或 `/loop cancel loop-1` 管理。暂停与取消阻止后续触发，不中断正在执行的操作。

模型可用 `loop_create` 设置 `until` 和 `max_runs`。模型负责验证结束条件并调用 `loop_complete`。忙碌时合并重复触发，循环有待答问题时暂停推进。连续三次模型错误后暂停。退出或切换会话时停止，重新打开原会话后手动继续，不补跑。问卷答案和循环提示词按会话保存在 `sessions/<仓库>/<会话>.sqlite`，内容可读。

### TeamKit

`/control-cli`、`/control-ui` 和 `/deslop` 提供终端操作、浏览器验证和代码清理指引。首次使用与 pstack 共用 `plugins/cache/` 下校验过的 GitHub 归档，适配副本位于 `plugins/team-kit/`。需要 tar，验证工具优先使用本机已有依赖。用 `node "$LMTP_TEAM_KIT/control-ui.mjs" http://127.0.0.1:3000 /path/to/chromium` 在 lmtp 的 Shell 中采集本地网页的 PNG 和辅助功能树。临时浏览器配置在结束后清理，证据保存在 `$LMTP_WORKSPACE/artifacts/`。

### Skill Creator

`/create-skill 为当前应用创建一个表单验证技能` 会指导模型使用 `save_skill`。默认写入 `$LMTP_WORKSPACE/skills/<名称>/`，明确指定全局时写入 `$LMTP_HOME/agent/skills/`。用 `/skills-list`、`/skill-check <名称> [--global]` 和 `/skill:<名称>` 列出、校验和运行技能。创建后可立即按名称调用，`/reload` 刷新菜单。

更新前用 `check_skill` 取得当前版本。工具会校验名称、描述、相对链接及文件边界，保留未指定的文件，并将旧版本备份到 `plugins/skill-creator/backups/`。原 `pstack/workspaces/<id>/skills/` 下无重名项自动迁移，重名的原文件保留在旧位置。

## pstack

[pstack 0.15.51](https://github.com/cursor/plugins/tree/3f7f415a493a0d5d42c8a178469f0146e8e7f6a1/pstack) 默认开启。在 `/settings` 中切换 **pstack → Enabled**，重启 lmtp 后生效。关闭后保留文件并停止加载 pstack 命令。开启 Skill Creator 时仍可使用仓库专属技能。已有聊天记录不变。

- 用 `/poteto-mode <任务>` 启用工作流程，也可单独调用 `/architect`、`/swarm`、`/create-verification-skill`、`/setup-benny` 等技能。打印模式示例为 `lmtp -p '/poteto-mode 解释这个仓库'`。
- 首次调用时，lmtp 从 GitHub 下载固定版本的归档，校验 SHA-256 后使用 tar 将 pstack 解压到 `$LMTP_HOME/pstack/`。其中包含技能、代理指引、脚本、参考资料、Benny 模板和 MIT 许可证。
- 委派任务沿用 **Subagents** 的并发限制，各角色可以单独配置模型和推理等级。lmtp 不提供 Cursor 云服务和自动调度。Benny 流程需要手动运行，并依赖相应的外部集成。
- 生成的技能、验证记录和配置统一放在 `$LMTP_PSTACK`。lmtp 将其设为 `$LMTP_HOME/workspaces/<id>`。同一仓库的工作树共享此目录，非 Git 项目按工作目录隔离。将技能保存到其中的 `skills/<名称>/SKILL.md`，执行 `/reload` 后可用 `/skill:<名称>` 调用。适配层会拦截 write 和 edit 工具向项目内常见插件路径写入的请求，Shell 命令仍拥有当前用户的文件权限。

## 上下文压缩

默认使用 [Bili](https://github.com/ranxianglei/billion-context)。用 `/context status` 查看当前模型、引擎、阈值和来源。`/context pi` 和 `/context billion` 切换引擎。设置更改需重启，插件加载失败时回退 Pi。

在 **Settings → Context Compression** 中修改默认阈值，或选择 **Add model override** 给指定模型设置百分比（1–90%，默认 30%）或固定 token 数（正整数）。选择 **Restore default** 恢复继承。主代理与子代理均按各自的模型匹配。旧配置中的 `compressionPercent` 会自动读取。以下配置让指定模型在 20 万 token 时触发压缩提醒。实际用量可能超过阈值，供应商的窗口限制仍然有效。

```json
{
  "compression": {
    "default": { "type": "percent", "value": 30 },
    "models": { "provider/model-id": { "type": "tokens", "value": 200000 } }
  }
}
```

## 数据与凭据

默认数据目录为 `~/.lmtp`。如需独立配置，请在启动前将 `LMTP_HOME` 设为 Git 工作树之外的固定路径。相对路径会按启动目录解析。

```sh
LMTP_HOME="$HOME/.lmtp-work" lmtp
```

- `config.json` 保存工具设置和已填写的 Brave 密钥。`agent/` 保存供应商凭据、模型、会话、技能和扩展。界面会遮罩密钥，仍需保护磁盘上的文件。
- `projects/` 按工作目录隔离 Pi 设置。`repositories/` 保存仓库记忆开关、审计和提炼进度。`hindsight/` 存放记忆数据。

**找不到凭据或 Git 身份？** lmtp 会重定向 HOME、XDG 和临时目录，并清除许多继承的供应商环境变量。请使用 `/login` 或供应商编辑页。Shell 命令使用独立的主目录，可能需要单独配置 Git 身份。这些设置不会限制文件访问权限。

**项目指令未生效？** lmtp 关闭了上下文文件和技能的自动发现，包括 AGENTS.md 和 CLAUDE.md，并显式加载 `agent/skills/` 下的技能。需要时请让代理读取项目指令。

**会话或启动参数被拒绝？** 请给 `--session` 或 `--fork` 传入会话 ID。外部会话路径及 `--agent-dir`、`--session-dir`、`--api-key` 参数会被拒绝。可用 `--continue` 或 `--resume` 恢复会话，用 `-p` 执行单次提问。

## 代理与 WSL

在 Windows 和 WSL 上，lmtp 优先读取 Windows 用户的手动代理设置，其次读取 `HTTP_PROXY`、`HTTPS_PROXY` 和 `NO_PROXY`（也支持小写），并将回环地址加入直连列表。修改后请重启。设置 `NODE_USE_ENV_PROXY=0` 可关闭 lmtp 的自动代理配置。子进程仍可能读取代理环境变量。

暂不支持 PAC 脚本。请确认 WSL 能访问 Windows 代理地址。WSL 交互会话使用 ANSI 调色板，以免终端颜色查询的回包进入输入框。
