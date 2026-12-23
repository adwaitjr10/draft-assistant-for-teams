// Adds or updates a chat on the host allowlist (~/.config/teams-draft-assistant/config.json).
// Usage: node scripts/allow-chat.mjs "<chat id>" [--label "what this chat is about"] [--agent claude|kiro]
//        node scripts/allow-chat.mjs --remove "<chat id>"
// The chat id is shown by the extension's "Show chat ID" button.
import { readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const configPath = join(homedir(), ".config", "teams-draft-assistant", "config.json");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { label: { type: "string" }, agent: { type: "string" }, remove: { type: "boolean", default: false } },
});

const chatId = positionals[0]?.trim();
if (chatId === undefined || chatId === "" || chatId.length > 300) {
  process.stderr.write("Usage: node scripts/allow-chat.mjs \"<chat id>\" [--label \"...\"] [--agent claude|kiro]\n");
  process.exit(1);
}
// Group and meeting chat IDs end in "@thread.v2" (or similar); a missing "@" usually means a cut-off copy.
if (chatId.startsWith("19:") && !chatId.includes("@") && !values.remove) {
  process.stderr.write(`Warning: "${chatId}" looks cut off (no "@thread..." part). Use "Copy chat ID" in the panel.\n`);
}
if (values.agent !== undefined && !["claude", "kiro"].includes(values.agent)) {
  process.stderr.write("--agent must be claude or kiro\n");
  process.exit(1);
}

const config = JSON.parse(await readFile(configPath, "utf8"));
config.chats ??= {};
if (values.remove) {
  delete config.chats[chatId];
} else {
  const existing = config.chats[chatId] ?? { label: "", agent: null };
  // Keeps every other setting, such as the mapped folder.
  config.chats[chatId] = {
    ...existing,
    label: values.label ?? existing.label,
    agent: values.agent ?? existing.agent,
  };
}
const temporaryPath = `${configPath}.${process.pid}.tmp`;
await writeFile(temporaryPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
await rename(temporaryPath, configPath);
process.stdout.write(`${values.remove ? "Removed" : "Allowed"} chat. Allowlist size: ${Object.keys(config.chats).length}\n`);
