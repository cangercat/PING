# PING · 接口与示例 / Integration guide

[中文](README.md) · [English](README.en.md) · [MCP configuration](mcp.example.json)

## Transport

`node ping.mjs mcp` speaks [MCP over stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). `node ping.mjs schema` prints its tool definitions. For one request, send a UTF-8 JSON object on standard input to `node ping.mjs call`. For a direct command such as `node ping.mjs fix`, send just the contents of `arguments`. Use `--help` for the interactive form.

```json
{"name":"ping_inspect","arguments":{"pr":"owner/repo#123","diff":true}}
```

PowerShell 7 连通性检查 / Local tool discovery

```powershell
'{"name":"ping_doctor","arguments":{}}' | node .\ping.mjs call
```

## Operations

| Tool | Purpose |
| --- | --- |
| `ping_inbox` | Read public open PRs authored by the current account. Set `includePrivate` to true for private repositories. |
| `ping_inspect` | Read one PR, review and comment history, review thread IDs, CI and optional diff. `head` is the revision to bind to a later action. |
| `ping_triage` | Compare failure evidence across up to eight PRs from one repository. Reads GitHub only, with no model call. |
| `ping_doctor` | Check installed executable paths for Codex, Claude Code and Gemini CLI without contacting providers. |
| `ping_config` | Inspect, auto-select, generate a prompt, validate or save local settings. See [AI setup](AI-SETUP.md). |
| `ping_link` | Attach a MOO `job_id` or `thread_id` to a PR locally. Include `session_id` from `moo_session` for portable MOO. Send `remove:true` to unlink. |
| `ping_fix` | Clone the source branch, request an edit from a provider, verify it, then optionally publish and continue the workflow. |
| `ping_run` | Apply explicit actions to an existing PR. No model invocation. |
| `ping_create` | Create a PR from an existing branch with `repo`, `base`, `head`, `title`, `body` and optional `draft`. |

## 修复一个 PR / Fix one PR

建议先读 `ping_inspect`。将其 `head` 复制到 `expectedHead` 可将工作绑定到刚审阅的提交。可传入 `thread` 指定某一条未解决、未过时的评审讨论。以下示例只生成并测试本地修复。

```json
{
  "name": "ping_fix",
  "arguments": {
    "pr": "owner/repo#123",
    "provider": "codex",
    "mode": "patch",
    "task": "Fix the empty-array case raised in review. Preserve existing behavior for other inputs.",
    "test": "node",
    "publish": false
  }
}
```

| Setting | Behavior |
| --- | --- |
| `provider` | `codex` (factory default), `claude` or `gemini`. A request overrides the saved provider, mode and test. No automatic fallback or retry during repair. |
| `mode` | `patch` requires single-match replacements in tracked UTF-8 files. `edit` lets the CLI edit files in a fresh copy. Ordinary text files only, up to 100 files and 4 MiB combined. No executable or binary changes. |
| `install` | `none` or `npm-ci`. The latter runs `npm ci --ignore-scripts --no-audit --no-fund` before editing. |
| `test` | `diff` runs `git diff --check` only. `node` also runs `node --test`, `npm` runs `npm --ignore-scripts test`, `pytest` runs `python -m pytest -q`. Choose a project test matching the repository. |
| `publish` | Defaults to false. Set true with a one-line `message` to commit to the PR's source branch through GitHub CLI. |
| `after` | Optional caller-supplied steps after the generated commit. A second commit is not accepted here. |

调用方已经获得授权时，可将上述请求的 `publish` 改为 `true`，再传入 `message` 和 `after`。以下片段会实际提交、等待检查并回复。将 `THREAD_ID` 替换为当前 PR 的 `reviewThreads.nodes[].id`。只有确实要解决讨论时才包含最后一步。

```json
{
  "publish": true,
  "message": "Handle empty arrays",
  "after": [
    {"type":"wait","seconds":180},
    {"type":"reply","thread":"THREAD_ID","body":"Updated the empty-array case. The checks passed."},
    {"type":"resolve","thread":"THREAD_ID"}
  ]
}
```

## Actions without a model

To submit changes created by a different client, use `ping_run` with `pr`, optional `expectedHead` and an ordered `steps` array. Examples below describe real actions under the current account. Choose only the actions requested.

| Step | Fields |
| --- | --- |
| `comment` | `body` for a top-level comment |
| `reply` | `thread` and `body` for a review thread |
| `resolve` / `reopen_thread` | `thread` node ID |
| `review` | `event` is `APPROVE`, `COMMENT` or `REQUEST_CHANGES`. Provide `body` except for plain approval. |
| `commit` | `message` and `files`. Each element is `{"path":"src/file.js","text":"full new contents"}` or `{"path":"old.txt","delete":true}`. |
| `rerun` | Numeric `runId` from the matching workflow and optional `failedOnly` (default true). |
| `check` | Record the current rollup status and continue regardless of its value. |
| `wait` | Require a successful check rollup before continuing. `seconds` ranges from 1 to 600. No checks or incomplete checks time out. |
| `merge` | Final step only. Select `method` from `squash`, `merge`, `rebase`. GitHub permissions and branch protections still apply. |

## 失败后续跑 / Resuming

- `ok:false` 表示未全部完成。检查 `completed` 和 `stopped`，自动修复的写入结果位于 `receipt`。数组下标从 0 开始。前序步骤不会回滚。网络异常后先重新读 PR，确认请求是否已经生效。
- 头提交变化会停止后续操作。提交和合并使用 GitHub 提供的预期提交校验。其他步骤的检查与实际写入是分开的请求，无法保证中间没有并发修改。
- Never replay an entire failed write sequence blindly. If the commit already landed, run only the outstanding steps via `ping_run` with the refreshed `expectedHead`. CLI exit code 1 and MCP `isError` indicate failure. Per-provider timeouts are 15 minutes. Set the calling client timeout accordingly.

## CI triage

```json
{"name":"ping_triage","arguments":{"pr":"owner/repo#123","compare":["owner/repo#124"]}}
```

`compare` is optional. All references must be distinct and from one repository. Add `expectedHead` to check the primary PR's 40-character commit ID. Private repositories require `includePrivate:true` or `--private` on the CLI. The board restricts the request to a group already in that account's inbox, binds each head, and drops a response if the inbox was refreshed. An identity, head or check change during job downloads stops the comparison. Refresh and inspect again.

`ping.triage/1` contains `counts`, `items`, `at` and `partial`. Each item includes the PR, its head and target commit IDs, the rollup state and its `incidents`. A stable deployment ID can represent several checks. Deployment consoles are linked only for recognized Netlify and Vercel URLs. PING never fetches those URLs.

| Field | Meaning |
| --- | --- |
| `baseline` | `passed`, `failed`, `same-error`, `different-error` or `unavailable`. A missing or ambiguous target check supplies no evidence. |
| `advice` | `upstream` for a matching target error, `shared` for matching peers, `investigate` for a single identified error, `deployment` for a deployment link, or `unknown`. |
| `peers` | Other PRs with the same target branch and revision, failed step and structured error. Matching names alone never qualify. |
| `candidates` | At most three non-draft PRs on the same target branch among the 50 most recently updated open PRs. Their titles mention a related dependency and a potential fix. Review them manually. |
| `log` | `identified`, `unrecognized`, `unavailable`, `mismatch`, `ambiguous-step` or `limit`. `error` includes a recognized dependency or test identifier only. |

Per request the comparison reads at most 75 contexts per commit and 12 distinct GitHub Actions jobs including the target, three workers at a time. Each log is limited to 4 MiB and 18 seconds. Logs stay in process memory. The initial rules recognize certain pinned pip and uv installation errors, npm version errors, Python import errors and pytest failures. `partial` marks truncated checks or unavailable, mismatched or skipped jobs. Only interpret a positive match as a clue. No indicator authorizes a repair, rerun or merge.

## Boundaries

The loopback board reads GitHub and can save local tool preferences on its same-origin settings route. It cannot start repairs or issue GitHub writes. Use a trusted local console or MCP client for these actions. The caller decides authorization. There is no independent login, token store, or second confirmation. The provider can receive PR text, recent comments, failing check names and a bounded patch. Provider sign-in, quotas and data policies apply. PING does not execute arbitrary command strings from an API request. A checkout is not a security sandbox. Repository tests execute local code, and editing tools have their own permissions.

The inbox uses up to 1,000 GitHub search results. For speed it looks at the last four comments, four recent reviews and first 30 threads per PR. Inspection paginates threads and returns up to 30 recent top-level comments, 20 reviews, 10 comments per thread and 200,000 diff characters. Inspect the linked GitHub page if any page flag or truncation indicator is set.

To override a location set `PING_CODEX_BIN`, `PING_CLAUDE_BIN`, `PING_GEMINI_BIN`, `PING_GH_BIN` or `PING_GIT_BIN` to an absolute executable or Node entry point. `PING_WORKSPACE` chooses the parent directory for fresh checkouts. The returned `workspace` is retained for review. `PING_HOME` sets the directory for `settings.json` and local MOO links, defaulting to `~/.ping-pr`.

```json
{"name":"ping_link","arguments":{"pr":"owner/repo#123","job_id":"job-123","thread_id":"example-thread"}}
```

When linking a portable MOO job, include both identifiers. Replace these example values with the IDs from that session.

```json
{"name":"ping_link","arguments":{"pr":"owner/repo#123","job_id":"cx_example","session_id":"moo_example"}}
```

Copy handoff includes `ping_triage` for a failed CI group, `ping_inspect` for the selected PR and `moo_status` for a linked job with a session. The linked status is also returned as `workerStatus` alongside the legacy `status` request. Hand the list to a client connected to the same MOO profile. Older job-only links use `open_codex_monitor` and thread-only links use `codex_read_thread`, which requires history access. Copying makes no tool calls. PING never reads MOO's history or dispatches into a conversation.
