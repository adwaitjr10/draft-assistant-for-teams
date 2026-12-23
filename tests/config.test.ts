import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { agentForChat, hostConfigSchema, loadConfig, saveConfig, saveVerification } from "../host/config";

describe("host config", () => {
  it("fills defaults", () => {
    const config = hostConfigSchema.parse({ agents: {} });
    expect(config).toMatchObject({ defaultAgent: "claude", timeoutMilliseconds: 90_000, chats: {} });
  });

  it("rejects relative agent paths and unknown agents or fields", () => {
    expect(() => hostConfigSchema.parse({ agents: { claude: { binary: "claude", model: "haiku" } } })).toThrow();
    expect(() => hostConfigSchema.parse({ agents: { agy: { binary: "/x", model: "m" } } })).toThrow();
    expect(() => hostConfigSchema.parse({ agents: {}, folders: {} })).toThrow();
  });

  it("uses the per-chat agent, else the default, and nothing for unknown chats", () => {
    const config = hostConfigSchema.parse({ agents: {}, chats: { a: { agent: "kiro" }, b: {} } });
    expect(agentForChat(config, "a")).toBe("kiro");
    expect(agentForChat(config, "b")).toBe("claude");
    expect(agentForChat(config, "c")).toBeNull();
  });

  it("reads the older single folder as a list and drops an empty one", () => {
    const config = hostConfigSchema.parse({ agents: {}, chats: { a: { folder: "/projects/app" }, b: { folder: null } } });
    expect(config.chats["a"]?.folders).toEqual([{ name: "project", path: "/projects/app" }]);
    expect(config.chats["b"]?.folders).toEqual([]);
  });

  it("rejects duplicate folder names, bad names and more than five folders", () => {
    const parse = (names: string[]) => hostConfigSchema.safeParse({ agents: {}, chats: { a: { folders: names.map((name) => ({ name, path: "/p" })) } } }).success;
    expect(parse(["code", "delivery"])).toBe(true);
    expect(parse(["code", "code"])).toBe(false);
    expect(parse(["../code"])).toBe(false);
    expect(parse(["a", "b", "c", "d", "e", "f"])).toBe(false);
  });
});

describe("saving a verification", () => {
  it("keeps settings saved while the verification was running", async () => {
    const path = join(await mkdtemp(join(tmpdir(), "tda-config-")), "config.json");
    const verified = { realPath: "/bin/agent", size: 1, modifiedMilliseconds: 1, verifiedAt: "now" };
    await saveConfig(hostConfigSchema.parse({ agents: { claude: { binary: "/bin/agent", model: "m" } }, chats: { "chat-new": { label: "Saved meanwhile" } } }), path);
    await saveVerification("claude", "/bin/agent", verified, path);
    expect(await loadConfig(path)).toMatchObject({ agents: { claude: { verified } }, chats: { "chat-new": { label: "Saved meanwhile" } } });
    await saveVerification("claude", "/bin/other", null, path);
    expect((await loadConfig(path)).agents.claude?.verified).toEqual(verified);
  });
});
