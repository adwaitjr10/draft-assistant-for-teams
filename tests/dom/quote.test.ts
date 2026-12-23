// @vitest-environment happy-dom
// "Reply with quote": reading the quoted message and inserting below the card.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getComposeBox, insertIntoComposeBox } from "../../extension/content/compose-box";
import { readQuotedMessages } from "../../extension/content/message-reader";

const fixture = readFileSync(join(import.meta.dirname, "..", "fixtures", "teams", "chat.html"), "utf8");

function card(sender: string, text: string, properties = "{}"): string {
  return `<card data-itemprops='${properties}'><div contenteditable="false"><div role="group"><div data-tid="quoted-reply-card"><div>
    <div><span>${sender}</span><span data-tid="quoted-reply-timestamp">12/21/2026 7:07 PM</span><button type="button" data-tid="close-quoted-reply"></button></div>
    <div><span data-tid="quoted-reply-preview-content">${text}</span></div></div></div></div></div></card>`;
}

function editorWith(html: string): HTMLElement {
  const editor = getComposeBox();
  if (editor === null) {
    throw new Error("fixture has no compose box");
  }
  editor.innerHTML = html;
  return editor;
}

// Replaces the selected range, as the real editor does.
function acceptPaste(editor: HTMLElement): void {
  editor.addEventListener("paste", (event) => {
    const range = window.getSelection()?.getRangeAt(0);
    range?.deleteContents();
    range?.insertNode(document.createTextNode(event.clipboardData?.getData("text/plain") ?? ""));
  });
}

beforeEach(() => {
  document.body.innerHTML = fixture;
  document.querySelector("#content-1001")?.setAttribute("id", "content-1798000000001");
  vi.restoreAllMocks();
});

describe("reading a quote", () => {
  it("finds nothing without a quote", () => {
    expect(readQuotedMessages(getComposeBox())).toEqual([]);
    expect(readQuotedMessages(null)).toEqual([]);
  });

  it("takes the full message by the ID in the card", () => {
    const editor = editorWith(`${card("Person A", "kal...", "{\"messageId\":\"1798000000001\"}")}<p>&nbsp;</p>`);
    expect(readQuotedMessages(editor)).toMatchObject([{ sender: "Person A", time: "Friday 10:37", text: "kal patching hui kya?", isComplete: true, shownTime: "12/21/2026 7:07 PM" }]);
  });

  it("falls back to sender and text, shortened or not, and never to another sender", () => {
    expect(readQuotedMessages(editorWith(card("Person A", "aur reboot...")))[0]).toMatchObject({ text: "aur reboot bhi?", isComplete: true });
    expect(readQuotedMessages(editorWith(card("Person A", "aur reboot bhi?")))[0]).toMatchObject({ text: "aur reboot bhi?", isComplete: true });
    expect(readQuotedMessages(editorWith(card("Person A", "aur reboot")))[0]).toMatchObject({ text: "aur reboot", isComplete: false });
    expect(readQuotedMessages(editorWith(card("Person B", "aur reboot...")))[0]).toMatchObject({ sender: "Person B", time: "12/21/2026 7:07 PM", text: "aur reboot...", isComplete: false });
  });
});

describe("inserting below a quote", () => {
  it("keeps the quote, does not ask to replace it, and replaces its own draft again", async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal("confirm", confirm);
    const editor = editorWith(`${card("Person A", "kal...")}<p>&nbsp;</p>`);
    acceptPaste(editor);
    expect(await insertIntoComposeBox("Haan ho gayi.", ["paste-event"])).toMatchObject({ status: "inserted" });
    expect(await insertIntoComposeBox("Haan, raat ko.", ["paste-event"], "Haan ho gayi.")).toMatchObject({ status: "inserted" });
    expect(editor.querySelectorAll("[data-tid='quoted-reply-card']")).toHaveLength(1);
    expect(editor.lastElementChild?.textContent).toBe("Haan, raat ko.");
    expect(confirm).not.toHaveBeenCalled();
  });

  // Teams leaves one invisible character below a new quote; which one is not known.
  it.each(["\u200b", "\u2060", "\u200c", "\ufeff", "\u2060".repeat(7)])("treats an invisible character below the quote as empty (%j)", async (invisible) => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal("confirm", confirm);
    const editor = editorWith(`${card("Person A", "kal...")}<p>${invisible}</p>`);
    acceptPaste(editor);
    expect(await insertIntoComposeBox("Haan ❤️ ho gayi.", ["paste-event"])).toMatchObject({ status: "inserted", survivedRerender: true });
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks before replacing text typed below the quote", async () => {
    vi.stubGlobal("confirm", vi.fn(() => false));
    const editor = editorWith(`${card("Person A", "kal...")}<p>my own words</p>`);
    expect(await insertIntoComposeBox("Draft", ["paste-event"])).toEqual({ status: "cancelled" });
    expect(editor.textContent).toContain("my own words");
  });

  it("stops and reports it if the editor drops the quote", async () => {
    const editor = editorWith(`${card("Person A", "kal...")}<p>&nbsp;</p>`);
    editor.addEventListener("paste", () => { editor.innerHTML = "<p>Draft</p>"; });
    expect(await insertIntoComposeBox("Draft", ["paste-event", "exec-command"])).toEqual({ status: "quote-lost" });
  });
});
