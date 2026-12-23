import { describe, expect, it } from "vitest";
import { hostConfigSchema } from "../host/config";
import { handleMessage } from "../host/request-handler";

const requestId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const emptyConfig = hostConfigSchema.parse({ agents: {} });
const options = { signal: new AbortController().signal, loadHostConfig: async () => emptyConfig };

async function respond(value: unknown): Promise<unknown> {
  return (await handleMessage(value, options)).response;
}

describe("request handler", () => {
  it("answers ping with pong", async () => {
    expect(await respond({ type: "ping", requestId })).toMatchObject({ type: "pong", requestId });
  });

  it("echoes the payload unchanged", async () => {
    const payload = "Hinglish: kal tak ho jayega?";
    expect(await respond({ type: "echo", requestId, payload })).toEqual({ type: "echo", requestId, payload });
  });

  it("rejects unknown request types", async () => {
    expect(await respond({ type: "delete-everything", requestId })).toMatchObject({ type: "error", code: "invalid-request", requestId });
  });

  it("rejects extra fields such as a folder path chosen by the page", async () => {
    const draft = { type: "draft", requestId, chatId: "48:notes", chatTitle: null, messages: [{ sender: "a", time: "t", text: "x" }], instruction: null, previousDraft: null };
    expect(await respond({ ...draft, folder: "/etc" })).toMatchObject({ type: "error", code: "invalid-request" });
    expect(await respond({ ...draft, agent: "kiro" })).toMatchObject({ type: "error", code: "invalid-request" });
  });

  it("accepts a draft from an older extension that does not send previousDraft", async () => {
    const draft = { type: "draft", requestId, chatId: "19:unknown@thread.v2", chatTitle: null, messages: [{ sender: "a", time: "t", text: "x" }], instruction: null };
    expect(await respond(draft)).toMatchObject({ type: "error", code: "chat-not-allowed" });
  });

  it("refuses drafts for chats that are not on the allowlist", async () => {
    const draft = { type: "draft", requestId, chatId: "19:unknown@thread.v2", chatTitle: null, messages: [{ sender: "a", time: "t", text: "x" }], instruction: null, previousDraft: null };
    expect(await respond(draft)).toMatchObject({ type: "error", code: "chat-not-allowed" });
  });

  it("does not echo back a malformed request id", async () => {
    expect(await respond({ type: "ping", requestId: "<script>" })).toMatchObject({ type: "error", requestId: null });
  });
});
