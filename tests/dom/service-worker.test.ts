// @vitest-environment happy-dom
// Cancelling a draft. As in Chrome, the fake port fires no onDisconnect for our own disconnect().
import { beforeEach, describe, expect, it, vi } from "vitest";

type Respond = (response: unknown) => void;
type MessageListener = (message: unknown, sender: unknown, respond: Respond) => boolean;

const teamsSender = { id: "test", url: "https://teams.microsoft.com/v2/", tab: { id: 1 } };
const draftMessage = {
  type: "draft", chatId: "48:notes", chatTitle: null, instruction: null, previousDraft: null,
  messages: [{ sender: "Person A", time: "10:00", text: "hello" }],
};

let listener: MessageListener;
let disconnects: number[];

function send(message: unknown): Promise<unknown> {
  return new Promise((resolve) => listener(message, teamsSender, resolve));
}

beforeEach(async () => {
  vi.resetModules();
  disconnects = [];
  let portCount = 0;
  const ignored = { addListener: () => undefined };
  vi.stubGlobal("chrome", {
    runtime: {
      id: "test",
      getURL: (path: string) => `chrome-extension://test/${path}`,
      onMessage: { addListener: (added: MessageListener) => { listener = added; } },
      connectNative: () => {
        const portNumber = portCount++;
        return { onMessage: ignored, onDisconnect: ignored, postMessage: () => undefined, disconnect: () => disconnects.push(portNumber) };
      },
    },
    commands: { onCommand: ignored },
    notifications: { onClicked: ignored },
  });
  await import("../../extension/background/service-worker");
});

describe("service worker: cancel", () => {
  it("answers the pending draft at once and disconnects the host", async () => {
    const draft = send(draftMessage);
    await send({ type: "cancel-draft" });
    expect(await draft).toEqual({ ok: false, error: "Cancelled." });
    expect(disconnects).toEqual([0]);
  });

  it("can still cancel a second draft that replaced the first", async () => {
    const first = send(draftMessage);
    const second = send(draftMessage);
    expect(await first).toEqual({ ok: false, error: "Cancelled." });
    await send({ type: "cancel-draft" });
    expect(await second).toEqual({ ok: false, error: "Cancelled." });
    expect(disconnects).toEqual([0, 1]);
  });
});
