// One-time: creates an RSA key pair, writes the public key into
// extension/manifest.json as "key" (gives a stable extension ID) and stores the
// private key outside the repo. The private key is only needed to pack a .crx.
import { generateKeyPairSync } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { extensionIdFromKey } from "./extension-id.mjs";

const rootDirectory = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(rootDirectory, "extension", "manifest.json");
const privateKeyDirectory = join(homedir(), ".config", "teams-draft-assistant");
const privateKeyPath = join(privateKeyDirectory, "extension-private-key.pem");

const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
if (typeof manifest.key === "string" && !process.argv.includes("--force")) {
  process.stderr.write(`Manifest already has a key (ID ${extensionIdFromKey(manifest.key)}). Use --force to replace it.\n`);
  process.exit(1);
}

const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicKeyBase64 = publicKey.export({ type: "spki", format: "der" }).toString("base64");

await mkdir(privateKeyDirectory, { recursive: true, mode: 0o700 });
await writeFile(privateKeyPath, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "w" });

const updatedManifest = { ...manifest, key: publicKeyBase64 };
await writeFile(manifestPath, `${JSON.stringify(updatedManifest, null, 2)}\n`);

process.stderr.write(`Private key saved to ${privateKeyPath}\n`);
process.stdout.write(`${extensionIdFromKey(publicKeyBase64)}\n`);
