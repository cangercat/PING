# PING · 小叮

[简体中文](README.md) · English · [Download for Windows and macOS](https://github.com/cangercat/PING/releases/latest/download/PING.zip) · [SHA-256](https://github.com/cangercat/PING/releases/latest/download/SHA256SUMS.txt) · [JSON and MCP examples](API.md)

**PR Inbox & Notification Gateway** groups follow-up work across repositories and lets a trusted client carry out a sequence of PR actions through the signed-in GitHub CLI.

Find the pull requests that need a reply, a conflict resolved or a closer look at CI. Compare checks on demand to see whether several pull requests hit the same dependency failure.

## Install with an AI assistant

Sign in yourself with `gh auth login` in your terminal. Keep tokens out of chat.

```text
Get PING.zip from https://github.com/cangercat/PING/releases/latest and verify it against SHA256SUMS.txt from that release, extract it into its own folder, check Node.js 20+ and GitHub CLI, run node ping.mjs --help inside PING and tell me how to start it, leaving sign-in to me.
```

![Sample inbox with a matching installation error and a possible fix](docs/triage-en.png)

## Start

Install [Node.js 20+](https://nodejs.org/) and [GitHub CLI](https://cli.github.com/). Sign in with `gh auth login` once if needed. Extract the whole package, launch `Start PING.cmd` on Windows or `Start PING.command` on macOS, or run `node ping.mjs board` in the extracted directory. Keep the terminal open. Ctrl+C stops the local service. No npm install is needed.

- Choose **Attention** for requested changes, recent conversations, failed checks and conflicts. These are follow-up hints, not unread status.
- Matching check names within a repository share one group when there are no other signals. Open the group to inspect individual PRs.
- Press `/` to search. Open an item for details and use Back or Esc on a small screen. Enable desktop notifications when desired. The board refreshes every five minutes while open.
- **Copy handoff** produces read-only tool calls, including MOO references if you linked a job or thread through `ping_link`.

The board binds to loopback with a random local address. Keep the URL private. Public open PRs authored by the signed-in user on GitHub.com are the default scope. Use `node ping.mjs board --private` to include private work. Keep reports inside the intended audience.

## Investigate failed checks

Open **Checks failed**, pick a group and choose **Investigate checks**. PING fetches job logs on demand. It compares the PR head with the target branch and groups checks that point to the same Netlify or Vercel deployment within a PR.

- **Investigate together** means several PRs targeting the same revision show the same recognized error at the same step. Check one before changing the others.
- **Check upstream first** means the target branch shows the same error. Follow the target link for evidence. A possible fix is an open PR whose title mentions the dependency and a fix. Verify the change before relying on it.
- **Inspect this change** means PING found a specific error without a confirmed match. The PR may still be unrelated.
- **Insufficient evidence** means a log, a specific failed step or a recognized error was missing. Open the original check.

Each batch covers up to eight PRs in one repository and twelve jobs. PING parses logs locally in memory and returns a package, version or test identifier without saving the log. Comparing checks never reruns a job, changes a PR or starts a model. The [`ping_triage` API](API.md#ci-triage) and CLI use the same checks.

```sh
node ping.mjs triage "owner/repo#123" "owner/repo#124"
```

## Set up once

The board only needs Node.js to start. Open **Settings** even if GitHub CLI is missing. The inbox needs authenticated `gh`. Repairs additionally require Git and a provider.

- **Use a local assistant.** Give it [AI-SETUP.md](AI-SETUP.md). It can run `node ping.mjs config get` or use `ping_config` to inspect, validate and save a profile. Settings can generate an MCP snippet with the paths for this machine.
- **Set it up yourself.** Choose a provider and save. If detection fails, click **Copy prompt**, send it to an assistant that can inspect this computer, paste the JSON response and click **Check and apply**. A chat without local access needs your lookup results. Expand the path options to override a location directly.

Use trusted installations only. PING checks file names and paths without verifying sign-in or calling models. Keep credentials out of configuration. Failed validation leaves the old profile untouched. The next request reads the saved settings.

## Repair a pull request

Install Git and one supported provider CLI. Sign in with its account. `node ping.mjs doctor` checks executable availability. Provider charges or quotas may apply.

```sh
node ping.mjs inspect "owner/repo#123" --diff
node ping.mjs fix "owner/repo#123" --provider codex --task "Handle empty input without changing existing behavior" --test node
```

PING clones the source branch into a new directory and verifies the expected commit. By default a provider proposes exact text replacements and PING applies them only to unique matches. Use `--mode edit` for direct edits in the copy. The original checkout is left in place. The result includes the workspace path, files, verification status and any failing stage. Keep or remove the temporary copy after reviewing it.

The default `--test diff` checks Git whitespace only. Choose `node`, `npm` or `pytest` to run a project suite. Optional `--install npm-ci` installs dependencies without package lifecycle scripts. To publish a validated patch to the source branch, pass `--publish --message "Commit summary"`. The JSON and MCP interfaces also support follow-up actions.

## Connect a client

Adapt [mcp.example.json](mcp.example.json) with an absolute path to `ping.mjs`. Run `node ping.mjs mcp` for stdio or `node ping.mjs schema` for the tool definitions. See [API.md](API.md) for workflows, limits and recovery.

The caller is responsible for authorization. PING can perform writes with the current gh identity without another prompt. Connect only trusted clients. Treat PR text, logs and repo contents as untrusted input. A provider may receive code, diffs and review content. A separate directory keeps edits apart from your checkout but does not contain malicious processes. Run tests and editing tools only on trusted code.

## Verify

From the source checkout, run `npm ci --ignore-scripts` and `npm test`, then `node test/board.mjs` with Chrome or Edge installed. Tests use local Git fixtures, simulated writes and simulated providers. `python package.py` builds the ZIP and checks the extracted CLI and MCP server. See the [verification notes](VERIFICATION.md). MIT license.
