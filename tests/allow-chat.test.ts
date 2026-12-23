import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";

const script = join(import.meta.dirname, "..", "scripts", "allow-chat.mjs");

it("keeps the mapped folder when only the label changes", async () => {
  const home = await mkdtemp(join(tmpdir(), "tda-allow-"));
  const directory = join(home, ".config", "teams-draft-assistant");
  const configPath = join(directory, "config.json");
  await mkdir(directory, { recursive: true });
  await writeFile(configPath, JSON.stringify({ chats: { "48:notes": { label: "old", agent: "kiro", folder: "/projects/app" } } }));
  await promisify(execFile)(process.execPath, [script, "48:notes", "--label", "new"], { env: { ...process.env, HOME: home } });
  const saved = JSON.parse(await readFile(configPath, "utf8")) as { chats: unknown };
  expect(saved.chats).toEqual({ "48:notes": { label: "new", agent: "kiro", folder: "/projects/app" } });
});
