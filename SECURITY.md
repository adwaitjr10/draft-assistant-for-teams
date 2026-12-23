# Security

## Reporting a problem
Please do not open a public issue. Use "Report a vulnerability" in the Security
tab of this repository. This is a personal project, so there is no guaranteed
response time.

## What it protects against
Chat messages, files and images can contain text that tries to give the agent
orders. The design assumes some of it will.

| Rule | How it is enforced |
|---|---|
| Sends only automatic replies you turned on | One file, `send-button.ts`, can press Send, and only the mention code may use it; `scripts/check-no-send.mjs` fails the build otherwise |
| Automatic replies are limited | Off by default. The helper decides what may go out; countdown, one reply per mention, 5 an hour per chat, and a stop switch |
| The agent can only read | All built-in agent tools are off. It gets only this project's read-only tools |
| Only the folders of this chat | The helper picks them from its own config by chat ID. Paths are resolved, including links, and must stay inside |
| Secret files stay closed | `.env`, keys, credential files and names in `blockedNames` are refused; passwords and tokens in text are masked |
| The Teams page has no control | It cannot choose folders, agents or settings. Requests are checked on both sides |
| A changed agent is not trusted | `npm run verify-agents` tests the agent and records its fingerprint |
| Nothing private in logs | Logs hold sizes, times and results, never messages, drafts or file names |

## What it does not protect against
- Whatever the agent reads goes to its provider.
- Masking finds common patterns only. Images are never masked.
- An instruction hidden in a message or file can still make a draft wrong or
  misleading. Read every draft before you send it.
- With automatic replies nobody reads it first. People in the chat can ask for
  anything in the mapped folders, and a hidden instruction can end up in a sent
  message. Use this only with people who may see everything in those folders.
- If the computer or helper stops in the middle of a draft, its temporary folder
  can remain until macOS clears it.
- Someone who already controls your computer account.
