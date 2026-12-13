# 北航邮箱 MCP

在 macOS 上通过 Codex 或其他本地 MCP 客户端查收北航邮件、私密写信，或查看站内收件人是否已读。这个非官方插件通过 IMAP 和 SMTP 收发邮件，通过北航邮箱中文网页版查询阅读状态。

[使用指南](docs/usage.md) · [工具参数](docs/usage.md#工具参数) · [隐私与安全](SECURITY.md) · [开发与测试](docs/development.md)

| 要做什么 | 可以直接对 Codex 说 |
| --- | --- |
| 读信 | 连接北航邮箱，只在本机预览最近 5 封未读邮件。 |
| 写信 | 打开私密写信窗口，我来填写收件人和正文，填好后让我核对再发。 |
| 查已读 | 打开北航邮箱网页，查主题含「答辩安排」的邮件，按发送时间列出阅读状态。 |

**分享和发信都要在 Mac 上确认。** 邮件和查询结果默认仅在本机预览。点击「允许传给 MCP」才会把预览内容交给 AI 客户端。每次发送前需核对全文、输入“发送”并点击「确认发送」。

## 安装到 Codex

需要 macOS 图形桌面、Xcode 命令行工具（Swift、macOS 15 或更新的 SDK、系统 Python 3.9+）、Node.js 22+、pnpm 和 Codex CLI。网页已读查询和浏览器测试还需要 Google Chrome。

```sh
git clone https://github.com/EthanHuangEbor/MCP_BUAA_Mail.git
cd MCP_BUAA_Mail
pnpm install --frozen-lockfile --ignore-scripts
node setup.mjs
codex mcp add buaa-mail -- "$(command -v node)" "$PWD/server.mjs"
codex mcp get buaa-mail
```

新开一个 Codex 对话，按需选择登录方式。

- **收发邮件** 在本机窗口输入完整邮箱地址和[客户端专用密码](https://nic.buaa.edu.cn/info/1023/4544.htm)。不要把密码、验证码或 Cookie 发到聊天里。
- **查询已读** 在独立 Chrome 窗口登录[北航邮箱](https://mail.buaa.edu.cn/)。站外邮件通常只能确认投递，投递成功不能证明已读。

其他客户端、邮件大小限制、刷新和退出方式见[使用指南](docs/usage.md)。更新源码后可按[开发与测试](docs/development.md)重新编译和验证。

## 仓库导航

| 目录 | 内容 |
| --- | --- |
| [src/](src/) | [收发与会话](src/mail/) · [网页查询](src/web/) · [Mac 确认窗口](src/macos/) |
| [tests/](tests/) | MCP 握手、模拟邮件协议和网页解析测试 |
| [docs/](docs/) | [使用指南](docs/usage.md) · [开发与测试](docs/development.md) · [同类项目与版本演进](docs/research.md) |
