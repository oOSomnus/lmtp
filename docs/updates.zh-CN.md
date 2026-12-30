# 更新 lmtp 和 Pi

[English](updates.md) · 简体中文 · [lmtp](../README.zh-CN.md)

## 更新 lmtp 源码

要更新启动器和内置扩展，请在跟踪目标分支且工作区干净的 lmtp 源码目录执行以下命令。先用 `git status` 检查并保存本地改动，包括依赖版本变更。

```sh
git pull --ff-only
npm ci --ignore-scripts
npm test
```

以上步骤按锁文件安装依赖并重新构建 CLI。如果使用浏览器工作台，还需执行以下命令更新网页依赖并构建前端。

```sh
npm --prefix web ci --include=dev
npm run build:web
```

重启 lmtp。只要源码目录路径不变，已有 CLI 软链接仍可使用。

## 单独更新 Pi

`lmtp --version` 显示当前 Pi 版本。可在任意目录运行 `lmtp update --check` 与 npm 上的最新版本比较。以下命令假定你已[创建 CLI 软链接](../README.zh-CN.md)。

**此操作会修改 lmtp 安装目录。** `lmtp update` 在临时目录准备 Pi、配套的 AI 和 TUI 包及 TypeBox。核心测试通过后才会替换 `package.json`、`package-lock.json`、`node_modules/` 和 `dist/`。下载或测试失败时保留原版本。成功后请重启已有会话。

| 命令 | 范围 |
| --- | --- |
| `lmtp update --force` | 即使相关版本一致也重新安装。 |
| `lmtp update --extensions` | 更新已安装的 Pi 包。 |
| `lmtp update --extension <source>` | 只更新指定的包。 |
| `lmtp update --all` | 先更新 Pi，再更新已安装的包。 |
| `lmtp update --models` | 刷新模型目录。 |
