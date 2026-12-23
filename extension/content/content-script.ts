import { runDraftCommandSchema } from "../../shared/message-types";
import { watchChat } from "./chat-watcher";
import { MentionResponder } from "./mention-responder";
import { Panel } from "./panel";

function start(): void {
  if (window.top !== window) {
    return;
  }
  const panel = new Panel();
  panel.mount();
  const responder = new MentionResponder(panel);
  responder.start();
  panel.onAutomationChanged = (chatId) => {
    responder.watch(chatId).catch(() => undefined);
  };
  watchChat((chatId) => {
    panel.onChatChanged(chatId).catch(() => undefined);
    responder.watch(chatId).catch(() => undefined);
  });
  // Settings open in another tab or window; pick up a new mapping on return.
  const refresh = (): void => {
    if (document.visibilityState === "visible") {
      panel.refreshChatStatus().catch(() => undefined);
    }
  };
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("focus", refresh);
  // Keyboard shortcut, relayed by our own service worker only.
  chrome.runtime.onMessage.addListener((message: unknown, sender) => {
    if (sender.id === chrome.runtime.id && runDraftCommandSchema.safeParse(message).success) {
      panel.runDraft(false).catch(() => undefined);
    }
    return false;
  });
}

start();
