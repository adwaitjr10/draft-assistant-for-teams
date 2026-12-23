import { mkdtemp, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hostConfigSchema, type HostConfig } from "../host/config";
import { validateMappedFolder } from "../host/folder-policy";
import { handleSettings } from "../host/settings-service";

const requestId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

function store(): { options: Parameters<typeof handleSettings>[1]; saved: () => HostConfig | null } {
  let config = hostConfigSchema.parse({ agents: {} });
  let saved: HostConfig | null = null;
  return {
    options: {
      loadHostConfig: async () => structuredClone(config),
      saveHostConfig: async (next) => {
        config = next;
        saved = next;
      },
      validateFolder: (folder) => realpath(folder),
    },
    saved: () => saved,
  };
}

describe("settings service", () => {
  it("saves a chat with a validated real folder path and lists it", async () => {
    const folder = await mkdtemp(join(tmpdir(), "tda-settings-"));
    const { options, saved } = store();
    const response = await handleSettings({ type: "chat-save", requestId, chatId: " 19:a@thread.v2 ", label: " Patching ", agent: "kiro", folders: [{ name: "code", path: `${folder}/` }], taskUpdates: true, readImages: true, replyMode: "draft" }, options);
    expect(response).toMatchObject({ type: "config", chats: [{ chatId: "19:a@thread.v2", label: "Patching", agent: "kiro", folders: [{ name: "code", path: await realpath(folder) }], taskUpdates: true, readImages: true, replyMode: "draft" }] });
    expect(saved()?.chats["19:a@thread.v2"]?.folders).toEqual([{ name: "code", path: await realpath(folder) }]);
  });

  it("treats no folders as general questions only", async () => {
    const { options } = store();
    const response = await handleSettings({ type: "chat-save", requestId, chatId: "x", label: "", agent: null, folders: [], taskUpdates: false, readImages: false, replyMode: "draft" }, options);
    expect(response).toMatchObject({ type: "config", chats: [{ chatId: "x", folders: [] }] });
  });

  it("removes a chat", async () => {
    const { options } = store();
    await handleSettings({ type: "chat-save", requestId, chatId: "x", label: "", agent: null, folders: [], taskUpdates: false, readImages: false, replyMode: "draft" }, options);
    expect(await handleSettings({ type: "chat-remove", requestId, chatId: "x" }, options)).toMatchObject({ type: "config", chats: [] });
  });

  it("reports a folder policy error without saving", async () => {
    const { options, saved } = store();
    const response = await handleSettings(
      { type: "chat-save", requestId, chatId: "x", label: "", agent: null, folders: [{ name: "all", path: "/" }], taskUpdates: false, readImages: false, replyMode: "draft" },
      { ...options, validateFolder: validateMappedFolder },
    );
    expect(response).toMatchObject({ type: "error", code: "invalid-folder" });
    expect(saved()).toBeNull();
  });
});

describe("folder policy", () => {
  it.each(["/", homedir(), join(homedir(), "Documents"), join(homedir(), ".ssh"), "/etc", join(homedir(), "Library"), "relative/path", "/does/not/exist"])(
    "refuses %s",
    async (folder) => {
      await expect(validateMappedFolder(folder)).rejects.toThrow();
    },
  );

  it("accepts a single project folder", async () => {
    const project = join(import.meta.dirname, "..");
    await expect(validateMappedFolder(project)).resolves.toBe(await realpath(project));
  });
});
