# 开发与测试

[返回首页](../README.md) · [工具参数](usage.md#工具参数) · [隐私与安全](../SECURITY.md)

## 从入口找代码

根目录的 [server.mjs](../server.mjs) 注册工具、校验参数并管理会话。[setup.mjs](../setup.mjs) 负责编译本机窗口。两个入口都以脚本位置为基准，客户端可以从其他工作目录启动。

| 维护范围 | 源码 | 验证 |
| --- | --- | --- |
| MCP 工具、参数和关闭流程 | [server.mjs](../server.mjs) | [跨目录启动与握手](../tests/server.test.mjs) |
| 收发会话、临时草稿和分享授权 | [进程通信](../src/mail/bridge.mjs) · [会话](../src/mail/mail_worker.py) | [会话测试](../tests/mail/test_worker.py) |
| IMAP、SMTP、邮件解析 | [邮件协议](../src/mail/mail_transport.py) | [模拟邮件服务器](../tests/mail/test_transport.py) |
| Coremail 菜单、表格和阅读状态 | [浏览器](../src/web/browser.mjs) · [记录](../src/web/records.mjs) · [状态](../src/web/status.mjs) | [网页测试](../tests/web/) |
| 本机登录、预览和发信确认 | [Review.swift](../src/macos/Review.swift) | 运行 `node setup.mjs`，检查 `build/Review` 可执行 |

读取邮件时，Python 进程先让用户在 Mac 窗口预览，获准后才向 MCP 返回内容。网页查询先在临时浏览器内筛选记录，再走相同的本机确认流程。变更时应保留这两条路径上的授权检查。

## 本地验证

在项目根目录执行。更新源码后也可以用相同步骤重建环境。原安装目录未变时，无需重新注册 Codex。

```sh
pnpm install --frozen-lockfile --ignore-scripts
node setup.mjs
pnpm test
```

- `pnpm run test:node` 检查 MCP 握手、工具约束和网页识别。浏览器测试使用本机 Chrome，所有测试页面请求都由本地模拟数据响应。
- `pnpm run test:mail` 检查邮件协议、内容解析、会话隔离、授权与重复发送保护，只需系统 Python 和 pnpm。

测试不会使用真实邮箱或发送邮件。请使用虚构地址和内容编写测试，避免把真实邮件或浏览器会话保存为样例。依赖目录 `node_modules/` 和编译目录 `build/` 均由本机生成，不提交到 Git。

发布前检查 `git diff --cached --check` 和 `git diff --cached --stat`，确认改动范围。验证依赖可运行 `pnpm audit --prod`。
