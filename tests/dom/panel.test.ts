// @vitest-environment happy-dom
// Panel behaviour with a stubbed extension API: hidden in unmapped chats,
// draft shown and inserted in mapped ones, never sent.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Panel as PanelInstance } from "../../extension/content/panel";
import type { DraftResponse } from "../../shared/message-types";

const fixture = readFileSync(join(import.meta.dirname, "..", "fixtures", "teams", "chat.html"), "utf8");
const requestId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

interface PanelInternals {
  elements: { draftButton: HTMLButtonElement; setupBox: HTMLDivElement; preview: HTMLTextAreaElement; root: HTMLDivElement; status: HTMLDivElement };
}

const draftResponse: DraftResponse = {
  type: "draft", requestId, agent: "claude", intent: "answer", language: "hinglish", draft: "Haan, kal raat ho gayi thi.",
  confidence: 0.9, usedFolder: false, filesRead: 0, sources: [], note: null, durationMilliseconds: 5000,
  usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.0005, credits: null },
};

function stubChrome(allowed: boolean, readImages = false): { sent: unknown[] } {
  const sent: unknown[] = [];
  vi.stubGlobal("chrome", {
    runtime: {
      id: "test",
      sendMessage: (message: { type: string }) => {
        sent.push(message);
        if (message.type === "chat-status") {
          return Promise.resolve({ ok: true, allowed, hasFolder: false, readImages });
        }
        if (message.type === "draft") {
          return Promise.resolve({ ok: true, durationMilliseconds: 5000, response: draftResponse });
        }
        return Promise.resolve({ ok: false, error: "n/a" });
      },
    },
  });
  return { sent };
}

async function mountPanel(allowed: boolean, readImages = false): Promise<{ internals: PanelInternals; sent: unknown[]; runDraft: () => Promise<void> }> {
  const { sent } = stubChrome(allowed, readImages);
  const { Panel } = await import("../../extension/content/panel");
  const panel = new Panel();
  panel.mount();
  await panel.onChatChanged("19:0000aaaa1111bbbb2222cccc3333dddd@thread.v2");
  return { internals: panel as unknown as PanelInternals, sent, runDraft: () => panel.runDraft(false) };
}

beforeEach(() => {
  document.body.innerHTML = fixture;
  vi.restoreAllMocks();
});

describe("panel", () => {
  it("hides Draft reply and offers set-up in a chat that is not on the allowlist", async () => {
    const { internals } = await mountPanel(false);
    expect(internals.elements.draftButton.hidden).toBe(true);
    expect(internals.elements.setupBox.hidden).toBe(false);
    expect(internals.elements.root.classList.contains("collapsed")).toBe(true);
  });

  it("shows Draft reply in a mapped chat", async () => {
    const { internals } = await mountPanel(true);
    expect(internals.elements.draftButton.hidden).toBe(false);
    expect(internals.elements.setupBox.hidden).toBe(true);
  });

  it("sends only chat ID, title and messages, shows the draft, and never touches Send", async () => {
    const sendButton = document.querySelector<HTMLButtonElement>("[data-tid='sendMessageCommands-send']");
    const sendClicks = vi.fn();
    sendButton?.addEventListener("click", sendClicks);
    const keyListener = vi.fn();
    document.addEventListener("keydown", keyListener, true);

    const { internals, sent, runDraft } = await mountPanel(true);
    await runDraft();

    const draftRequest = sent.find((message) => (message as { type: string }).type === "draft") as Record<string, unknown>;
    expect(Object.keys(draftRequest).sort()).toEqual(["chatId", "chatTitle", "instruction", "messages", "previousDraft", "type"]);
    expect(internals.elements.preview.value).toBe("Haan, kal raat ho gayi thi.");
    expect(sendClicks).not.toHaveBeenCalled();
    expect(keyListener).not.toHaveBeenCalled();
  });
});

const chatA = "19:0000aaaa1111bbbb2222cccc3333dddd@thread.v2";
const chatB = "48:notes";

// Draft requests stay open until the test releases them; the editor accepts paste.
async function mountWithPendingDraft(): Promise<{ panel: PanelInstance; editor: HTMLElement; sent: string[]; release: () => void }> {
  const sent: string[] = [];
  let release = (): void => undefined;
  vi.stubGlobal("chrome", {
    runtime: {
      id: "test",
      sendMessage: (message: { type: string }) => {
        sent.push(message.type);
        if (message.type === "draft") {
          return new Promise((resolve) => {
            release = () => resolve({ ok: true, durationMilliseconds: 1, response: draftResponse });
          });
        }
        return Promise.resolve(message.type === "chat-status" ? { ok: true, allowed: true, hasFolder: false, readImages: false } : { ok: false, error: "Cancelled." });
      },
    },
  });
  const { getComposeBox } = await import("../../extension/content/compose-box");
  const editor = getComposeBox();
  if (editor === null) {
    throw new Error("fixture has no compose box");
  }
  editor.textContent = "";
  editor.addEventListener("paste", (event) => {
    editor.textContent = event.clipboardData?.getData("text/plain") ?? "";
  });
  const { Panel } = await import("../../extension/content/panel");
  const panel = new Panel();
  panel.mount();
  await panel.onChatChanged(chatA);
  return { panel, editor, sent, release: () => release() };
}

function openChatInPage(chatId: string): void {
  const header = document.querySelector("[id^='chat-header-']");
  if (header !== null) {
    header.id = `chat-header-${chatId}`;
  }
}

describe("panel: chat switches", () => {
  it("inserts the draft when the same chat is still open", async () => {
    const { panel, editor, release, sent } = await mountWithPendingDraft();
    const run = panel.runDraft(false);
    await vi.waitFor(() => expect(sent).toContain("draft"));
    release();
    await run;
    expect(editor.textContent).toBe(draftResponse.draft);
  });

  it("cancels and discards a draft when another chat is opened meanwhile", async () => {
    const { panel, editor, sent, release } = await mountWithPendingDraft();
    const run = panel.runDraft(false);
    await vi.waitFor(() => expect(sent).toContain("draft"));
    openChatInPage(chatB);
    await panel.onChatChanged(chatB);
    release();
    await run;
    expect(sent).toContain("cancel-draft");
    expect(editor.textContent).toBe("");
    expect((panel as unknown as PanelInternals).elements.preview.value).toBe("");
  });

  it("discards the draft even before the watcher has reported the switch", async () => {
    const { panel, editor, release, sent } = await mountWithPendingDraft();
    const run = panel.runDraft(false);
    await vi.waitFor(() => expect(sent).toContain("draft"));
    openChatInPage(chatB);
    release();
    await run;
    expect(editor.textContent).toBe("");
  });
});

describe("panel: returning from Settings", () => {
  it("shows Draft reply once the chat has been set up, without switching chats", async () => {
    const { internals } = await mountPanel(false);
    expect(internals.elements.draftButton.hidden).toBe(true);
    stubChrome(true);
    await (internals as unknown as PanelInstance).refreshChatStatus();
    expect(internals.elements.draftButton.hidden).toBe(false);
  });
});

describe("panel: reply with quote", () => {
  const quote = (text: string): string => `<card><div><div data-tid="quoted-reply-card"><div><span>Person A</span><span data-tid="quoted-reply-timestamp">10:37</span></div><span data-tid="quoted-reply-preview-content">${text}</span></div></div></card><p></p>`;

  it("sends the quoted message and says whom the draft answers", async () => {
    const { internals, sent, runDraft } = await mountPanel(true);
    const { getComposeBox } = await import("../../extension/content/compose-box");
    getComposeBox()!.innerHTML = quote("kal patching...");
    await runDraft();
    expect(sent.find((message) => (message as { type: string }).type === "draft")).toMatchObject({ quotedMessages: [{ sender: "Person A", time: "Friday 10:37", text: "kal patching hui kya?" }] });
    expect(internals.elements.root.textContent).toContain("replying to Person A, 10:37");
  });

  it("does not insert below another quote chosen while drafting", async () => {
    const { panel, editor, release, sent } = await mountWithPendingDraft();
    editor.innerHTML = quote("kal patching...");
    const run = panel.runDraft(false);
    await vi.waitFor(() => expect(sent).toContain("draft"));
    editor.innerHTML = quote("aur reboot bhi?");
    release();
    await run;
    expect(editor.textContent).not.toContain(draftResponse.draft);
    expect((panel as unknown as PanelInternals).elements.status.textContent).toContain("changed while drafting");
  });
});

describe("panel: images in the quoted message", () => {
  const sentAt = Date.parse("11/26/2026 9:11 PM") + 31_000;
  const isDraft = (message: unknown): boolean => (message as { type: string }).type === "draft";

  // The fixture's image-only message by Person B, quoted; the card has no usable text.
  async function quoteImage(readImages: boolean): Promise<Awaited<ReturnType<typeof mountPanel>>> {
    const mounted = await mountPanel(true, readImages);
    document.querySelector("#content-1004")?.setAttribute("id", `content-${sentAt}`);
    const image = document.querySelector<HTMLImageElement>("[data-testid='lazy-image-wrapper'] img")!;
    image.src = "blob:https://teams.cloud.microsoft/1";
    Object.defineProperty(image, "naturalWidth", { value: 487 });
    Object.defineProperty(image, "naturalHeight", { value: 800 });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Blob(["picture"], { type: "image/jpeg" }))));
    const { getComposeBox } = await import("../../extension/content/compose-box");
    getComposeBox()!.innerHTML = "<card><div data-tid=\"quoted-reply-card\"><div><span>Person B</span><span data-tid=\"quoted-reply-timestamp\">11/26/2026 9:11 PM</span></div><span data-tid=\"quoted-reply-preview-content\">\u2060\u2060</span></div></card><p>\u2060</p>";
    return mounted;
  }

  it("sends the image when the setting is on", async () => {
    const { sent, runDraft } = await quoteImage(true);
    await runDraft();
    expect(sent.find(isDraft)).toMatchObject({ quotedMessages: [{ sender: "Person B", text: "" }], quotedImages: [{ quote: 0, data: btoa("picture") }] });
  });

  it("reads nothing and runs no agent when the setting is off, and says why", async () => {
    const { internals, sent, runDraft } = await quoteImage(false);
    await runDraft();
    expect(sent.some(isDraft)).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    expect(internals.elements.status.textContent).toContain("turn on \"Read images\"");
  });

  it("drafts from the user's own description when the image cannot be seen", async () => {
    const { internals, sent, runDraft } = await quoteImage(false);
    (internals.elements as unknown as { instruction: HTMLInputElement }).instruction.value = "login shows error 500";
    await runDraft();
    expect(sent.find(isDraft)).toMatchObject({ instruction: "login shows error 500" });
    expect(sent.find(isDraft)).not.toHaveProperty("quotedImages");
  });
});
