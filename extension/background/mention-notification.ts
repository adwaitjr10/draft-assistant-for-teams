// Desktop notifications about mentions. Clicking one opens the Teams tab.
// Shows who asked and where, never message text.

import type { ContentRequest } from "../../shared/message-types";

type MentionEventRequest = Extract<ContentRequest, { type: "mention-event" }>;

const idPrefix = "mention:";

function describe({ event, sender, chatTitle, detail }: MentionEventRequest): { title: string; message: string } | null {
  const where = chatTitle === null || chatTitle === "" ? "a chat" : `"${chatTitle}"`;
  const reason = detail === null ? "" : ` Not sent: ${detail}.`;
  switch (event) {
    case "draft-ready":
      return { title: `${sender} mentioned you`, message: `Your draft in ${where} is waiting for you.${reason}` };
    case "countdown":
      return { title: `Replying to ${sender} in 30 seconds`, message: `Automatic reply in ${where}. Open Teams to read or cancel it.` };
    case "sent":
      return { title: `Replied to ${sender}`, message: `An automatic reply was sent in ${where}.` };
    case "failed":
      return { title: `${sender} mentioned you`, message: `No automatic reply in ${where}: ${detail ?? "something went wrong"}.` };
    case "cancelled":
      return null;
  }
}

export async function notifyAboutMention(request: MentionEventRequest, tabId: number): Promise<void> {
  const text = describe(request);
  if (text !== null) {
    // One notification per tab: the next one replaces it.
    const id = `${idPrefix}${tabId}`;
    await chrome.notifications.clear(id);
    await chrome.notifications.create(id, { type: "basic", iconUrl: chrome.runtime.getURL("icons/icon-128.png"), ...text });
  }
}

export async function openMentionTab(notificationId: string): Promise<void> {
  if (!notificationId.startsWith(idPrefix)) {
    return;
  }
  const tab = await chrome.tabs.update(Number(notificationId.slice(idPrefix.length)), { active: true });
  if (tab !== undefined) {
    await chrome.windows.update(tab.windowId, { focused: true });
  }
  await chrome.notifications.clear(notificationId);
}
