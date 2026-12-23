// Reads the chat identity and the messages Teams has loaded into the DOM.
// Teams virtualizes the list, so this only sees messages near the viewport.

import { teamsSelectors } from "../teams-selectors";
import { withoutInvisible } from "./invisible-text";

export interface ChatMessage {
  sender: string;
  time: string;
  text: string;
}

export interface ChatIdentity {
  chatId: string | null;
  title: string | null;
}

export interface ReadMessagesResult {
  chat: ChatIdentity;
  messages: ChatMessage[];
  loadedCount: number;
}

function visibleText(element: Element): string {
  return (element instanceof HTMLElement ? element.innerText : element.textContent ?? "").trim();
}

function readOptional(item: Element, selector: string): string | null {
  const element = item.querySelector(selector);
  return element === null ? null : visibleText(element);
}

function readTime(item: Element): string | null {
  const element = item.querySelector(teamsSelectors.messageTime);
  if (element === null) {
    return null;
  }
  return element.getAttribute("datetime") ?? element.getAttribute("title") ?? visibleText(element);
}

export function readChatIdentity(): ChatIdentity {
  const header = document.querySelector(teamsSelectors.chatHeader);
  const chatId = header?.id.startsWith(teamsSelectors.chatHeaderIdPrefix)
    ? header.id.slice(teamsSelectors.chatHeaderIdPrefix.length)
    : null;
  const titleElement = document.querySelector(teamsSelectors.chatTitle);
  return { chatId: chatId === "" ? null : chatId ?? null, title: titleElement === null ? null : visibleText(titleElement) };
}

interface LoadedMessage extends ChatMessage {
  id: string | null;
  images: HTMLImageElement[];
  item: Element;
}

// Smaller images are emojis and icons.
const minimumImageSidePixels = 64;

function readImages(item: Element): HTMLImageElement[] {
  return Array.from(item.querySelectorAll<HTMLImageElement>(teamsSelectors.messageImage))
    .filter((image) => image.naturalWidth >= minimumImageSidePixels && image.naturalHeight >= minimumImageSidePixels);
}

function readItems(): LoadedMessage[] {
  const messages: LoadedMessage[] = [];
  let previousSender = "";
  let previousTime = "";
  for (const item of Array.from(document.querySelectorAll(teamsSelectors.messageItem))) {
    const sender = readOptional(item, teamsSelectors.messageSender) ?? previousSender;
    const time = readTime(item) ?? previousTime;
    const content = item.querySelector(teamsSelectors.messageText);
    previousSender = sender;
    previousTime = time;
    // The content element id is "content-<message id>".
    messages.push({ id: /^content-(\d+)$/.exec(content?.id ?? "")?.[1] ?? null, sender, time, text: content === null ? "" : visibleText(content), images: readImages(item), item });
  }
  return messages;
}

export function readLoadedMessages(limit: number): ReadMessagesResult {
  const messages = readItems();
  return {
    chat: readChatIdentity(),
    messages: messages.slice(-limit).map(({ sender, time, text }) => ({ sender, time, text })),
    loadedCount: messages.length,
  };
}

export interface QuotedMessage extends ChatMessage {
  // False when the message is not loaded, so only the shortened text of the card is known.
  isComplete: boolean;
  // The time as the card shows it; the message itself may only have a machine-readable one.
  shownTime: string;
  // Images shown in the message; empty when it is not loaded.
  images: HTMLImageElement[];
  // The card as shown; tells whether the quote changed while drafting.
  cardKey: string;
}

function singleSpaced(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

// The message ID is the time it was sent, in milliseconds; the card shows that time to the minute.
function isSentAt(message: LoadedMessage, shownTime: string): boolean {
  const minute = Date.parse(shownTime);
  const sent = Number(message.id);
  return message.id !== null && !Number.isNaN(minute) && sent >= minute && sent < minute + 60_000;
}

// By message ID if the card names one; otherwise by sender and text, newest first.
// A message without text (an image or file) is found by sender and minute, if only one fits.
function findOriginal(card: Element, editor: Element, preview: ChatMessage, loaded: readonly LoadedMessage[]): LoadedMessage | null {
  let details = "";
  for (let element: Element | null = card; element !== null && element !== editor; element = element.parentElement) {
    details += Array.from(element.attributes).filter(({ name }) => name.startsWith("data-")).map(({ value }) => ` ${value}`).join("");
  }
  const named = loaded.find((message) => message.id !== null && message.id.length >= 10 && details.includes(message.id));
  if (named !== undefined) {
    return named;
  }
  const text = singleSpaced(preview.text);
  const start = text.replace(/(?:…|\.\.\.)$/, "").trim();
  const isShortened = start !== text;
  const fromSender = loaded.filter((message) => message.sender === preview.sender);
  const candidates = fromSender.filter((message) => message.text !== "").reverse();
  const withoutText = fromSender.filter((message) => withoutInvisible(message.text).trim() === "" && isSentAt(message, preview.time));
  return candidates.find((message) => singleSpaced(message.text) === text)
    ?? (isShortened && start !== "" ? candidates.find((message) => singleSpaced(message.text).startsWith(start)) : undefined)
    ?? (withoutText.length === 1 ? withoutText[0] : undefined)
    ?? null;
}

// The messages quoted in the message box with "Reply with quote".
export function readQuotedMessages(editor: Element | null): QuotedMessage[] {
  if (editor === null) {
    return [];
  }
  const cards = Array.from(editor.querySelectorAll(teamsSelectors.quoteCard));
  const loaded = cards.length === 0 ? [] : readItems();
  return cards.map((card) => {
    const timeElement = card.querySelector(teamsSelectors.quoteTime);
    // The name is the first text next to the time.
    const nameElement = timeElement?.parentElement?.querySelector("span") ?? null;
    const preview = {
      sender: nameElement === null || nameElement === timeElement ? "" : visibleText(nameElement),
      time: timeElement === null ? "" : visibleText(timeElement),
      text: readOptional(card, teamsSelectors.quoteText) ?? "",
    };
    const cardKey = [preview.sender, preview.time, preview.text].join("|");
    const original = findOriginal(card, editor, preview, loaded);
    return original === null
      ? { ...preview, isComplete: false, shownTime: preview.time, images: [], cardKey }
      : { sender: original.sender, time: original.time, text: original.text, isComplete: true, shownTime: preview.time, images: original.images, cardKey };
  });
}

export interface Mention {
  id: string;
  message: QuotedMessage;
  // Something in the message that the draft may not have used.
  hasFiles: boolean;
}

const botMarkPattern = /^\s*\[[^\]\n]{1,60} Bot · automatic reply\]/;

// Teams marks mentions of the signed-in user; the name is checked as well, so that
// @everyone, @channel or a change in Teams cannot start a reply.
function mentionsUser(item: Element, userDisplayName: string): boolean {
  const nameWords = new Set(singleSpaced(userDisplayName).toLowerCase().split(" "));
  return Array.from(item.querySelectorAll(teamsSelectors.messageMention)).some((element) => {
    const mark = element.getAttribute("data-at-mention") ?? "";
    const words = singleSpaced(withoutInvisible(visibleText(element)).replace(/^@/, "")).toLowerCase().split(" ");
    return mark !== "" && mark !== "false" && element.closest(teamsSelectors.quoteCard) === null && words.every((word) => word !== "" && nameWords.has(word));
  });
}

// Loaded messages from others that @mention the user, oldest first. Replies of other bots are left out.
export function readMentions(userDisplayName: string): Mention[] {
  return readItems().flatMap(({ id, sender, time, text, images, item }) => {
    if (id === null || sender === "" || sender === userDisplayName || botMarkPattern.test(text) || !mentionsUser(item, userDisplayName)) {
      return [];
    }
    const shownTime = readOptional(item, teamsSelectors.messageTime) ?? "";
    const hasFiles = images.length > 0 || item.querySelector(teamsSelectors.messageFiles) !== null || item.querySelector(teamsSelectors.messageImage) !== null;
    return [{ id, hasFiles, message: { sender, time, text, isComplete: true, shownTime, images, cardKey: id } }];
  });
}

export function hasNewerMessageFrom(userDisplayName: string, messageId: string): boolean {
  return readItems().some(({ id, sender }) => id !== null && sender === userDisplayName && Number(id) > Number(messageId));
}
