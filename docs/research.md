# GitHub 调研与版本演进

[返回首页](../README.md) · [使用指南](usage.md) · [开发与测试](development.md)

2026-12-13 检索了 GitHub 公开仓库、README 及代码。查询包括 [buaa mail mcp](https://github.com/search?q=buaa+mail+mcp&type=repositories)、[北航邮箱 MCP](https://github.com/search?q=%22%E5%8C%97%E8%88%AA%E9%82%AE%E7%AE%B1%22+MCP+in%3Areadme&type=repositories)、`beihang mcp`、`"mail.buaa.edu.cn" mcp` 和 `coremail mcp`。发布前未找到同时实现北航读信、发信及站内阅读状态查询的公开 MCP。私有项目、尚未索引的项目及其他命名可能遗漏。

| 相关项目 | 可核实的能力 | 对本项目的启发 |
| --- | --- | --- |
| [buaa-email-reader](https://github.com/liangzixiaomiao/buaa-email-reader) | 北航 IMAP 邮件读取、Streamlit 界面和邮件整理 | 分开提供摘要和正文，不默认把内容交给模型 |
| [AnythingBUAA](https://github.com/Michel-Johnson/AnythingBUAA/blob/9be2407ad3ed9464f5c47bbb64ab4dc18742436f/docs/功能清单.csv) | 北航校园工具提供邮箱与邮件客户端入口 | 通过邮件协议完成收发，保留特定网页功能 |
| [shanghaitech-mail-mcp](https://github.com/dongshen-creator/shanghaitech-mail-mcp) | 上科大 Coremail 的 IMAP、SMTP、草稿及附件操作 | 用模拟协议测试收发流程，缩小可修改邮箱的操作面 |
| [mail-mcp-server](https://github.com/baitianxia/mail-mcp-server) | Windows 本机邮件工具，支持保留未读和分步发信 | 已核对的内容与单次发送绑定，凭据输入和最终确认留在 Mac |

## 版本变化

- **0.1.0** 为本地原型。通过独立 Chrome 读取北航发信查询，区分站内已读、明确未读和仅有投递证据。
- **0.2.0** 增加只读 IMAP 收件箱和单封正文、SMTP 单收件人发信、私密草稿、本机确认、逐次分享与空闲退出。保留北航网页站内已读查询。公开仓库从此版本开始。

## 核验范围

网页登录后的发信查询结构与状态短语、北航两个端口的 TLS 握手、IMAP 身份验证及单封邮件预览做过实际验证。多页切换、不同 MIME 输入、拒绝授权、SMTP 提交和失败分支通过模拟测试。没有为测试向真实收件人发送邮件。
