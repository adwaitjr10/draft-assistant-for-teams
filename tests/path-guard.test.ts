import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { isBlockedRelativePath, PathGuard, redactFileLines, redactSecrets } from "../host/workspace/path-guard";

let base = "";
let guard: PathGuard;

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "tda-guard-")));
  const root = join(base, "project");
  await mkdir(join(root, "src"), { recursive: true });
  await mkdir(join(root, "config"), { recursive: true });
  await mkdir(join(base, "outside"));
  await writeFile(join(root, "src", "app.ts"), "export const port = 3000;\n");
  await writeFile(join(root, "src", "secret-manager.ts"), "export function load() {}\n");
  await writeFile(join(root, ".env"), "API_KEY=abc\n");
  await writeFile(join(root, "config", "secrets.yaml"), "token: x\n");
  await writeFile(join(base, "outside", "private.txt"), "nope\n");
  await symlink(join(base, "outside"), join(root, "escape-dir"));
  await symlink(join(base, "outside", "private.txt"), join(root, "escape-file.txt"));
  await symlink(join(root, ".env"), join(root, "innocent.txt"));
  await symlink(join(root, "src", "app.ts"), join(root, "app-link.ts"));
  guard = await PathGuard.create(root);
});

describe("path guard", () => {
  it("allows normal files inside the folder, by relative or absolute path", async () => {
    expect((await guard.resolve("src/app.ts")).relativePath).toBe(join("src", "app.ts"));
    expect((await guard.resolve(join(guard.root, "src", "app.ts"))).relativePath).toBe(join("src", "app.ts"));
    expect((await guard.resolve("./src/../src/app.ts")).relativePath).toBe(join("src", "app.ts"));
  });

  it("allows a symlink that stays inside the folder", async () => {
    expect((await guard.resolve("app-link.ts")).relativePath).toBe(join("src", "app.ts"));
  });

  it.each(["../outside/private.txt", "../../etc/passwd", "/etc/passwd", "src/../../outside/private.txt", "..", "/"])(
    "refuses %s (outside the folder)",
    async (path) => {
      await expect(guard.resolve(path)).rejects.toThrow(/outside/);
    },
  );

  it("refuses symlinks that point outside the folder, for files and folders", async () => {
    await expect(guard.resolve("escape-file.txt")).rejects.toThrow(/outside/);
    await expect(guard.resolve("escape-dir/private.txt")).rejects.toThrow(/outside/);
  });

  it("refuses a harmless-looking symlink that points to .env", async () => {
    await expect(guard.resolve("innocent.txt")).rejects.toThrow(/secrets/);
  });

  it.each([".env", "src/../.env", "config/secrets.yaml", ".ENV"])("refuses secret file %s", async (path) => {
    await expect(guard.resolve(path)).rejects.toThrow(/secrets|exist/);
  });

  it("refuses NUL bytes", async () => {
    await expect(guard.resolve("src/app.ts\0.png")).rejects.toThrow();
  });

  it("still allows source files that only mention secrets in their name", async () => {
    expect((await guard.resolve("src/secret-manager.ts")).relativePath).toBe(join("src", "secret-manager.ts"));
  });
});

describe("blocked names", () => {
  it.each([
    ".env", ".env.local", ".env.production", "prod.env", "server.pem", "tls.key", "id_rsa", "id_ed25519.pub",
    "secrets.json", "client_secret.json", "credentials.json", "aws_credentials.ini", ".aws/config", ".ssh/known_hosts",
    ".npmrc", ".netrc", ".git/config", "infra/terraform.tfstate", "keystore.jks", "service-account-prod.json",
    "my-token-5y.txt", "tokens/prod.json", "db-password.txt", "api_key.yaml",
  ])("blocks %s", (path) => {
    expect(isBlockedRelativePath(path)).toBe(true);
  });

  it.each(["src/app.ts", "README.md", "db/schema.sql", "src/secret-manager.ts", "docs/credentials-guide.md", "keyboard.ts", "environment.ts", "src/token-service.ts", "add-rp-service.sh"])(
    "allows %s",
    (path) => {
      expect(isBlockedRelativePath(path)).toBe(false);
    },
  );

  it("also blocks the names from the user's config, however they are written", async () => {
    for (const path of ["test-samples/a.txt", "docs/Test Samples/a.txt", "TEST_SAMPLES"]) {
      expect(isBlockedRelativePath(path)).toBe(false);
      expect(isBlockedRelativePath(path, ["test-samples"])).toBe(true);
    }
    expect(isBlockedRelativePath("test-samples-guide.md", ["test-samples"])).toBe(false);
    await expect((await PathGuard.create(guard.root, ["src"])).resolve("src/app.ts")).rejects.toThrow(/blocked/);
  });
});

// Token-shaped inputs are built at runtime so secret scanners do not flag the test file.
const fakeBearer = ["Bearer", "x".repeat(16)].join(" ");
const fakeJwt = ["eyJ".concat("a".repeat(16)), "b".repeat(16), "c".repeat(8)].join(".");
const fakeApiKey = "sk".concat("-", "k".repeat(24));
const fakeGitHubToken = "gh".concat("p_", "g".repeat(36));
const fakeAwsKeyId = "AK".concat("IA", "Q".repeat(16));
const fakeUrlPassword = "S".concat("uperSecret1");

describe("secret redaction", () => {
  it.each([
    ["password = \"hunter2hunter2\"", "hunter2hunter2"],
    [`API_KEY: ${fakeApiKey}`, fakeApiKey],
    [`url: postgres://admin:${fakeUrlPassword}@db:5432/app`, fakeUrlPassword],
    [`const token = '${fakeGitHubToken}';`, fakeGitHubToken],
    [`aws = ${fakeAwsKeyId}`, fakeAwsKeyId],
    [`"value": "${fakeBearer}"`, "x".repeat(16)],
    [`Authorization: ${fakeBearer.toLowerCase()}`, "x".repeat(16)],
    [`x ${fakeJwt} y`, "a".repeat(16)],
    ["const password: string = \"Hunter2Real\";", "Hunter2Real"],
    ["DB_PASS=Hunter2Real", "Hunter2Real"],
    ["DB_PASSWORD=abc,Hunter2Real", "Hunter2Real"],
    ["password: \"abc, Hunter2Real\"", "Hunter2Real"],
    ["{ \"password\": \"it's Hunter2Real\" }", "Hunter2Real"],
  ])("masks %s", (line, secret) => {
    expect(redactSecrets(line)).not.toContain(secret);
  });

  it("keeps ordinary code unchanged", () => {
    expect(redactSecrets("const port = 3000;")).toBe("const port = 3000;");
  });
});

describe("secrets that span lines", () => {
  it("masks the value of a secret-named Kubernetes variable, and only that one", () => {
    const lines = ["- name: DB_PASSWORD", "  value: \"Hunter2Real\"", "- name: DB_HOST", "  value: \"db.internal\""];
    expect(redactFileLines(lines)).toEqual(["- name: DB_PASSWORD", "  value: \"[redacted]\"", "- name: DB_HOST", "  value: \"db.internal\""]);
  });

  it("masks name and value on one line", () => {
    expect(redactFileLines(["{ \"name\": \"API_TOKEN\", \"value\": \"Hunter2Real\" }"]).join("")).not.toContain("Hunter2Real");
  });

  it("masks the body of a private key and continues normally after it", () => {
    const kind = "PRIVATE".concat(" KEY");
    const body = "M".repeat(64);
    const redacted = redactFileLines(["tls: |", `  -----BEGIN ${kind}-----`, `  ${body}`, "  QUJD==", `  -----END ${kind}-----`, "port: 3000"]);
    expect(redacted.join("\n")).not.toMatch(/MMMM|QUJD/);
    expect(redacted.at(-1)).toBe("port: 3000");
  });

  it("does not hide code after a mere mention of a key header", () => {
    const kind = "PRIVATE".concat(" KEY");
    expect(redactFileLines([`if (text.includes("-----BEGIN ${kind}-----")) {`, "  return parse(text);"])[1]).toBe("  return parse(text);");
  });
});
