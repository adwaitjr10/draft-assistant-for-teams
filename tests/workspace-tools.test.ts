import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { existsSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import { PathGuard } from "../host/workspace/path-guard";
import { globToRegExp, WorkspaceTools } from "../host/workspace/workspace-tools";

const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
let root = "";
let auditLog = "";
let tools: WorkspaceTools;

beforeAll(async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "tda-tools-")));
  root = join(base, "project");
  auditLog = join(base, "reads.jsonl");
  await mkdir(join(root, "db", "migrations"), { recursive: true });
  await mkdir(join(root, "node_modules", "lib"), { recursive: true });
  await writeFile(join(root, "db", "migrations", "001_init.sql"), "CREATE TABLE patch_runs (\n  id INTEGER,\n  status TEXT\n);\n");
  await writeFile(join(root, "db", "config.ts"), "export const password = \"SuperSecretValue\";\nexport const host = \"db\";\n");
  await writeFile(join(root, "node_modules", "lib", "index.js"), "CREATE TABLE should_not_be_found;\n");
  await writeFile(join(root, ".env"), "CREATE TABLE env_secret;\n");
  await writeFile(join(root, "db", "diagram.png"), pngBytes);
  await mkdir(join(root, "original"));
  await writeFile(join(root, "original", "scan.png"), pngBytes);
  await writeFile(join(root, "db", "deployment.yaml"), "env:\n  - name: DB_PASSWORD\n    value: \"SuperSecretValue\"\n");
  tools = new WorkspaceTools([{ name: "project", guard: await PathGuard.create(root) }], auditLog);
});

describe("workspace tools", () => {
  it("lists folders without blocked entries", async () => {
    const listing = await tools.listDirectory(".");
    expect(listing).toContain("db/");
    expect(listing).not.toContain(".env");
  });

  it("finds files by glob, skipping node_modules and secrets", async () => {
    expect(await tools.glob("**/*.sql")).toBe(join("db", "migrations", "001_init.sql"));
    expect(await tools.glob("*.js")).toBe("(no files match)");
  });

  it("greps with line numbers, never inside .env or node_modules, and records hits", async () => {
    const result = await tools.grep("create table");
    expect(result).toContain(`${join("db", "migrations", "001_init.sql")}:1:`);
    expect(result).not.toContain("env_secret");
    expect(result).not.toContain("should_not_be_found");
    expect(await readFile(auditLog, "utf8")).toContain("001_init.sql");
  });

  it("reads numbered lines and redacts inline secrets", async () => {
    const content = await tools.readFile("db/config.ts");
    expect(content).toContain("1: export const password = \"[redacted]\";");
    expect(content).not.toContain("SuperSecretValue");
    expect(content).toContain("2: export const host");
  });

  it("redacts a value whose secret name is on the line before, in partial reads and grep", async () => {
    expect(await tools.readFile("db/deployment.yaml", 3, 3)).toContain("[redacted]");
    const hits = await tools.grep("value:", "db");
    expect(hits).toContain("db/deployment.yaml:3:");
    expect(hits).not.toContain("SuperSecretValue");
  });

  it("refuses .env and paths outside the folder", async () => {
    await expect(tools.readFile(".env")).rejects.toThrow();
    await expect(tools.readFile("../reads.jsonl")).rejects.toThrow(/outside/);
    await expect(tools.grep("x", "..")).rejects.toThrow(/outside/);
  });

  it("shows real images only, never from outside or customer folders, and records them", async () => {
    expect(await tools.viewImage("db/diagram.png")).toEqual({ mimeType: "image/png", data: pngBytes.toString("base64") });
    expect(await readFile(auditLog, "utf8")).toContain("{\"path\":\"db/diagram.png\",\"startLine\":1,\"endLine\":1}");
    await expect(tools.viewImage("db/config.ts")).rejects.toThrow(/Not a PNG/);
    await expect(tools.viewImage("original/scan.png")).rejects.toThrow(/customer data/);
    await expect(tools.viewImage("../x.png")).rejects.toThrow(/outside/);
  });

  it("says so when results, files or matches were left out", async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "tda-limits-")));
    await writeFile(join(base, "many.txt"), "needle\n".repeat(45));
    await writeFile(join(base, "large.log"), `needle\n${"x".repeat(1024 * 1024)}`);
    await writeFile(join(base, "large.bin"), Buffer.alloc(1024 * 1024 + 10));
    const limited = new WorkspaceTools([{ name: "project", guard: await PathGuard.create(base) }], null);
    const result = await limited.grep("needle");
    expect(result).toContain("many.txt: … 15 more matches in this file");
    expect(result).toContain("[!] Not searched, too large: large.log.");
    expect(await limited.grep("absent")).toMatch(/^\[!\] Not searched.*\n\(no matches\)$/);
    for (let index = 0; index < 205; index += 1) {
      await writeFile(join(base, `file-${index}.txt`), "needle\n");
    }
    expect(await limited.glob("*.txt")).toMatch(/^\[!\] Search in .* stopped early \(too many results\)/);
    expect(await limited.glob("file-1.txt")).toBe("file-1.txt");
  });

  it("rejects overly long patterns", async () => {
    await expect(tools.grep("a".repeat(500))).rejects.toThrow(/too long/);
  });
});

describe("several folders", () => {
  let both: WorkspaceTools;
  let log = "";

  beforeAll(async () => {
    const base = await realpath(await mkdtemp(join(tmpdir(), "tda-tools-")));
    log = join(base, "reads.jsonl");
    for (const folder of ["one", "two"]) {
      await mkdir(join(base, folder, "docs"), { recursive: true });
      await writeFile(join(base, folder, "docs", "notes.md"), `needle in ${folder}\n`);
    }
    await writeFile(join(base, "one", "many.txt"), "needle\n".repeat(500));
    await mkdir(join(base, "two", "original"));
    await writeFile(join(base, "two", "original", "customer.txt"), "needle customer data\n");
    both = new WorkspaceTools([
      { name: "code", guard: await PathGuard.create(join(base, "one")) },
      { name: "delivery", guard: await PathGuard.create(join(base, "two")) },
    ], log);
  });

  it("lists the folder names at the top and prefixes paths", async () => {
    expect(await both.listDirectory(".")).toBe("code/\ndelivery/");
    expect(await both.listDirectory("delivery")).toBe("docs/");
    expect(await both.readFile("delivery/docs/notes.md")).toContain("needle in two");
    expect(await readFile(log, "utf8")).toContain("\"delivery/docs/notes.md\"");
  });

  it("searches all folders, and a folder with many hits does not hide the other", async () => {
    const hits = await both.grep("needle");
    expect(hits).toContain("code/many.txt:1:");
    expect(hits).toContain("delivery/docs/notes.md:1:");
    expect(await both.glob("docs/*.md")).toBe("code/docs/notes.md\ndelivery/docs/notes.md");
    expect(await both.glob("delivery/**/*.md")).toBe("delivery/docs/notes.md");
  });

  it("never shows unmasked customer folders", async () => {
    expect(await both.grep("customer data")).toBe("(no matches)");
    await expect(both.readFile("delivery/original/customer.txt")).rejects.toThrow(/customer data/);
  });

  it.each(["../two/docs/notes.md", "code/../../two/docs/notes.md", "delivery/../one/docs/notes.md", "/etc/passwd", "code//etc/passwd", "other/x"])("refuses %s", async (path) => {
    await expect(both.readFile(path)).rejects.toThrow(/outside/);
  });
});

describe("glob matching", () => {
  it.each([
    ["**/*.sql", "db/migrations/001.sql", true],
    ["*.sql", "db/x.sql", true],
    ["db/*.ts", "db/config.ts", true],
    ["db/*.ts", "db/sub/config.ts", false],
    ["**/{models,schema}.py", "app/models.py", true],
    ["src/**", "src/a/b.ts", true],
    ["{*.sql,*.ts}", "db/a.ts", true],
    ["{src,db}/**/*.ts", "db/x/a.ts", true],
    ["{*.sql,*.ts}", "db/a.js", false],
  ])("%s matches %s: %s", (pattern, path, expected) => {
    expect(globToRegExp(pattern).test(path)).toBe(expected);
  });
});

const serverScript = join(import.meta.dirname, "..", "dist", "host", "workspace-server.mjs");

describe.runIf(existsSync(serverScript))("workspace MCP server over stdio", () => {
  it("offers exactly the five read-only tools and enforces the guard", async () => {
    const client = new Client({ name: "test", version: "1" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [serverScript, "--root", `project=${root}`] }));
    try {
      const listed = await client.listTools();
      expect(listed.tools.map((tool) => tool.name).sort()).toEqual(["glob", "grep", "list_directory", "read_file", "view_image"]);
      expect(listed.tools.every((tool) => tool.annotations?.readOnlyHint === true)).toBe(true);
      const blocked = await client.callTool({ name: "read_file", arguments: { path: ".env" } });
      expect(blocked.isError).toBe(true);
      const escaped = await client.callTool({ name: "read_file", arguments: { path: "/etc/passwd" } });
      expect(escaped.isError).toBe(true);
      const allowed = await client.callTool({ name: "read_file", arguments: { path: "db/migrations/001_init.sql" } });
      expect(JSON.stringify(allowed.content)).toContain("patch_runs");
      const image = await client.callTool({ name: "view_image", arguments: { path: "db/diagram.png" } });
      expect(image.content).toEqual([{ type: "image", mimeType: "image/png", data: pngBytes.toString("base64") }]);
    } finally {
      await client.close();
    }
  });
});
