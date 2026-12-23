// Watches the open chat for new messages that @mention the user, if the chat is
// set to prepare drafts or to reply automatically. Reads nothing in other chats.
// The host decides whether a draft may be sent; this file adds what only the
// page knows, waits for the countdown and then sends.

import type { AutomationResponse, ContentRequest, DraftResponse, MentionEvent, ReplyMode } from "../../shared/message-types";
import { insertIntoComposeBox, insertMethods, isComposeBoxReady } from "./compose-box";
import { requestAutomation, requestChatStatus } from "./host-client";
import { hasNewerMessageFrom, readChatIdentity, readMentions, type Mention } from "./message-reader";
import { sendAutomaticReply } from "./send-button";

export const countdownSeconds = 30;
const checkDelayMilliseconds = 1_000;
const maximumAgeMilliseconds = 10 * 60_000;

export interface MentionPanel {
  // False while the user is drafting, editing or attaching something.
  isFree: () => boolean;
  draftMention: (mention: Mention) => Promise<DraftResponse | null>;
  // Resolves with the reason if it was stopped, or null when the time is up.
  countDown: (seconds: number, problem: () => string | null) => Promise<string | null>;
  showAutomationResult: (text: string, isError: boolean) => void;
}

interface WatchedChat {
  chatId: string;
  replyMode: ReplyMode;
  userDisplayName: string;
  since: number;
}

export class MentionResponder {
  private watched: WatchedChat | null = null;
  private busy = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly handled = new Set<string>();

  constructor(private readonly panel: MentionPanel) {}

  start(): void {
    new MutationObserver(() => this.schedule()).observe(document.body, { childList: true, subtree: true });
  }

  // Only messages that arrive from now on count; older mentions are never answered.
  async watch(chatId: string | null): Promise<void> {
    if (this.watched?.chatId !== chatId) {
      this.watched = null;
    }
    if (chatId === null) {
      return;
    }
    const status = await requestChatStatus(chatId);
    if (readChatIdentity().chatId !== chatId || !status.ok) {
      return;
    }
    const isOn = status.allowed && !status.paused && status.replyMode !== "draft" && status.userDisplayName !== null;
    this.watched = isOn
      ? { chatId, replyMode: status.replyMode, userDisplayName: status.userDisplayName ?? "", since: this.watched?.since ?? Date.now() }
      : null;
  }

  private schedule(): void {
    if (this.watched !== null && this.timer === null) {
      this.timer = setTimeout(() => {
        this.timer = null;
        this.check().catch((error: unknown) => this.panel.showAutomationResult(`Error: ${String(error)}`, true));
      }, checkDelayMilliseconds);
    }
  }

  async check(): Promise<void> {
    const watched = this.watched;
    if (watched === null || this.busy || readChatIdentity().chatId !== watched.chatId) {
      return;
    }
    const mention = readMentions(watched.userDisplayName).find(({ id }) => Number(id) > watched.since && !this.handled.has(id));
    if (mention === undefined) {
      return;
    }
    if (!this.panel.isFree()) {
      this.schedule();
      return;
    }
    this.busy = true;
    try {
      this.handled.add(mention.id);
      await this.handle(mention, watched);
    } finally {
      this.busy = false;
      this.schedule();
    }
  }

  private async handle(mention: Mention, watched: WatchedChat): Promise<void> {
    const key = { chatId: watched.chatId, messageId: mention.id };
    const isAnswered = hasNewerMessageFrom(watched.userDisplayName, mention.id);
    if (isAnswered || !(await requestAutomation({ type: "mention-claim", ...key })).ok) {
      return;
    }
    const response = await this.panel.draftMention(mention);
    if (response === null) {
      await this.report(mention, watched, "failed", "no draft could be made, see the panel");
      return;
    }
    if (watched.replyMode !== "auto-reply" || response.automaticReply === undefined) {
      await this.report(mention, watched, "draft-ready", null);
      return;
    }
    const { text, reason } = response.automaticReply;
    const problem = text === null ? reason ?? "it needs your review" : this.findProblem(mention, watched);
    if (text === null || problem !== null) {
      this.panel.showAutomationResult(`Not sent automatically: ${problem ?? ""}. Review the draft and send it yourself.`, false);
      await this.report(mention, watched, "draft-ready", problem);
      return;
    }
    await this.countDownAndSend(mention, watched, text);
  }

  private async countDownAndSend(mention: Mention, watched: WatchedChat, text: string): Promise<void> {
    await this.report(mention, watched, "countdown", null);
    const stopped = await this.panel.countDown(countdownSeconds, () => this.findProblem(mention, watched));
    if (stopped !== null) {
      this.panel.showAutomationResult(`Not sent: ${stopped}. The draft is still here.`, false);
      await this.report(mention, watched, "cancelled", null);
      return;
    }
    const claim = await requestAutomation({ type: "send-claim", chatId: watched.chatId, messageId: mention.id });
    // Checked again: asking the service worker takes a moment.
    const problem = claim.ok ? this.findProblem(mention, watched) : claim.error.replace(/\.$/, "");
    if (problem !== null) {
      this.panel.showAutomationResult(`Not sent: ${problem}. The draft is still here.`, true);
      await this.report(mention, watched, "failed", problem);
      return;
    }
    await this.send(mention, watched, text);
  }

  private async send(mention: Mention, watched: WatchedChat, text: string): Promise<void> {
    const previousFocus = document.activeElement;
    const inserted = await insertIntoComposeBox(text, insertMethods);
    const result = inserted.status === "inserted" && this.findProblem(mention, watched, false) === null ? await sendAutomaticReply(watched.chatId, text) : "not-sent";
    if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
      previousFocus.focus();
    }
    if (result === "sent") {
      this.panel.showAutomationResult(`Automatic reply sent to ${mention.message.sender}.`, false);
      await this.report(mention, watched, "sent", null);
      return;
    }
    const detail = result === "unknown" ? "it is not certain that it was sent, check the chat" : "Teams did not accept it, check the message box";
    this.panel.showAutomationResult(`Automatic reply: ${detail}.`, true);
    await this.report(mention, watched, "failed", detail);
  }

  // What only the page can tell. Null means the reply may go out.
  private findProblem(mention: Mention, watched: WatchedChat, needsEmptyBox = true): string | null {
    if (this.watched?.chatId !== watched.chatId || this.watched.replyMode !== "auto-reply" || readChatIdentity().chatId !== watched.chatId) {
      return "the chat was closed or automatic replies were turned off";
    }
    if (mention.hasFiles) {
      return "the message has a file or image";
    }
    if (hasNewerMessageFrom(watched.userDisplayName, mention.id)) {
      return "you already answered";
    }
    if (Date.now() - Number(mention.id) > maximumAgeMilliseconds) {
      return "the message is more than 10 minutes old";
    }
    return needsEmptyBox && !isComposeBoxReady() ? "the message box is not empty" : null;
  }

  private report(mention: Mention, { chatId }: WatchedChat, event: MentionEvent, detail: string | null): Promise<AutomationResponse> {
    const request: Extract<ContentRequest, { type: "mention-event" }> = {
      type: "mention-event", chatId, messageId: mention.id, event,
      sender: mention.message.sender.slice(0, 200),
      chatTitle: readChatIdentity().title?.slice(0, 300) ?? null,
      detail: detail?.slice(0, 300) ?? null,
    };
    return requestAutomation(request);
  }
}
