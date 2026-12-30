# lmtp

[English](README.md) · 简体中文

lmtp 是基于 [Pi](https://github.com/earendil-works/pi) 的编程助手。你可以在终端或浏览器中搜索网页、追踪代码调用关系和分派子任务。

请在可信项目中运行 lmtp。代理和扩展可以用你的权限编辑文件和执行命令。模型调用可能产生费用。

## 从源码运行

需要 Node.js 24.12 或更高版本、npm 和 Git。以下命令适用于 Unix Shell，主要测试平台为 Linux x64。

如果只使用终端，可将 `npm run build` 换成 `npm run build:cli`。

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

同一 LMTP_HOME 下，每个端口只允许一个 Web 实例。重复启动时请使用提示中的地址和原终端的密码。按 Ctrl+C 退出服务。若误按 Ctrl+Z，在原终端运行 `jobs -l`，用 `fg %1` 恢复对应作业（将 1 换成实际作业号）。需要并行运行时可指定 `--port 30142`。

```sh
lmtp web --project /path/to/project --port 30141 --no-open
```

从侧栏切换项目、会话和工作树。点击工具栏图标打开面板，窄屏下轻触看板图标。在聊天中输入 `/lmtp-settings` 打开扩展设置。

网页和终端共用 `LMTP_HOME`，请避免同时编辑同一个会话。在启动终端按 Ctrl+C 停止服务。

## 工具与默认设置

- **联网搜索**首次查询时会安装内置 SearXNG，查询内容可能发送给外部搜索引擎。**Gortex** 首次使用时会下载代码索引工具。[配置指南](docs/settings.zh-CN.md)列出了运行条件和关闭方法。
- **上下文压缩**默认使用 Bili。用 `/context status` 查看生效阈值。主代理和子代理均可按模型使用百分比或固定 token 数。
- **[本地插件](docs/settings.zh-CN.md#本地插件)** 支持异步提问、定时检查、终端与浏览器验证和技能创建。在 `/settings` 中可以分别关闭。
- **[pstack](docs/settings.zh-CN.md#pstack)** 默认开启。输入 `/poteto-mode <任务>` 或 `/poteto-help` 即可使用，首次调用时下载插件。
- **记忆**默认关闭。要启用它，请在 Git 仓库的具名分支上按[分支记忆指南](docs/memory.zh-CN.md)操作。

## 文档

- [模型、工具、数据存储与排障](docs/settings.zh-CN.md)
- [子代理、工作树、任务和运行限制](docs/agents.zh-CN.md)
- [使用 Poteto Kanban 管理后台任务](docs/kanban.zh-CN.md)（`/poteto-kanban`）
- [分支记忆、提炼与清理](docs/memory.zh-CN.md)
- [更新 lmtp 和 Pi](docs/updates.zh-CN.md)
- [参与贡献与运行测试](CONTRIBUTING.zh-CN.md)

## 许可证

[MIT](LICENSE)

前端基于 [pi-web 0.26.1](https://github.com/agegr/pi-web/tree/b23d9973c5c92431c52dd30d8a3d97395daad5ce)，保留其 [MIT 许可](web/LICENSE)。
