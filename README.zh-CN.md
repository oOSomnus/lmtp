# lmtp

[English](README.md) · 简体中文

lmtp 是基于 [Pi](https://github.com/earendil-works/pi) 的终端编程助手，支持联网搜索、追踪代码调用关系和分派子任务。开启记忆后，每个分支单独保存笔记，你可以发起提炼，由模型审核哪些经验适合在仓库内共享。

## 从源码运行

需要 Node.js 24.12 或更高版本、npm 和 Git。以下命令适用于 Unix Shell，主要测试平台为 Linux x64。

```sh
git clone https://github.com/oOSomnus/lmtp.git
cd lmtp
npm ci --ignore-scripts
npm run build
./dist/src/cli.js
```

1. 在 lmtp 中运行 `/login` 登录内置供应商，或[添加自定义供应商](docs/settings.zh-CN.md)。lmtp 使用 `~/.lmtp` 下的独立凭据。
2. 运行 `/model` 选择模型。可以试着问“这个命令行工具在哪里注册扩展？”
3. 运行 `/quit` 退出。要在其他项目中使用 lmtp，请从目标项目目录启动。

如果 PATH 包含 `~/.local/bin`，可在 lmtp 源码目录执行以下命令创建软链接。请保留源码目录和依赖。

```sh
mkdir -p "$HOME/.local/bin"
ln -s "$PWD/dist/src/cli.js" "$HOME/.local/bin/lmtp"
```

## 浏览器工作台

构建后，在可信项目中运行 `lmtp web`。从源码运行时使用 `node dist/src/cli.js web`。浏览器自动打开后，输入终端显示的本次启动密码。服务仅监听本机，默认端口为 30141。

```sh
lmtp web --project /path/to/project --port 30141 --no-open
```

从侧栏切换项目、历史会话和工作树。点击左侧工具栏的看板、子代理、任务、提问、定时检查、记忆、Git 或扩展设置，即可在右侧展开面板。可拖动面板左缘调节宽度，再次点击同一图标可收起。窄面板内点「活动记录」切换任务进度和对话。窄屏下轻触右侧的看板图标，再横向滑动顶部标签。输入 `/lmtp-settings` 打开完整的 LMTP 扩展设置，模型认证和文件浏览可直接在工作台操作。

网页和终端共用 `LMTP_HOME`。请避免同时编辑同一个会话。关闭看板不会停止任务，退出服务请在启动终端按 Ctrl+C。重启后，在原项目和分支再次打开看板以恢复未完成的需求。记忆默认关闭，启用前请阅读[分支记忆指南](docs/memory.zh-CN.md)。看板、代理和内置终端可以修改文件并执行本机命令，模型调用可能产生费用。

仅使用终端可运行 `npm run build:cli`。完整构建会按 `web/package-lock.json` 安装网页依赖。前端基于 [pi-web 0.26.1](https://github.com/agegr/pi-web/tree/b23d9973c5c92431c52dd30d8a3d97395daad5ce)，保留其 [MIT 许可](web/LICENSE)。

## 默认行为

- 输入 `/logo` 预览启动标志。用 ↑↓ 切换字形，←→ 切换配色，Enter 保存，Esc 取消。
- **联网搜索**首次查询时会安装内置 SearXNG，查询内容可能发送给外部搜索引擎。**Gortex** 首次使用时会下载代码索引工具。[配置指南](docs/settings.zh-CN.md)列出了运行条件和关闭方法。
- **上下文压缩**默认使用 Bili。用 `/context status` 查看生效阈值。主代理和子代理均可按模型使用百分比或固定 token 数。
- 用 `/subagents` 检查和管理子代理（默认上限 8），用 `/memory` 查看和批量处理当前仓库的分支记忆。
- **子代理**支持共享目录、只读审查和独立 Git 工作树。使用 `/tasks` 查看进度。命令和扩展拥有当前用户的文件访问权限。请在可信项目中运行 lmtp。
- **[本地插件](docs/settings.zh-CN.md#本地插件)** 支持异步提问、定时检查、终端与浏览器验证和技能创建。在 `/settings` 中可以分别关闭。
- **[pstack](docs/settings.zh-CN.md#pstack)** 默认开启。输入 `/poteto-mode <任务>` 或 `/poteto-help` 即可使用，首次调用时下载插件。
- **记忆**默认关闭。要启用它，请在 Git 仓库的具名分支上按[分支记忆指南](docs/memory.zh-CN.md)操作。

## 共享运行时

终端输入 `/runtime` 或在 Web 打开「任务 → Runtime」，查看最近轮次、子代理、含缓存读取的 token 用量、估算费用和工具结果。模型可通过 `runtime_status` 按证据 ID 查询。读取技能文件只能说明已读。文件元数据用于提示变化，历史命令成功也不能保证当前工作区仍通过检查。

运行记录不增加模型请求。每个会话的元数据、任务检查点和证据引用保存在 `$LMTP_HOME/tasks` 的 SQLite 文件里。进程异常退出后，再次打开会话会标记中断。通过原入口继续，先核对已经产生的修改。Loop 退出后保持暂停。子代理完成任务后进入 `awaiting_review`，显式设为 `required` 的任务需完成或取消才能交付。

可在 `$LMTP_HOME/config.json` 的 `runtime` 下设置策略提示 `strategy`（auto、direct、thorough、parallel）、美元费用 `maxCost`、时长 `maxSeconds` 和强制中止 `hardLimit`。各代理每轮单独计量。阈值默认 0 表示关闭，开启后默认仅告警。费用在请求返回后统计。看板详情按 `s` 或勾选 Web 选项可排队一条补充要求，下一轮处理。普通回复仍会中断当前轮次。

工作树隔离下，`spawn_agent.snapshot_paths` 可在 HEAD 上覆盖最多 100 个明确指定的仓库相对路径。只选择不含敏感信息的文件，内容会写入 Git 对象库。差异排除初始覆盖内容，需手动应用。离线验证可运行 `npm run test:runtime` 和 `npm run benchmark:runtime`。

## Poteto Kanban

看板默认汇总所有已登记项目。新建时按 `Ctrl+P` 搜索项目、选择工作树或输入绝对目录，按 `Ctrl+O` 选择执行模型。Web 在任务输入框旁选择项目或浏览目录。提交前检查路径和分支，任务将在该目录执行，当前聊天不会切换。列表中按 `/` 筛选。

创建后会自动进入任务对话。也可从普通会话列表打开带 `[Kanban]` 的入口，终端可用 `/resume`。按 `1`–`6` 切换对话、时间线、子代理、子任务、文件变更和验证，`PgUp` 加载更早的活动，`f` 切换跟随。运行中回复会中断当前轮次并重新排队。任务历史保留公开消息与工具摘要，文件视图仅显示被记录的工具修改，验证视图按命令识别测试和构建。Web 的 Git 面板可查看整个工作区的差异，其中可能包含其他修改。

在终端输入 `/poteto-kanban`。在 **Send** 输入或粘贴需求，Enter 换行，Ctrl+S 发送。按 Esc 进入已发送列表，↑↓ 选择，Enter 查看详情，`n` 新建，`r` 补充要求。在详情中按 `c` 取消，按 `t` 重试失败或已取消的任务。

Tab 切换到 **Inbox**，这里只接收问题、协助请求和验收后的交付。按 `r` 填写表单或撰写回复。回复交付邮件可在原任务中继续修改。Esc 逐层返回。关闭看板后任务继续运行。退出 LMTP 后，恢复原工作目录的分支并重新打开看板即可继续。

请保持 pstack 开启。子代理按需使用。首次执行可能下载 pstack。每条需求由独立的主运营会话处理，使用当前模型、可用技能、压缩和已启用的分支记忆。每个仓库最多同时运行三个主运营，共享看板的子代理额度。后台任务可修改文件、执行命令并产生模型费用。取消不会撤销已执行的操作。看板历史保存在 `$LMTP_HOME/kanban` 下。

看板按角色模型、Subagents 默认模型、主运营模型的顺序读取用户配置，只有未设置时才继承下一项。主运营不能指定其他模型。除非明确标记为 `optional`，否则子代理失败后任务停止，Inbox 会收到包含模型和错误原因的 Assistance 邮件。处理问题后，在详情里按 `t` 重试。失败不会触发自动换模型。

## 文档

- [模型、工具、数据存储与排障](docs/settings.zh-CN.md)
- [分支记忆、提炼与清理](docs/memory.zh-CN.md)
- [更新 lmtp 和 Pi](docs/updates.zh-CN.md)
- [参与贡献与运行测试](CONTRIBUTING.zh-CN.md)

## 许可证

[MIT](LICENSE)
