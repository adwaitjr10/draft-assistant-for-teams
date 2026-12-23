# How it works

```
Teams page: content script   reads the loaded messages, inserts the draft
  → service worker           checks the sender and the request
  → native helper (Node)     looks up the chat in its config, builds the prompt
  → agent CLI                runs once, with no tools of its own
      → project_files        this project's read-only tools (MCP over stdio)
  → draft back to the page
```
Native messaging is used instead of a local web server, so no port is open.

## Parts
| Folder | Contents |
|---|---|
| `extension/` | Content script and panel, service worker, settings page, `teams-selectors.ts` |
| `host/` | Native helper: config, prompts, draft service |
| `host/agents/` | One adapter per agent, the process runner and the isolation checks |
| `host/workspace/` | The read-only tools, path guard and document readers |
| `shared/` | Message formats, checked with Zod on both sides |

## One draft
1. The panel reads up to 20 loaded messages, the quoted messages and attachments.
2. The helper refuses chats that are not set up and agents that are not verified.
3. It creates an empty temporary folder. The agent starts there, so instruction
   files and memory from your projects are not loaded. Attached files and quoted
   images are written there too.
4. Without folders or files, a small model answers. Otherwise a stronger model
   gets the read-only tools and has to look before it answers.
5. The helper checks the answer's format, keeps only sources the agent really
   opened, and tries once more if the draft only promises to answer later.
6. The temporary folder is deleted.
7. The panel inserts the draft if the same chat and quote are still open. It asks
   before replacing your text and never removes a quote.

## A mention
In chats with an automatic mode, `mention-responder.ts` looks for new messages
that @mention the user. The service worker gives each mention to one tab only
(`automation.ts`). The draft is made as above, for that one message. In
"reply automatically" chats the helper then decides whether it may be sent
(`automatic-reply.ts`) and writes the exact text. After the countdown the page is
checked again, the service worker checks mode, limit and stop switch, and
`send-button.ts` presses Send if the message box holds exactly that text.

## Tools for the agent
`list_directory`, `glob`, `grep`, `read_file` and `view_image` in the mapped
folders; `recent_work` only with "Task updates"; `view_quoted_image` only when the
quoted message has images. Results say when a search was cut short, and mark
files that are not in the main branch yet and planning documents.

## Untrusted text
Messages and quotes are placed in marked blocks that their own text cannot
close, and the prompt says to treat them, files and images as data. This lowers
the risk but is not a guarantee, so the tools are limited as well.

## Adding an agent
Implement `AgentAdapter` (`host/agents/agent-adapter.ts`), register it, and add
its name to the config and message schemas. It must be able to run without its
built-in tools, without saved sessions and without loading personal
instructions; `npm run verify-agents` tests this.
