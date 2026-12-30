# 参与 lmtp 开发

[English](CONTRIBUTING.md) · 简体中文 · [lmtp](README.zh-CN.md)

报告问题时，请附上操作系统、`node --version`、lmtp 提交号、`lmtp --version`（Pi 版本）、复现步骤、预期和实际结果。请从日志中移除凭据、私人提示词和仓库数据。

## 运行核心测试

参照[源码安装说明](README.zh-CN.md)准备环境。在源码目录执行与 [CI](.github/workflows/test.yml) 一致的命令。

```sh
npm ci --ignore-scripts
npm test
```

`npm test` 会编译 TypeScript，并使用临时 Git 仓库和模拟供应商运行核心测试。请允许本机回环连接。

## 按改动选择集成测试

| 命令 | 运行条件 |
| `npm run test:runtime` | 离线运行时测试。用 `npm run test:runtime:recovery` 测试恢复流程，用 `npm run benchmark:runtime` 运行基准测试。 |
| --- | --- |
| `npm run test:web` | 使用临时数据验证 Git 操作、会话隔离、保活和恢复。 |
| `npm run test:web:e2e` | 先运行 `npm run build`。使用本机回环、模拟模型和 Playwright Chromium。可设置 `CHROMIUM_PATH` 指向本地浏览器，或用 `(cd web && npx playwright install chromium)` 安装。 |
| `npm run test:plugins` | 真实上游资源和模拟模型。可附加 `-- /path/to/archive.tar.gz` 复用固定版本归档，否则从 GitHub 下载。 |
| `npm run test:terminal` | Unix、Python 3 和 PTY，使用模拟模型验证异步问答和真实 10 秒循环。 |
| `npm run test:ui -- /path/to/chromium` | 本地 Chromium、回环端口，验证截图、辅助功能树和独立用户目录清理。 |
| `npm run test:memory` | 使用真实 Hindsight 和嵌入式 PostgreSQL、临时数据及模拟供应商。需要[记忆依赖](docs/memory.zh-CN.md)。 |
| `npm run test:bili` | 使用项目依赖中的 Bili 和本机回环端口。 |
| `npm run test:gortex` | 使用 Gortex、临时 Unix 套接字和独立索引。 |

独立前端测试请参阅[浏览器回归测试指南](web/e2e/README.md)。

记忆和 Gortex 测试可能下载依赖。如需复用本地资源，可在记忆测试命令后加 `-- /path/to/venv`，或在 Gortex 测试命令后加 `-- /path/to/gortex`。安装脚本可能向虚拟环境写入依赖，请使用可丢弃的测试环境。

## 检查改动

- [启动器](src/cli.ts)通过 Pi 加载[扩展工厂](src/plugins.ts)。修改 TypeScript 源文件和 Python 辅助脚本后请重新构建，提交时排除构建产物。
- [升级 Pi](docs/updates.zh-CN.md) 时，使用 `npm run upstream:check` 和 `npm run upstream:update`。检查锁文件、TypeBox 版本和命令注册。Bili 与 Gortex 单独固定版本。升级 Gortex 时请核对[扩展](extensions/gortex.ts)中的发布校验值和 CLI 参数。
- 在拉取请求中说明行为变化和测试结果。补充回归测试，同步更新相关英文和简体中文文档。
