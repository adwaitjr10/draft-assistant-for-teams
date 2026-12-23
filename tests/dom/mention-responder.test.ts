// @vitest-environment happy-dom
// From an @mention to a sent reply, and every reason not to send.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AutomaticReply, ReplyMode } from "../../shared/message-types";

const fixture = readFileSync(join(import.meta.dirname, "..", "fixtures", "teams", "chat.html"), "utf8");
const chatId = "19:0000aaaa1111bbbb2222cccc3333dddd@thread.v2";
const reply = "[Asha Bot · automatic reply]\nOpen Patch Runs.\n\nSource: guide.md (lines 1-3)";
const start = 1_798_000_000_000;

interface Setup {
  replyMode?: ReplyMode;
  automaticReply?: AutomaticReply;
  claimsAllowed?: boolean;
  sendAllowed?: boolean;
}

interface Running {
  sent: { type: string; event?: string; trigger?: string; quotedMessages?: { text: string }[] }[];
  clicks: string[];
  editor: HTMLElement;
  check: () => Promise<void>;
  internals: { elements: { root: HTMLDivElement; preview: HTMLTextAreaElement } };
}

function addMessage(id: number, sender: string, content: string, extra = ""): void {
  document.querySelector("#chat-pane-list")?.insertAdjacentHTML("beforeend", `<div data-tid="chat-pane-item"><time>10:02</time><span data-tid="message-author-name">${sender}</span>
    <div data-tid="chat-pane-message"><div id="content-${id}" data-message-content="">${content}</div>${extra}</div></div>`);
}

const mention = (name = "Asha Rao", mark = "me"): string => `<p><span data-mention-type="person" data-at-mention="${mark}">${name}</span> where are failed patches?</p>`;

async function run({ replyMode = "auto-reply", automaticReply = { text: reply, reason: null }, claimsAllowed = true, sendAllowed = true }: Setup = {}): Promise<Running> {
  const sent: Running["sent"] = [];
  const answers: Record<string, unknown> = {
    "chat-status": { ok: true, allowed: true, hasFolder: true, readImages: false, replyMode, userDisplayName: "Asha Rao", paused: false },
    "mention-claim": claimsAllowed ? { ok: true } : { ok: false, error: "no" },
    "send-claim": sendAllowed ? { ok: true } : { ok: false, error: "Limit." },
    "mention-event": { ok: true },
    "automation-pause": { ok: true },
    draft: { ok: true, durationMilliseconds: 1, response: {
      type: "draft", requestId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", agent: "claude", intent: "codebase", language: "english", draft: "Open Patch Runs.", confidence: 0.9,
      usedFolder: true, filesRead: 1, sources: [{ path: "guide.md", startLine: 1, endLine: 3 }], note: null, durationMilliseconds: 1,
      usage: { inputTokens: 1, outputTokens: 1, costUsd: null, credits: null }, ...(replyMode === "auto-reply" ? { automaticReply } : {}),
    } },
  };
  vi.stubGlobal("chrome", { runtime: { id: "test", sendMessage: async (message: Running["sent"][number]) => { sent.push(message); return answers[message.type] ?? { ok: false, error: "n/a" }; } } });
  const editor = document.querySelector<HTMLElement>("[data-tid='ckeditor']")!;
  editor.textContent = "";
  // Like the real editor: one paragraph for each line.
  editor.addEventListener("paste", (event) => {
    editor.replaceChildren(...(event.clipboardData?.getData("text/plain") ?? "").split("\n").map((line) => {
      const paragraph = document.createElement("p");
      paragraph.textContent = line;
      return paragraph;
    }));
  });
  const clicks: string[] = [];
  document.querySelector("[data-tid='sendMessageCommands-send']")?.addEventListener("click", () => { clicks.push(Array.from(editor.children).map(({ textContent }) => textContent).join("\n")); editor.textContent = ""; });
  const { Panel } = await import("../../extension/content/panel");
  const { MentionResponder } = await import("../../extension/content/mention-responder");
  const panel = new Panel();
  panel.mount();
  await panel.onChatChanged(chatId);
  const responder = new MentionResponder(panel);
  panel.onAutomationChanged = (changed) => { responder.watch(changed).catch(() => undefined); };
  await responder.watch(chatId);
  return { sent, clicks, editor, check: () => responder.check(), internals: panel as unknown as Running["internals"] };
}

const events = (running: Running): (string | undefined)[] => running.sent.filter(({ type }) => type === "mention-event").map(({ event }) => event);
const drafts = (running: Running): number => running.sent.filter(({ type }) => type === "draft").length;

// Lets the draft arrive, then does something during the countdown and waits it out.
async function finish(running: Running, during: () => void = () => undefined): Promise<void> {
  const done = running.check();
  await vi.advanceTimersByTimeAsync(5_000);
  during();
  await vi.advanceTimersByTimeAsync(45_000);
  await done;
}

beforeEach(() => {
  vi.useFakeTimers({ now: start });
  document.body.innerHTML = fixture;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("mention responder: sends", () => {
  it("answers exactly that message, waits 30 seconds, then sends once", async () => {
    const running = await run();
    addMessage(start + 10, "Meera", mention());
    addMessage(start + 20, "Karan", "<p>lunch?</p>");
    const done = running.check();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(running.clicks).toEqual([]);
    expect(running.editor.textContent).toBe("");
    await vi.advanceTimersByTimeAsync(20_000);
    await done;
    expect(running.clicks).toEqual([reply]);
    const draft = running.sent.find(({ type }) => type === "draft");
    expect(draft?.trigger).toBe("mention");
    expect(draft?.quotedMessages?.map(({ text }) => text)).toEqual([expect.stringContaining("failed patches")]);
    expect(events(running)).toEqual(["countdown", "sent"]);
    await finish(running);
    expect(running.clicks).toHaveLength(1);
  });

  it("only prepares a draft in auto-draft mode", async () => {
    const running = await run({ replyMode: "auto-draft" });
    addMessage(start + 10, "Meera", mention());
    await finish(running);
    expect(running.clicks).toEqual([]);
    expect(running.editor.textContent).toBe("");
    expect(running.internals.elements.preview.value).toBe("Open Patch Runs.");
    expect(events(running)).toEqual(["draft-ready"]);
  });
});

describe("mention responder: ignores", () => {
  it.each<[string, () => void]>([
    ["messages from before it was on", () => addMessage(start - 10, "Meera", mention())],
    ["messages without a mention", () => addMessage(start + 10, "Meera", "<p>Asha Rao knows this</p>")],
    ["mentions of others", () => addMessage(start + 10, "Meera", mention("Karan Shah"))],
    ["@everyone", () => addMessage(start + 10, "Meera", mention("Everyone"))],
    ["the user's own messages", () => addMessage(start + 10, "Asha Rao", mention())],
    ["other bots", () => addMessage(start + 10, "Karan", `<p>[Karan Bot · automatic reply] ${mention()}</p>`)],
    ["a mention the user already answered", () => { addMessage(start + 10, "Meera", mention()); addMessage(start + 20, "Asha Rao", "<p>here</p>"); }],
  ])("%s", async (_name, add) => {
    const running = await run();
    add();
    await finish(running);
    expect(drafts(running)).toBe(0);
    expect(running.clicks).toEqual([]);
  });

  it("everything when the chat is set to do nothing, or another tab took the mention", async () => {
    for (const setup of [{ replyMode: "draft" as const }, { claimsAllowed: false }]) {
      document.body.innerHTML = fixture;
      const running = await run(setup);
      addMessage(Date.now() + 10, "Meera", mention());
      await finish(running);
      expect(drafts(running)).toBe(0);
    }
  });
});

describe("mention responder: does not send", () => {
  const press = (running: Running, label: string): void => Array.from(running.internals.elements.root.querySelectorAll("button")).find(({ textContent }) => textContent === label)?.click();

  it.each<[string, (running: Running) => void]>([
    ["Cancel is pressed", (running) => press(running, "Cancel automatic reply")],
    ["Stop all is pressed", (running) => press(running, "Stop all")],
    ["the user types in the message box", (running) => { running.editor.textContent = "wait"; }],
    ["the user edits the draft", (running) => { running.internals.elements.preview.value = "Better"; }],
    ["the user answers", () => addMessage(start + 5_000, "Asha Rao", "<p>I am on it</p>")],
    ["another chat is opened", () => { document.querySelector("[id^='chat-header-']")!.id = "chat-header-48:notes"; }],
  ])("when %s during the countdown", async (_name, during) => {
    const running = await run();
    addMessage(start + 10, "Meera", mention());
    await finish(running, () => during(running));
    expect(running.clicks).toEqual([]);
    expect(events(running)).toEqual(["countdown", "cancelled"]);
  });

  it.each<[string, Setup, string]>([
    ["the host holds it back", { automaticReply: { text: null, reason: "it asks about live status" } }, ""],
    ["the message has a file", {}, "<div data-tid=\"file-attachment-grid\"></div>"],
  ])("when %s", async (_name, setup, extra) => {
    const running = await run(setup);
    addMessage(start + 10, "Meera", mention(), extra);
    await finish(running);
    expect(running.clicks).toEqual([]);
    expect(events(running)).toEqual(["draft-ready"]);
  });

  it("when the service worker refuses, or Send is disabled", async () => {
    const refused = await run({ sendAllowed: false });
    addMessage(start + 10, "Meera", mention());
    await finish(refused);
    expect(refused.clicks).toEqual([]);
    expect(refused.editor.textContent).toBe("");
    expect(events(refused)).toEqual(["countdown", "failed"]);

    document.body.innerHTML = fixture;
    const disabled = await run();
    document.querySelector<HTMLButtonElement>("[data-tid='sendMessageCommands-send']")!.disabled = true;
    addMessage(Date.now() + 10, "Meera", mention());
    await finish(disabled);
    expect(disabled.clicks).toEqual([]);
    expect(events(disabled)).toEqual(["countdown", "failed"]);
  });
});
