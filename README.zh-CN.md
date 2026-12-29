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

## 默认行为

- 输入 `/logo` 预览启动标志。用 ↑↓ 切换字形，←→ 切换配色，Enter 保存，Esc 取消。
- **联网搜索**首次查询时会安装内置 SearXNG，查询内容可能发送给外部搜索引擎。**Gortex** 首次使用时会下载代码索引工具。[配置指南](docs/settings.zh-CN.md)列出了运行条件和关闭方法。
- **上下文压缩**默认使用 Bili。用 `/context status` 查看生效阈值。主代理和子代理均可按模型使用百分比或固定 token 数。
- 用 `/subagents` 检查和管理子代理（默认上限 8），用 `/memory` 查看和批量处理当前仓库的分支记忆。
- **子代理**支持共享目录、只读审查和独立 Git 工作树。使用 `/tasks` 查看进度。命令和扩展拥有当前用户的文件访问权限。请在可信项目中运行 lmtp。
- **[本地插件](docs/settings.zh-CN.md#本地插件)** 支持异步提问、定时检查、终端与浏览器验证和技能创建。在 `/settings` 中可以分别关闭。
- **[pstack](docs/settings.zh-CN.md#pstack)** 默认开启。输入 `/poteto-mode <任务>` 或 `/poteto-help` 即可使用，首次调用时下载插件。
- **记忆**默认关闭。要启用它，请在 Git 仓库的具名分支上按[分支记忆指南](docs/memory.zh-CN.md)操作。

## 文档

- [模型、工具、数据存储与排障](docs/settings.zh-CN.md)
- [分支记忆、提炼与清理](docs/memory.zh-CN.md)
- [更新 lmtp 和 Pi](docs/updates.zh-CN.md)
- [参与贡献与运行测试](CONTRIBUTING.zh-CN.md)

## 许可证

[MIT](LICENSE)
