// Fails the build if extension code contains anything that could send a
// message: keyboard events, Enter, form submission, or programmatic clicks.
// Exceptions: the outline download in dom-skeleton.ts, and send-button.ts, which
// sends automatic replies and may only be used by mention-responder.ts.
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), "..");
const scannedDirectories = ["extension", "shared"];

const forbiddenPatterns = [
  { pattern: /KeyboardEvent/, reason: "keyboard events" },
  { pattern: /\bkey(down|up|press)\b/, reason: "keyboard events" },
  { pattern: /["']Enter["']/, reason: "Enter key" },
  { pattern: /\bkeyCode\b|\bwhich\s*:/, reason: "key codes" },
  { pattern: /requestSubmit|\.submit\s*\(/, reason: "form submission" },
  { pattern: /\.click\s*\(/, reason: "programmatic click" },
  { pattern: /new\s+(Mouse|Pointer)Event/, reason: "synthetic mouse events" },
  { pattern: /sendMessageCommands|newMessageCommands-send|data-tid=\\?["']?send/i, reason: "reference to the Send button" },
  { pattern: /send-button["']|sendAutomaticReply/, reason: "use of send-button.ts" },
];

const contentFile = (name) => join("extension", "content", name);
const allowed = new Map([
  [contentFile("dom-skeleton.ts"), new Set(["programmatic click"])],
  [contentFile("send-button.ts"), new Set(["programmatic click", "reference to the Send button", "use of send-button.ts"])],
  [contentFile("mention-responder.ts"), new Set(["use of send-button.ts"])],
]);

async function listSourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && /\.(ts|js|mjs)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

const violations = [];

for (const directory of scannedDirectories) {
  const absoluteDirectory = join(rootDirectory, directory);
  const files = await listSourceFiles(absoluteDirectory).catch(() => []);
  for (const file of files) {
    const relativePath = relative(rootDirectory, file);
    const lines = (await readFile(file, "utf8")).split("\n");
    lines.forEach((line, index) => {
      for (const { pattern, reason } of forbiddenPatterns) {
        if (pattern.test(line) && !allowed.get(relativePath)?.has(reason)) {
          violations.push(`${relativePath}:${index + 1} ${reason}: ${line.trim()}`);
        }
      }
    });
  }
}

if (violations.length > 0) {
  process.stderr.write(`check-no-send failed:\n${violations.join("\n")}\n`);
  process.exit(1);
}

process.stderr.write("check-no-send passed\n");
