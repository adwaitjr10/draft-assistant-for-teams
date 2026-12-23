// In-page panel in a closed shadow root (the page cannot read or change it).
// Buttons cancel mousedown so focus stays where the user left it.
// Never sends: Insert only fills the message box. Automatic replies are sent by
// mention-responder.ts, which uses this panel to draft and to count down.

import {
  maximumInstructionLength,
  maximumMessageTextLength,
  maximumMessages,
  maximumQuotes,
  type Attachment,
  type ChatMessage,
  type ContentRequest,
  type DraftResponse,
  type FileState,
  type ErrorCode,
  type QuotedImage,
} from "../../shared/message-types";
import { AttachmentList } from "./attachment-list";
import { AutomationBox } from "./automation-box";
import { insertIntoComposeBox, insertMethods, getComposeBox, type InsertResult } from "./compose-box";
import { buildDomSkeleton, downloadText } from "./dom-skeleton";
import { requestAutomation, requestChatStatus, requestFromHost } from "./host-client";
import { readChatIdentity, readLoadedMessages, readQuotedMessages, type Mention, type QuotedMessage } from "./message-reader";
import { withoutInvisible } from "./invisible-text";
import { createLogo } from "./logo";
import { makeMovable } from "./movable-panel";
import { panelStyle } from "./panel-style";
import { readQuotedImages } from "./quoted-images";

type ChatState = "no-chat" | "checking" | "not-set-up" | "ready" | "error";

interface PanelElements {
  root: HTMLDivElement;
  header: HTMLDivElement;
  toggle: HTMLButtonElement;
  chatLine: HTMLDivElement;
  draftButton: HTMLButtonElement;
  cancelButton: HTMLButtonElement;
  setupBox: HTMLDivElement;
  draftBox: HTMLDivElement;
  preview: HTMLTextAreaElement;
  meta: HTMLDivElement;
  sources: HTMLUListElement;
  note: HTMLDivElement;
  instruction: HTMLInputElement;
  status: HTMLDivElement;
}

const errorAdvice: Partial<Record<ErrorCode, string>> = {
  "chat-not-allowed": "This chat is not set up yet.",
  "invalid-request": "The extension and the local helper do not match. Reload the extension in brave://extensions, then reload this tab.",
  "agent-not-verified": "The agent changed or was never checked. In the project folder run: npm run verify-agents",
  "agent-unavailable": "The chosen agent is not installed. Pick another one in Settings.",
  "agent-timeout": "The agent took too long. Try again, or ask a narrower question.",
  "invalid-folder": "The project folder for this chat is not usable. Fix it in Settings.",
  "invalid-agent-output": "The agent's answer was not usable, so it was discarded. Try again.",
  "agent-failed": "The agent stopped without an answer. Try again.",
  cancelled: "Cancelled.",
  "automation-off": "Automatic drafts are off in this chat.",
};

function clip(text: string, maximum: number): string {
  return text.length > maximum ? `${text.slice(0, maximum - 1)}…` : text;
}

function toRequestMessages(messages: readonly ChatMessage[]): ChatMessage[] {
  return messages.slice(-maximumMessages).map((message) => ({
    sender: clip(message.sender, 200),
    time: clip(message.time, 100),
    text: clip(message.text, maximumMessageTextLength),
  }));
}

interface DraftInput {
  chatId: string;
  title: string | null;
  messages: readonly ChatMessage[];
  quotes: readonly QuotedMessage[];
  images: ImageReading;
  attachments: readonly Attachment[];
  instruction: string;
  previousDraft: string | null;
}

// Optional parts are left out when empty, so the request says only what it has.
function toDraftRequest({ chatId, title, messages, quotes, images, attachments, instruction, previousDraft }: DraftInput): Extract<ContentRequest, { type: "draft" }> {
  return {
    type: "draft",
    chatId,
    chatTitle: title === null ? null : clip(title, 300),
    messages: toRequestMessages(messages),
    ...(quotes.length === 0 ? {} : { quotedMessages: toRequestMessages(quotes) }),
    ...(images.sent === null ? {} : { quotedImages: [...images.sent] }),
    ...(attachments.length === 0 ? {} : { attachments: [...attachments] }),
    instruction: instruction === "" ? null : clip(instruction, maximumInstructionLength),
    previousDraft,
  };
}

function createButton(label: string, className: string, onActivate: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.className = className;
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", onActivate);
  return button;
}

function element<Tag extends keyof HTMLElementTagNameMap>(tag: Tag, className: string, text = ""): HTMLElementTagNameMap[Tag] {
  const created = document.createElement(tag);
  created.className = className;
  created.textContent = text;
  return created;
}

function row(...children: HTMLElement[]): HTMLDivElement {
  const container = element("div", "row");
  container.append(...children);
  return container;
}

function describeInsert(result: InsertResult): string {
  switch (result.status) {
    case "inserted":
      return result.survivedRerender ? "Draft is in the message box. Review it and press Send yourself." : "Inserted, but the editor changed it. Check the box or use Copy.";
    case "failed":
      return "Could not insert. Use Copy and paste it yourself.";
    case "quote-lost":
      return "The quote was removed from the message box. Press Cmd+Z or quote the message again, then use Copy and paste below it.";
    case "cancelled":
      return "Kept the existing text. Use Insert or Copy.";
    case "no-compose-box":
      return "Message box not found. Use Copy.";
  }
}

interface DraftContext {
  read: number;
  loaded: number;
  quotes: readonly QuotedMessage[];
  images: ImageReading;
}

interface ImageReading {
  // Null when images are off for this chat or the quote has none.
  sent: readonly QuotedImage[] | null;
  shown: number;
}

const imagesOffAdvice = "To let the agent see it, turn on \"Read images\" for this chat in Settings.";

// Only an image or a file, and the agent would not see it: it could only ask what it is.
function hasNothingToRead(quotes: readonly QuotedMessage[], images: ImageReading): boolean {
  return quotes.length > 0 && (images.sent ?? []).length === 0 && quotes.every((quote) => withoutInvisible(quote.text).trim() === "");
}

function describeNothingToRead(quotes: readonly QuotedMessage[], images: ImageReading): string {
  const alternative = "Or write below what it shows and press Regenerate.";
  if (quotes.some((quote) => !quote.isComplete)) {
    return `The quoted message is not loaded. Scroll to it and press Draft reply again. ${alternative}`;
  }
  if (images.shown > 0 && images.sent === null) {
    return `The quoted message is only an image. ${imagesOffAdvice} ${alternative}`;
  }
  return "The quoted message is only an image or a file that could not be read. Download it and use Attach file, or write below what it says and press Regenerate.";
}

function describeImageNotes(response: DraftResponse, { sent, shown }: ImageReading): string[] {
  if (shown === 0) {
    return [];
  }
  if (sent === null) {
    return [`The quoted message has an image that was not read. ${imagesOffAdvice}`];
  }
  const read = response.imagesRead ?? 0;
  return read < shown ? [`Only ${read} of ${shown} image(s) in the quoted message were read. Check the draft against the others.`] : [];
}

const stateLabels: Readonly<Record<FileState, string>> = { unmerged: "not in main yet", plan: "planning document" };

// For the user only. The first line does not depend on the agent noticing it.
function describeNotes(response: DraftResponse, { quotes, images }: DraftContext): string[] {
  const states = new Set(response.sources.flatMap((source) => (source.state === undefined ? [] : [stateLabels[source.state]])));
  return [
    ...(quotes.some((quote) => !quote.isComplete) ? ["The quoted message is not loaded, so only its shortened text was used. Scroll to it and press Regenerate for the full text."] : []),
    ...describeImageNotes(response, images),
    ...((response.unreadAttachments ?? []).length === 0 ? [] : [`The agent did not read: ${response.unreadAttachments?.join(", ")}. Check the draft against it.`]),
    ...(states.size === 0 ? [] : [`Check before sending: based on sources marked "${[...states].join("\" and \"")}". It may not be available yet.`]),
    ...(response.note === null ? [] : [`For you, not in the draft: ${response.note}`]),
  ];
}

function describeQuotes(quotes: readonly QuotedMessage[]): string {
  return quotes.map((quote) => [quote.sender, quote.shownTime].filter((part) => part !== "").join(", ")).join(" and ");
}

function quoteKeys(quotes: readonly QuotedMessage[]): string {
  return quotes.map((quote) => quote.cardKey).join("\n");
}

function describeCost(response: DraftResponse): string {
  if (response.usage.costUsd !== null) {
    return `$${response.usage.costUsd.toFixed(4)}`;
  }
  return response.usage.credits !== null ? `${response.usage.credits.toFixed(3)} credits` : "";
}

export class Panel {
  private readonly elements: PanelElements;
  private readonly attachments = new AttachmentList((problem) => this.setStatus(problem, problem !== ""));
  private readonly automation = new AutomationBox((paused) => this.guarded(() => this.switchAutomation(paused))());
  // Called when the stop switch or the settings may have changed.
  onAutomationChanged: (chatId: string | null) => void = () => undefined;
  private chatId: string | null = null;
  private chatState: ChatState = "no-chat";
  private busy = false;
  private lastDraft: string | null = null;
  private lastInserted: string | null = null;

  constructor() {
    this.elements = this.build();
  }

  // --- chat changes ---

  async onChatChanged(chatId: string | null): Promise<void> {
    this.chatId = chatId;
    this.automation.stopCountdown("the chat was closed");
    this.automation.show({ replyMode: "draft", paused: false });
    this.resetDraft();
    if (this.busy) {
      // The running draft belongs to the previous chat.
      requestFromHost({ type: "cancel-draft" }).catch(() => undefined);
    }
    if (chatId === null) {
      this.setChatState("no-chat");
      return;
    }
    this.setChatState("checking");
    await this.loadChatStatus(chatId);
  }

  // Called when the user returns to the tab, for example after saving Settings.
  async refreshChatStatus(): Promise<void> {
    if (this.chatId !== null && this.chatState !== "checking") {
      await this.loadChatStatus(this.chatId);
      this.onAutomationChanged(this.chatId);
    }
  }

  private async loadChatStatus(chatId: string): Promise<void> {
    const status = await requestChatStatus(chatId);
    if (this.chatId !== chatId) {
      return;
    }
    if (!status.ok) {
      this.setChatState("error");
      this.setStatus(status.error, true);
      return;
    }
    if (this.chatState === "error") {
      this.setStatus("", false);
    }
    this.automation.show(status);
    const nextState: ChatState = status.allowed ? "ready" : "not-set-up";
    if (nextState !== this.chatState) {
      this.setChatState(nextState);
    }
    this.elements.chatLine.textContent = status.allowed
      ? status.hasFolder ? "Set up · answers from the project folders" : "Set up · general answers only"
      : "Not set up · click to set up";
    this.describeToggle();
  }

  // The page can show another chat before the watcher reports the change, so the
  // header is read again. Guards against a draft landing in the wrong chat.
  private isStillOpen(chatId: string | null): boolean {
    return chatId !== null && this.chatId === chatId && readChatIdentity().chatId === chatId;
  }

  // --- actions ---

  async runDraft(revise: boolean): Promise<void> {
    const chatId = this.chatId;
    if (this.busy || this.chatState !== "ready" || chatId === null || !this.isStillOpen(chatId)) {
      return;
    }
    const { messages, loadedCount, chat } = readLoadedMessages(maximumMessages);
    if (messages.length === 0) {
      this.setStatus("No messages loaded. Scroll to the latest messages first.", true);
      return;
    }
    const quotes = readQuotedMessages(getComposeBox()).slice(0, maximumQuotes);
    const instruction = this.elements.instruction.value.trim();
    const attachments = this.attachments.files;
    this.setBusy(true);
    try {
      const images = await this.readImages(chatId, quotes);
      if (!this.isStillOpen(chatId)) {
        return;
      }
      if (instruction === "" && attachments.length === 0 && hasNothingToRead(quotes, images)) {
        this.clearDraft();
        this.elements.draftBox.hidden = false;
        this.setStatus(describeNothingToRead(quotes, images), true);
        return;
      }
      const files = attachments.length === 0 ? "" : ` with ${attachments.length} attached file(s)`;
      this.setStatus(quotes.length > 0 ? `Drafting a reply to ${describeQuotes(quotes)}${files}…` : `Drafting from ${messages.length} of ${loadedCount} loaded messages${files}…`, false);
      const previousDraft = revise ? this.currentDraftText() : null;
      const result = await requestFromHost(toDraftRequest({ chatId, title: chat.title, messages, quotes, images, attachments, instruction, previousDraft }));
      if (this.isStillOpen(chatId)) {
        await this.showResult(result, { read: messages.length, loaded: loadedCount, quotes, images });
      }
    } finally {
      this.setBusy(false);
    }
  }

  // --- mentions (see mention-responder.ts) ---

  // A draft the user is working on must not be replaced.
  isFree(): boolean {
    const { preview, instruction } = this.elements;
    const isEdited = this.lastDraft !== null && preview.value !== this.lastDraft;
    return !this.busy && this.chatState === "ready" && !isEdited && instruction.value === "" && this.attachments.files.length === 0;
  }

  // Shows the draft in the panel only; the message box is left alone.
  async draftMention({ message }: Mention): Promise<DraftResponse | null> {
    const chatId = this.chatId;
    if (chatId === null || !this.isFree() || !this.isStillOpen(chatId)) {
      return null;
    }
    const { messages, loadedCount, chat } = readLoadedMessages(maximumMessages);
    const quotes = [message];
    this.setBusy(true);
    try {
      const images = await this.readImages(chatId, quotes);
      if (!this.isStillOpen(chatId) || hasNothingToRead(quotes, images)) {
        return null;
      }
      this.setStatus(`${message.sender} mentioned you. Drafting a reply…`, false);
      const request = toDraftRequest({ chatId, title: chat.title, messages, quotes, images, attachments: [], instruction: "", previousDraft: null });
      const result = await requestFromHost({ ...request, trigger: "mention" });
      const response = this.isStillOpen(chatId) ? this.acceptResult(result) : null;
      if (response !== null) {
        this.showDraft(response, { read: messages.length, loaded: loadedCount, quotes, images });
        this.setStatus("Draft ready. Use Insert, review it and press Send yourself.", false);
      }
      return response;
    } finally {
      this.setBusy(false);
    }
  }

  countDown(seconds: number, problem: () => string | null): Promise<string | null> {
    this.setCollapsed(false);
    this.setStatus("", false);
    return this.automation.countDown(seconds, () => problem() ?? (this.isFree() ? null : "you are working on the draft"));
  }

  showAutomationResult(text: string, isError: boolean): void {
    this.setStatus(text, isError);
  }

  private async switchAutomation(paused: boolean): Promise<void> {
    const result = await requestAutomation({ type: "automation-pause", paused });
    if (!result.ok) {
      this.setStatus(result.error, true);
      return;
    }
    await this.refreshChatStatus();
  }

  // An earlier draft answered another message, so Regenerate must not revise it.
  private clearDraft(): void {
    const { preview, meta, sources, note } = this.elements;
    this.lastDraft = null;
    preview.value = "";
    meta.textContent = "";
    sources.hidden = true;
    note.hidden = true;
  }

  // Asks for the current setting each time, so turning it off takes effect at once.
  private async readImages(chatId: string, quotes: readonly QuotedMessage[]): Promise<ImageReading> {
    const shown = quotes.reduce((total, quote) => total + quote.images.length, 0);
    if (shown === 0) {
      return { sent: null, shown };
    }
    const status = await requestChatStatus(chatId);
    return { sent: status.ok && status.readImages ? await readQuotedImages(quotes) : null, shown };
  }

  // Shows what went wrong, if anything.
  private acceptResult(result: Awaited<ReturnType<typeof requestFromHost>>): DraftResponse | null {
    if (!result.ok) {
      this.setStatus(result.error, result.error !== "Cancelled.");
      return null;
    }
    const response = result.response;
    if (response.type === "error") {
      this.setStatus(errorAdvice[response.code] ?? response.message, response.code !== "cancelled");
      if (response.code === "chat-not-allowed") {
        this.setChatState("not-set-up");
      }
      return null;
    }
    if (response.type !== "draft") {
      this.setStatus("Unexpected response.", true);
      return null;
    }
    return response;
  }

  private async showResult(result: Awaited<ReturnType<typeof requestFromHost>>, context: DraftContext): Promise<void> {
    const response = this.acceptResult(result);
    if (response === null) {
      return;
    }
    this.showDraft(response, context);
    if (quoteKeys(readQuotedMessages(getComposeBox()).slice(0, maximumQuotes)) !== quoteKeys(context.quotes)) {
      this.setStatus("The quote in the message box changed while drafting, so nothing was inserted. Use Insert or Draft reply again.", true);
      return;
    }
    await this.insert();
  }

  private showDraft(response: DraftResponse, context: DraftContext): void {
    const { read, loaded, quotes } = context;
    const { preview, meta, sources, note, draftBox } = this.elements;
    preview.value = response.draft;
    // As the text area keeps it, so that an edit can be told apart.
    this.lastDraft = preview.value;
    draftBox.hidden = false;
    const parts = [
      quotes.length === 0 ? "" : `replying to ${describeQuotes(quotes)}`,
      response.language,
      response.intent,
      `confidence ${response.confidence.toFixed(2)}`,
      `${response.agent} ${(response.durationMilliseconds / 1000).toFixed(1)} s`,
      describeCost(response),
      `read ${read}/${loaded} messages`,
      (response.imagesRead ?? 0) > 0 ? `${response.imagesRead} image(s) read` : "",
      response.usedFolder ? `${response.filesRead} file(s)` : "",
    ].filter((part) => part !== "");
    meta.textContent = parts.join(" · ");
    sources.replaceChildren(
      ...response.sources.map((source) => element("li", "", `${source.path}:${source.startLine}-${source.endLine}${source.state === undefined ? "" : ` · ${stateLabels[source.state]}`}`)),
    );
    sources.hidden = response.sources.length === 0;
    note.textContent = describeNotes(response, context).join("\n");
    note.hidden = note.textContent === "";
    if (response.intent === "clarify") {
      meta.textContent += " · asks a question back";
    }
    if (response.intent === "live") {
      meta.textContent += " · live-data question: the draft gives check steps, not the current status";
    }
  }

  private currentDraftText(): string | null {
    const text = this.elements.preview.value.trim();
    return text === "" ? this.lastDraft : text;
  }

  async insert(): Promise<void> {
    const text = this.currentDraftText();
    if (text === null) {
      this.setStatus("No draft yet.", true);
      return;
    }
    const chatId = this.chatId;
    if (!this.isStillOpen(chatId)) {
      this.setStatus("The open chat changed, so nothing was inserted.", true);
      return;
    }
    const result = await insertIntoComposeBox(text, insertMethods, this.lastInserted);
    if (this.chatId !== chatId) {
      return;
    }
    if (result.status === "inserted") {
      this.lastInserted = text;
    }
    this.setStatus(describeInsert(result), result.status !== "inserted");
  }

  async copy(): Promise<void> {
    const text = this.currentDraftText();
    if (text === null) {
      this.setStatus("No draft yet.", true);
      return;
    }
    await navigator.clipboard.writeText(text);
    this.setStatus("Draft copied.", false);
  }

  async cancel(): Promise<void> {
    await requestFromHost({ type: "cancel-draft" });
    this.setStatus("Cancelled.", false);
  }

  async openSettings(): Promise<void> {
    const { chatId, title } = readChatIdentity();
    await requestFromHost({ type: "open-settings", chatId, chatTitle: title === null ? null : clip(title, 300) });
  }

  async copyChatId(): Promise<void> {
    const { chatId } = readChatIdentity();
    if (chatId === null) {
      this.setStatus("No chat ID found on this page.", true);
      return;
    }
    await navigator.clipboard.writeText(chatId);
    this.setStatus(`Chat ID copied: ${chatId}`, false);
  }

  inspectDom(): void {
    const skeleton = buildDomSkeleton(getComposeBox());
    downloadText(`teams-skeleton-${Date.now()}.txt`, skeleton);
    this.setStatus(`Page outline downloaded (${skeleton.split("\n").length} lines). Review it before sharing.`, false);
  }

  // --- state ---

  private resetDraft(): void {
    this.attachments.clear();
    this.lastDraft = null;
    this.lastInserted = null;
    this.elements.preview.value = "";
    this.elements.instruction.value = "";
    this.elements.draftBox.hidden = true;
    this.setStatus("", false);
  }

  private setChatState(state: ChatState): void {
    this.chatState = state;
    const { root, draftButton, setupBox, chatLine } = this.elements;
    root.dataset["state"] = state;
    draftButton.hidden = state !== "ready";
    this.attachments.element.hidden = state !== "ready";
    setupBox.hidden = state !== "not-set-up";
    if (state === "no-chat") {
      chatLine.textContent = "Open a chat";
    } else if (state === "checking") {
      chatLine.textContent = "Checking this chat…";
    }
    // Collapse when there is nothing to do here, to stay out of the way.
    this.setCollapsed(state === "no-chat" || state === "not-set-up");
  }

  private setCollapsed(collapsed: boolean): void {
    this.elements.root.classList.toggle("collapsed", collapsed);
    this.elements.toggle.textContent = collapsed ? "+" : "–";
    this.describeToggle();
  }

  // Collapsed, only the logo is visible; its tooltip says what the panel would.
  private describeToggle(): void {
    const { root, toggle, chatLine } = this.elements;
    const label = root.classList.contains("collapsed") ? `Draft Assistant: ${chatLine.textContent ?? ""}` : "Collapse";
    toggle.title = label;
    toggle.setAttribute("aria-label", label);
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
    const { draftButton, cancelButton } = this.elements;
    draftButton.disabled = busy;
    draftButton.textContent = busy ? "Drafting…" : "Draft reply";
    cancelButton.hidden = !busy;
  }

  private setStatus(text: string, isError: boolean): void {
    this.elements.status.textContent = text;
    this.elements.status.classList.toggle("error", isError);
  }

  // --- layout ---

  private guarded(action: () => Promise<void> | void): () => void {
    return () => {
      Promise.resolve()
        .then(action)
        .catch((error: unknown) => this.setStatus(`Error: ${String(error)}`, true));
    };
  }

  private build(): PanelElements {
    const root = element("div", "panel");
    const { header, toggle, chatLine } = this.buildHeader(root);
    const draftButton = createButton("Draft reply", "primary", this.guarded(() => this.runDraft(false)));
    draftButton.title = "Shortcut: Alt+Shift+D";
    const cancelButton = createButton("Cancel", "secondary", this.guarded(() => this.cancel()));
    cancelButton.hidden = true;
    const setupBox = this.buildSetupBox();
    const { draftBox, preview, meta, sources, note, instruction } = this.buildDraftBox();
    const status = element("div", "status");
    const body = element("div", "body");
    body.append(this.automation.element, row(draftButton, cancelButton), this.attachments.element, setupBox, draftBox, status, this.buildLinks());
    root.append(header, body);
    this.attachments.acceptDropsOn(root);
    return { root, header, toggle, chatLine, draftButton, cancelButton, setupBox, draftBox, preview, meta, sources, note, instruction, status };
  }

  private buildHeader(root: HTMLDivElement): Pick<PanelElements, "header" | "toggle" | "chatLine"> {
    const header = element("div", "header");
    header.title = "Drag to move · double-click to reset";
    const mark = element("div", "mark");
    mark.append(createLogo(), element("span", "dot"));
    const title = element("div", "title");
    title.append(element("span", "name", "Draft Assistant"));
    const chatLine = element("div", "chat-line", "Open a chat");
    title.append(chatLine);
    const toggle = createButton("–", "icon", () => this.setCollapsed(!root.classList.contains("collapsed")));
    header.append(mark, title, toggle);
    header.addEventListener("click", (event) => {
      if (event.target !== toggle && root.classList.contains("collapsed")) {
        this.setCollapsed(false);
      }
    });
    return { header, toggle, chatLine };
  }

  private buildSetupBox(): HTMLDivElement {
    const setupBox = element("div", "setup");
    setupBox.append(
      element("p", "hint", "Drafts are off in this chat. Set it up to choose a description and, optionally, project folders."),
      createButton("Set up this chat", "primary", this.guarded(() => this.openSettings())),
    );
    setupBox.hidden = true;
    return setupBox;
  }

  private buildDraftBox(): Pick<PanelElements, "draftBox" | "preview" | "meta" | "sources" | "note" | "instruction"> {
    const preview = element("textarea", "preview");
    preview.rows = 5;
    preview.placeholder = "Draft";
    preview.setAttribute("aria-label", "Draft, editable");
    const meta = element("div", "meta");
    const sources = element("ul", "sources");
    sources.hidden = true;
    const note = element("div", "note");
    note.hidden = true;
    const instruction = element("input", "instruction");
    instruction.placeholder = "e.g. make it shorter";
    instruction.title = "Instruction for Regenerate";
    instruction.maxLength = maximumInstructionLength;
    const draftBox = element("div", "draft");
    draftBox.append(
      preview,
      meta,
      note,
      sources,
      row(instruction, createButton("Regenerate", "secondary", this.guarded(() => this.runDraft(true)))),
      row(createButton("Insert", "secondary", this.guarded(() => this.insert())), createButton("Copy", "secondary", this.guarded(() => this.copy()))),
    );
    draftBox.hidden = true;
    return { draftBox, preview, meta, sources, note, instruction };
  }

  private buildLinks(): HTMLDivElement {
    const links = element("div", "links");
    links.append(
      createButton("Settings", "link", this.guarded(() => this.openSettings())),
      createButton("Copy chat ID", "link", this.guarded(() => this.copyChatId())),
      createButton("Page outline", "link", this.guarded(() => this.inspectDom())),
    );
    return links;
  }

  mount(): HTMLElement {
    const host = document.createElement("div");
    const shadowRoot = host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = panelStyle;
    shadowRoot.append(style, this.elements.root);
    document.body.append(host);
    makeMovable(this.elements.root, this.elements.header);
    this.setChatState("no-chat");
    return host;
  }
}
