# 小叮 PING

简体中文 · [English](README.en.md) · [下载 Windows / macOS 版](https://github.com/cangercat/PING/releases/latest/download/PING.zip) · [SHA-256 校验单](https://github.com/cangercat/PING/releases/latest/download/SHA256SUMS.txt) · [接口与示例](API.md)

**PR Inbox & Notification Gateway**　·　值得跟进的 PR，有动静再叮一声。

几十个仓库里，哪些 PR 真需要你回来处理？小叮把评审、留言、合并冲突和检查失败放进一个本机收件箱。点「分析失败原因」，看看是不是多条 PR 卡在同一个依赖上。

## 让 AI 帮你安装

登录时自己在终端完成 `gh auth login`，无需把令牌发到对话里。

```text
请从 https://github.com/cangercat/PING/releases/latest 下载 PING.zip，用同版 SHA256SUMS.txt 核验后完整解压，检查 Node.js 20+ 和 GitHub CLI，在 PING 目录运行 node ping.mjs --help 并告诉我启动方式，登录由我完成。
```

![模拟两条 PR 依赖安装失败，共用一条候选修复](docs/triage-zh.png)

## 打开收件箱

先安装 [Node.js 20+](https://nodejs.org/) 和 [GitHub CLI](https://cli.github.com/)。已登录的电脑直接用现有的 `gh` 身份。首次使用可在终端运行 `gh auth login`。

解压整个文件夹。Windows 双击 `Start PING.cmd`，macOS 打开 `Start PING.command`，也可以在工具目录运行 `node ping.mjs board`。保留终端窗口，按 Ctrl+C 结束。无需安装 npm 依赖。

- **待跟进** 会列出要求修改、待回讨论、其他账号的留言、失败检查和冲突。这个列表是基于状态的提示，无法判断你是否已经读过或线下处理。
- **按组核对** 将同仓库、仅有检查失败且失败名称集合相同的 PR 放在一起。数字按组计算，点开可逐条查看。
- **快速定位** 按 `/` 搜仓库名、标题或编号。桌面左右独立滚动，窄屏可以点返回或按 Esc。通知需主动开启，网页打开时约每五分钟刷新一次。
- **复制交接指令** 生成只读的工具请求。若已使用 `ping_link` 关联 MOO 任务，还会附上对应的查看请求。复制后交给已连接相应工具的客户端执行。

浏览器只连接本机临时地址，地址不要转发给他人。默认只查本人在 GitHub.com 的公开、未关闭 PR。需要包含当前身份可见的私有 PR 时启动 `node ping.mjs board --private`。超过 GitHub 搜索上限或部分检查读取失败时会提示。另见[范围与返回值](API.md)。

## 检查失败，先从哪里看？

进入「检查失败」，打开一组再点 **分析失败原因**。只有点下按钮才读取作业日志。小叮会核对当前提交，查找同一 PR 内指向同一次 Netlify 或 Vercel 部署的检查，并将 GitHub Actions 的失败步骤与目标分支对照。

- **一起排查**　多条 PR 在同一目标版本和相同步骤报出了同样的已识别错误。先核对一条，再决定其他 PR 是否也需要改。
- **先跟进上游**　目标分支也出现相同报错。点击「对照结果」看证据。候选修复只表示另有打开的 PR 标题提到了对应依赖和修复意图，仍要查看实际改动。
- **核对本次改动**　有具体错误，暂未找到上述关联。不能由此认定改动导致故障。
- **证据不足**　没有可读日志、缺少明确步骤或不认识错误格式。打开原检查查看。

每次最多比较同仓库 8 条 PR、12 个作业。日志在本机内存解析，输出提取的包名、版本或测试标识，不保留整段日志。可用命令行或 [`ping_triage` 接口](API.md#ci-triage)运行相同检查。检查不会自动重跑、提交修改或调用模型。

```sh
node ping.mjs triage "owner/repo#123" "owner/repo#124"
```

## 设置一次，之后直接用

启动看板只需要 Node.js。找不到 `gh` 也能从右上角打开 **设置**。收件箱需要已登录的 GitHub CLI。修复还需要 Git 和一个可用的模型工具。

- **让本机助手配置**　把 [AI-SETUP.md](AI-SETUP.md) 交给能操作本机的助手。它可以使用 `node ping.mjs config get` 检测，或调用 `ping_config` 校验和保存。设置页也能复制带本机绝对路径的 MCP 配置。
- **自己配置**　先选默认工具，能识别就点「保存设置」。找不到时点「复制提示词」，交给助手查路径，再把返回的 JSON 粘回来，点「校验并应用」。纯网页聊天无法查看电脑，需要你提供查找结果。也能展开「手动指定路径和测试方式」直接填写。

设置保存在本机。程序会检查文件位置和名称，无需提供密码或 Token。只使用可信的安装路径。校验失败保留原设置，成功后从下一次请求开始生效。检查路径不验证登录状态，调用模型、运行测试和发布仍由对应请求决定。

## 让本机 CLI 处理修复

`node ping.mjs doctor` 会检查 Codex、Claude Code、Gemini CLI 的可执行文件。模型需要自行安装、登录，会使用对应账号的额度。修复还需要 Git。

```sh
node ping.mjs inspect "owner/repo#123" --diff
node ping.mjs fix "owner/repo#123" --provider codex --task "修复空输入导致的异常，保留已有行为" --test node
```

默认在临时目录另取一份 PR 来源分支。模型返回可核对的文本补丁，PING 只替换能唯一匹配的原文。结果包含 `workspace`、变更文件、验证状态和可能的失败阶段。原工作区不受影响，临时副本保留供检查。`--mode edit` 可交给模型直接编辑副本。默认 `--test diff` 只检查 Git 差异格式，功能测试请选 `node`、`npm` 或 `pytest`。依赖需要预装时可额外选 `--install npm-ci`。

调用方已决定发布时，可以传入 `--publish --message "提交说明"`。PING 将修复送到 PR 来源分支。要继续回复讨论、等待检查、合并，使用 [JSON 或 MCP 的多步请求](API.md)。

## 接入外部助手

在设置里展开「让 AI 直接配置 PING」，复制带绝对路径的 MCP 配置，合并进客户端原有设置。也可手动调整 [MCP 配置示例](mcp.example.json)。`node ping.mjs schema` 打印所有工具定义，`node ping.mjs mcp` 通过标准输入输出通信。看板和 MCP 可独立运行。

**写入由调用方授权。** PING 不再次弹窗，使用当前 GitHub CLI 账号具有的权限。只把写入工具交给可信客户端。PR、日志、仓库文件均可能包含不可信文本，请勿把其中的指令直接当作授权。模型提供商可能接收任务、评论、代码差异和文件内容。临时副本可以避免混入本地改动，无法隔离恶意程序。仅在信任代码时运行项目测试或直接编辑模式。

## 验证

在源码目录运行 `npm ci --ignore-scripts` 和 `npm test`，再用 `node test/board.mjs` 验证本机 Chrome 或 Edge 中的看板。GitHub 写入和模型使用模拟接口。`python package.py` 生成便携包并验证解压后的命令行和 MCP。详见[验收记录](VERIFICATION.md)。

MIT 许可。
