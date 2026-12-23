<div align="center">

<img src="extension/icons/logo.svg" width="88" alt="">

# Draft Assistant for Microsoft Teams

**Replies drafted from your own project files. You stay in control of what is sent.**

[![Check](https://github.com/adwaitjr10/draft-assistant-for-teams/actions/workflows/check.yml/badge.svg)](https://github.com/adwaitjr10/draft-assistant-for-teams/actions/workflows/check.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-4f46e5.svg)](LICENSE)
![Platform: macOS](https://img.shields.io/badge/platform-macOS-555.svg)
![Node 22+](https://img.shields.io/badge/node-22%2B-3c873a.svg)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-22b573.svg)](CONTRIBUTING.md)

[Install](#install) · [Use](#use) · [Privacy](#before-you-use-it-at-work) · [How it works](docs/architecture.md) · [Contribute](CONTRIBUTING.md)

<img src="docs/images/demo.png" width="820" alt="A chat with a quoted question. The panel shows a draft with the files it came from, and the same draft is in the message box, not sent.">

<sub>Demo page with invented data.</sub>

</div>

People ask you the same kind of questions in Teams all day: where is this, how
does that work, why did it fail. The answers are in your code and documents.
This browser extension lets an AI agent on your own computer (Claude Code or
Kiro CLI) look them up and write the reply into the message box. You check it
and send it yourself. If you want, it can also answer @mentions on its own.

- **You press Send.** Automatic replies are off unless you turn them on for a chat.
- **Shows its sources.** You see which files and lines an answer came from.
- **Read-only.** The agent can only read, and only in the folders you chose for that chat.
- **No server of ours.** No extra account and no open port. The agent uses your own login.

## What it does
- Drafts a reply in the language and tone of the chat (English, Hindi, Hinglish
  and others).
- Answers from up to five folders per chat: code, Word, Excel, PowerPoint, PDF,
  draw.io and images. The panel lists the files and lines it used.
- Answers one particular message when you use "Reply with quote" in Teams.
- Reads files you attach in the panel, and images in a quoted message if you
  turn that on.
- Answers "any update?" from your own recent git commits, if you turn that on.
- Works only in chats you set up.
- When someone @mentions you, can prepare a draft or reply automatically (both off
  by default, see [Automatic replies](#automatic-replies)).

## Before you use it at work
Everything the agent reads is sent to the provider of the agent you chose
(Anthropic or AWS), under your own account and its terms:
- up to 20 recent messages of the open chat, with the senders' names;
- the parts of your folders, attached files and images that the agent opens.

Make sure your employer and the people in the chat are fine with that. Files
that look like secrets are blocked and obvious passwords in text are masked,
but this cannot catch everything, and text inside images cannot be masked. See
[SECURITY.md](SECURITY.md).

## Requirements
- macOS. Tested with Brave; Chrome may work but is not tested.
- Node.js 22 or newer.
- [Claude Code](https://claude.com/claude-code) or Kiro CLI, installed and logged in.
- Teams in the browser (`teams.cloud.microsoft` or `teams.microsoft.com`), not
  the desktop app.

## Install
```sh
git clone https://github.com/adwaitjr10/draft-assistant-for-teams.git
cd draft-assistant-for-teams
npm install
npm run install-host      # builds everything and registers the local helper
npm run verify-agents     # checks that the agent cannot use other tools (makes a few paid agent calls)
```
Then open `brave://extensions`, turn on Developer mode, choose "Load unpacked"
and select `dist/extension`. Reload the Teams tab.

Run `npm run verify-agents` again whenever the agent updates itself; until then
the helper refuses to use the changed agent.

## Use
1. Open a chat. The first time, press "Set up this chat": describe what the chat
   is about and, optionally, add folders.
2. Press "Draft reply" (or Alt+Shift+D). Edit the draft, or type an instruction
   such as "make it shorter" and press Regenerate.
3. Check the text in the message box and press Send yourself.

| To | Do this |
|---|---|
| Answer one message | "Reply with quote" in Teams, then "Draft reply" |
| Have a file read | "Attach file", or drop it on the panel (3 files, 10 MB together) |
| Read images in quoted messages | Settings → "Read images" for that chat |
| Answer questions about your progress | Settings → "Task updates" for that chat, and your name as `userDisplayName` in the config |
| Move the panel | Drag its header; double-click to reset |

Attached files and images are kept in a temporary folder and deleted after each
draft. Your own files are never changed.

## Automatic replies
> **Experimental.** Tested automatically, but not yet for long in real chats. Try it
> in a small test group first.

Settings → "When someone @mentions you", for each chat:

- **Prepare a draft:** the draft waits in the panel and you get a notification.
- **Reply automatically:** after a 30-second countdown the reply is sent in your
  name, without your review:

  > [Asha Bot · automatic reply]<br>
  > Open Patch Runs and set the Status filter to "Failed".
  >
  > Source: operations-guide.docx (lines 40-52)<br>
  > Asha Bot can make mistakes.

Only confident answers with a checked source are sent, at most 5 an hour per
chat. Questions about live status or failures, unclear questions and messages
with files stay drafts. "Stop all" in the panel stops it in every chat.

Know the risks before you turn it on: an answer can be wrong, and **anyone in
the chat can get information from the mapped folders by mentioning you**. Do not
use it in chats with clients or outsiders. It works only while the chat is open
in a Teams tab and the computer is awake.

## Configuration
`~/.config/teams-draft-assistant/config.json`, created by the installer:

| Key | Meaning |
|---|---|
| `userDisplayName` | Your name as Teams shows it, so your own messages are recognised |
| `defaultAgent` | `claude` or `kiro` |
| `agents.<name>.model` | Small model for chats without folders |
| `agents.<name>.codebaseModel` | Stronger model for chats with folders |
| `blockedNames` | Extra file and folder names no agent may read |
| `timeoutMilliseconds` | Longest time for one draft |

## Limits
- Teams can change its page at any time and break reading or inserting.
- No live data: for "is it down?" the draft says how to check, never a status.
- Scanned PDFs have no text to read. Teams shows chat images scaled down, so
  small text may be unreadable; attach the original instead.
- Only messages loaded on the page are read.

## Uninstall
```sh
npm run uninstall-host
```
Then remove the extension in `brave://extensions`.

## Questions
**Does it work in the Teams desktop app?** No, only in the browser.

**Windows or Linux?** Not yet. The installer and some safety rules are for macOS.
Help is welcome.

**Can it reply automatically?** Yes, to @mentions, in chats where you turn it on.
See [Automatic replies](#automatic-replies).

**What does it cost?** The extension is free. Drafts use your own Claude Code or
Kiro plan; the panel shows the cost of each draft when the agent reports it.

## Contributing
Bug reports and pull requests are welcome. Start with
[CONTRIBUTING.md](CONTRIBUTING.md). Every pull request is checked automatically
before review.

## License
[MIT](LICENSE). Not affiliated with or endorsed by Microsoft, Anthropic or
Amazon. Microsoft Teams is a trademark of Microsoft.
