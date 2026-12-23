// Prints the extension ID derived from the "key" in extension/manifest.json.
// Chromium ID = first 32 hex chars of SHA-256(public key DER), mapped 0-f -> a-p.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export function extensionIdFromKey(base64Key) {
  const digest = createHash("sha256").update(Buffer.from(base64Key, "base64")).digest("hex");
  return Array.from(digest.slice(0, 32), (character) => String.fromCharCode(97 + Number.parseInt(character, 16))).join("");
}

export async function readExtensionId(rootDirectory) {
  const manifest = JSON.parse(await readFile(join(rootDirectory, "extension", "manifest.json"), "utf8"));
  if (typeof manifest.key !== "string" || manifest.key === "") {
    throw new Error("extension/manifest.json has no key. Run: node scripts/generate-extension-key.mjs");
  }
  return extensionIdFromKey(manifest.key);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), "..");
  process.stdout.write(`${await readExtensionId(rootDirectory)}\n`);
}
