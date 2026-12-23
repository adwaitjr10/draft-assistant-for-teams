// Finds the compose box and inserts text into it. Never sends.

import { teamsSelectors } from "../teams-selectors";
import { withoutInvisible } from "./invisible-text";

export type InsertMethod = "paste-event" | "before-input-event" | "exec-command";

export const insertMethods: readonly InsertMethod[] = ["paste-event", "before-input-event", "exec-command"];

export type InsertResult =
  | { status: "inserted"; method: InsertMethod; survivedRerender: boolean }
  | { status: "failed"; tried: InsertMethod[] }
  | { status: "cancelled" }
  | { status: "quote-lost" }
  | { status: "no-compose-box" };

export function getComposeBox(): HTMLElement | null {
  const matches = document.querySelectorAll<HTMLElement>(teamsSelectors.composeBox);
  // Exactly one compose box is expected; anything else is ambiguous and refused.
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

function countQuotes(editor: HTMLElement): number {
  return editor.querySelectorAll(teamsSelectors.quoteCard).length;
}

// What follows the last quote card; null if there is no quote.
function nodesAfterQuote(editor: HTMLElement): ChildNode[] | null {
  const children = Array.from(editor.childNodes);
  const lastQuote = children.map((child) => child instanceof Element && (child.matches(teamsSelectors.quoteCard) || child.querySelector(teamsSelectors.quoteCard) !== null)).lastIndexOf(true);
  return lastQuote === -1 ? null : children.slice(lastQuote + 1);
}

// The user's own text; quotes do not count.
function editorText(editor: HTMLElement): string {
  const nodes = nodesAfterQuote(editor);
  const text = nodes === null ? editor.innerText : nodes.map((node) => (node instanceof HTMLElement ? node.innerText : node.textContent ?? "")).join("\n");
  return withoutInvisible(text).trim();
}

export function composeBoxText(): string | null {
  const editor = getComposeBox();
  return editor === null ? null : editorText(editor);
}

// Empty and without a quote: the user is not writing anything.
export function isComposeBoxReady(): boolean {
  const editor = getComposeBox();
  return editor !== null && countQuotes(editor) === 0 && editorText(editor) === "";
}

// Everything, or only what follows the quote, so that inserting keeps the quote.
function selectReplaceableContent(editor: HTMLElement): void {
  editor.focus();
  const selection = window.getSelection();
  if (selection === null) {
    return;
  }
  const range = document.createRange();
  const nodes = nodesAfterQuote(editor);
  const first = nodes?.[0];
  const last = nodes?.at(-1);
  if (nodes === null) {
    range.selectNodeContents(editor);
  } else if (first === undefined || last === undefined) {
    range.selectNodeContents(editor);
    range.collapse(false);
  } else {
    range.setStart(first, 0);
    range.setEnd(last, last instanceof Element ? last.childNodes.length : (last.textContent ?? "").length);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}

// A tab in the background draws no frames, so there only the time counts.
function waitForRender(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    if (document.visibilityState === "hidden") {
      setTimeout(resolve, milliseconds);
      return;
    }
    requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, milliseconds)));
  });
}

function runInsertMethod(editor: HTMLElement, method: InsertMethod, text: string): void {
  switch (method) {
    case "paste-event": {
      const clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
      editor.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
      return;
    }
    case "before-input-event": {
      editor.dispatchEvent(
        new InputEvent("beforeinput", { inputType: "insertText", data: text, bubbles: true, cancelable: true, composed: true }),
      );
      return;
    }
    case "exec-command": {
      // Deprecated API; skipped where the browser no longer has it.
      if (typeof document.execCommand === "function") {
        document.execCommand("insertText", false, text);
      }
      return;
    }
  }
}

async function tryInsertMethod(editor: HTMLElement, method: InsertMethod, text: string): Promise<boolean> {
  selectReplaceableContent(editor);
  if (countQuotes(editor) > 0) {
    // Lets the editor take over the new selection; with the old one it could replace the quote.
    await waitForRender(50);
  }
  runInsertMethod(editor, method, text);
  await waitForRender(50);
  return sameText(editorText(editor), text);
}

// The editor turns line breaks into paragraphs, so compare without whitespace layout.
export function sameText(left: string, right: string): boolean {
  const normalise = (value: string): string => withoutInvisible(value).replace(/\s+/g, " ").trim();
  return normalise(left) === normalise(right);
}

// beforeinput insertText is single-line only; multi-line text uses paste or execCommand.
function methodsFor(text: string, methods: readonly InsertMethod[]): readonly InsertMethod[] {
  return /[\r\n]/.test(text) ? methods.filter((method) => method !== "before-input-event") : methods;
}

export async function insertIntoComposeBox(
  text: string,
  methods: readonly InsertMethod[],
  // Text we inserted earlier; replacing it again (Regenerate) needs no confirmation.
  ownPreviousText: string | null = null,
): Promise<InsertResult> {
  const editor = getComposeBox();
  if (editor === null) {
    return { status: "no-compose-box" };
  }
  const existing = editorText(editor);
  const isOwnText = ownPreviousText !== null && sameText(existing, ownPreviousText);
  if (existing !== "" && !isOwnText && !window.confirm("The message box already has text. Replace it?")) {
    return { status: "cancelled" };
  }
  const quotes = countQuotes(editor);
  const tried: InsertMethod[] = [];
  for (const method of methodsFor(text, methods)) {
    tried.push(method);
    const isInserted = await tryInsertMethod(editor, method, text);
    if (countQuotes(editor) !== quotes) {
      return { status: "quote-lost" };
    }
    if (isInserted) {
      await waitForRender(1000);
      return { status: "inserted", method, survivedRerender: sameText(editorText(editor), text) };
    }
  }
  return { status: "failed", tried };
}
