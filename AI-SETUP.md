# PING setup for local assistants · 本机助手配置说明

Use this guide when asked to set up PING. 配置任务只涉及本机程序位置和用户指定的修复偏好。不要读取凭据、调用模型、提交 PR 或执行项目测试。

## Direct setup

1. Open the directory containing `ping.mjs`. Run `node ping.mjs config get` or call `ping_config` with `{"action":"get"}`. Use the returned `checks` to identify missing programs. Keep returned paths and the `mcp` launch snippet local.
2. The GitHub inbox needs `gh`. A repair also needs Git and the selected provider. Node is the running interpreter. Use `codex`, `claude` or `gemini` as the provider. Respect the requested provider. If automatic selection is requested, `node ping.mjs config auto` or `{"action":"auto"}` keeps an available preference, then checks Codex, Claude Code and Gemini CLI in that order. No provider is contacted.
3. Use only verified programs already installed on this computer. For a missing path, check the OS locations below. If unable to inspect the computer, ask for the lookup results. Never guess a location, use a checkout-supplied executable, extract credentials, or install software as part of path discovery.
4. Use `validate` to preview the merged profile. Apply the same document with `apply`. Re-read `get`. Check `saved` on the apply result and inspect `missing`, `inboxAvailable` and `repairAvailable`. These describe executable availability only. Account sign-in is separate.
5. Tell the user which programs are available and which are missing. Neither installation nor login is implied. Do not invoke `ping_fix` just to test setup.

### Lookup examples

Windows PowerShell

```powershell
Get-Command -All gh,git,codex,claude,gemini,npm,python -ErrorAction SilentlyContinue | Select-Object Name,Source
Get-AppxPackage -Name OpenAI.Codex | ForEach-Object { Join-Path $_.InstallLocation 'app/resources/codex.exe' } | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf }
```

macOS and Linux

```sh
for tool in gh git codex claude gemini npm python3
do
  command -v "$tool"
done
```

Use trusted absolute paths. Windows npm wrappers such as `gemini.cmd` are mapped to known package entry points. PING never runs the wrapper text. Automatic discovery copes better with versioned installations. Prefer it when a path is already found.

### One document for both flows

```json
{"format":"ping.settings/1","provider":"codex","mode":"patch","test":"diff","paths":{}}
```

Only `format` is required. Include only fields the user requested to change. `paths` may contain `gh`, `git`, `codex`, `claude`, `gemini`, `npm` or `python`. Use forward slashes or JSON-escaped backslashes. Omit entries already detected. Set an entry to `null` to restore discovery. Valid modes are `patch` and `edit`. Valid tests are `diff`, `node`, `npm` and `pytest`. Keep `patch` and `diff` unless the user requests checkout edits or project execution.

Never send paths in PR comments. No tokens, commands, installation flags, permissions, publication, merge or follow-up settings belong in the document. A local file check cannot establish the publisher or safety of a binary.

### CLI and MCP

From PowerShell 7, with Codex already detected

```powershell
$config = '{"format":"ping.settings/1","provider":"codex","paths":{}}'
$config | node .\ping.mjs config validate
if ($LASTEXITCODE -eq 0) { $config | node .\ping.mjs config apply }
node .\ping.mjs config get
```

MCP tools/call parameters

```json
{"name":"ping_config","arguments":{"action":"validate","config":{"format":"ping.settings/1","provider":"codex","paths":{}}}}
```

Change `validate` to `apply` to persist. Read `issues[].field` and `issues[].code` on failure. All settings remain unchanged if validation fails. A new request reads the latest profile. Existing tasks keep their original settings. A `PING_<PROGRAM>_BIN` environment override has priority. Local profiles live in `PING_HOME` or `~/.ping-pr/settings.json`. Keep the same `PING_HOME` in the board and the client.

## Assisted paste · 人工粘贴

选择「设置 → 复制提示词」。只向能访问本机的助手提供这段提示词。纯网页聊天看不到本机文件时，可提供上方查询命令返回的程序名和路径，注意路径可能包含用户名。

When the user asks for a pasteable answer, return a single `ping.settings/1` JSON object. Use the provider and options from their prompt. Add verified absolute paths to `paths`. Omit explanations and Markdown fences. If a required location is unknown, request the missing information before returning JSON. The user pastes the reply into **Settings → Check and apply**. The board accepts plain JSON and one fenced JSON block.

完整配置只保存在本机。校验不会执行粘贴的命令。应用新的 `gh` 路径时，收件箱可通过它刷新 PR。只使用可信来源安装的程序。
