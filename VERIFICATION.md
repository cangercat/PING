# PING 0.1.0 验收范围

## 2026 年 12 月 27 日 · 失败检查归类

Windows x64、Node.js 22，通过 GitHub CLI 只读检查了 6 条公开 PR。结果反映当时的分支状态。后续的推送、关闭、重跑或日志过期都可能改变结果。

- Chart.js 的 [#12763](https://github.com/chartjs/Chart.js/pull/12763/checks)、[#12764](https://github.com/chartjs/Chart.js/pull/12764/checks)、[#12765](https://github.com/chartjs/Chart.js/pull/12765/checks)、[#12766](https://github.com/chartjs/Chart.js/pull/12766/checks) 共 16 个失败项。每条 PR 中 4 个失败项引用同一次 Netlify 部署，归并后共 4 次部署。没有访问外部部署服务。
- Mutagen 的 [#814](https://github.com/quodlibet/mutagen/actions/runs/52032854477/job/160883235451) 与 [#815](https://github.com/quodlibet/mutagen/actions/runs/52033001674/job/160883699709) 均在安装依赖时报告 `hypothesis 6.179.0`，目标分支的可比作业通过。识别到 [#816](https://github.com/quodlibet/mutagen/pull/816) 是候选修复，未认定问题已解决。
- `npm test` 共 22 项通过。覆盖不同依赖版本的区分、主分支失败、日志不可用、跨账号或提交变化、错误链接、分析上限和 MOO 交接。模拟 80 条 PR 进行本机无头浏览器验收，核对中英文、深浅色、320 像素宽度、按需查询、复制交接和拒绝收件箱范围外的请求。

The six public PRs above were inspected through the read-only GitHub CLI on Windows. The four deployments and two matching dependency failures are examples. These samples do not measure overall classification accuracy. Model calls and GitHub writes are simulated in the automated tests.

## 早期验收

2026 年 12 月 26 日，Windows x64，Node.js 22。以下结果使用本地命令行。实际数字会随 PR 活动变化。

## GitHub 只读实测

- 用本机 GitHub CLI 分页读取 35 个仓库的 78 个公开 PR。10 个命中待跟进条件，同名检查归类后为 6 组。成功读取一份 PR 的当前提交、评审查询、检查列表和差异。
- 使用 GitHub CLI 试验单分支浅克隆。核对回复、提交、解决讨论等 GraphQL 定义。没有写入真实 PR。
- 解压包实测时，收件箱读取 42 个仓库共 95 条开放 PR。网页端通过回环地址提供 GitHub 只读收件箱，仅本机设置支持同源 POST。模拟 80 条 PR，测试主题、分组、搜索、长标题、窄屏详情、返回、跨站来源拒绝、过大请求及禁止网页派活。

## 配置验收

临时路径含中文和空格。命令行、MCP 和网页使用同一份设置。核对复制提示词、剪贴板拒绝后的手动回退、带代码围栏的 JSON、无效路径回滚、手动修改、重新打开和跨进程读取。用本机测试程序模拟 Gemini 返回补丁，确认修复使用保存的默认工具并通过 Node 测试。没有改动个人工具设置。

## 本地修复

临时样例只有加法和三个断言。第一次调用 Codex CLI 直接编辑时，进程正常退出但没有文件变化，流程正确停下。改为结构化补丁后，在同样的算术样例上再次调用本机 Codex。修复仅更改一份副本的一个运算符，三个断言从全部失败变为全部通过，原始样例仍保持失败。

Claude Code 和 Gemini CLI 的参数、程序定位、模拟输出及真实 Git 副本测试已覆盖。没有用这两个提供商的真实账号做付费调用。CLI 可执行文件被识别不代表账户已登录。

## 模拟接口

截至 12 月 26 日，`npm test` 共 15 个用例。写入请求均走模拟端点，覆盖创建 PR、来源分支提交、回复和解决讨论、复跑、等待检查及合并。还覆盖了旧提交保护、部分成功、失败阻断、文本匹配、多种启动入口、MCP 标准输入输出、配置与 MOO 关联请求。

未在 macOS 真机、已安装的 MOO 侧栏或真实对外写入场景中验收。
