// The only file that may press Send; check-no-send.mjs enforces this and allows
// only mention-responder.ts to use it. Sends nothing but the exact text given.

import { composeBoxText, isComposeBoxReady, sameText } from "./compose-box";
import { readChatIdentity } from "./message-reader";

// Outlines of live Teams, 2026-12-23: the button has one of two names.
const sendButtonSelector = "[data-tid=\"sendMessageCommands-send\"], [data-tid=\"newMessageCommands-send\"]";
const sentWaitMilliseconds = 5_000;
const pollMilliseconds = 100;

export type SendResult = "sent" | "not-sent" | "unknown";

function findSendButton(): HTMLButtonElement | null {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(sendButtonSelector));
  const [button] = buttons;
  // More than one is ambiguous and refused.
  return buttons.length === 1 && button !== undefined && !button.disabled && button.getAttribute("aria-disabled") !== "true" ? button : null;
}

export async function sendAutomaticReply(chatId: string, text: string): Promise<SendResult> {
  const button = findSendButton();
  // No "await" between these checks and the click, so nothing can change in between.
  if (button === null || readChatIdentity().chatId !== chatId || !sameText(composeBoxText() ?? "", text)) {
    return "not-sent";
  }
  button.click();
  const deadline = Date.now() + sentWaitMilliseconds;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, pollMilliseconds));
    if (readChatIdentity().chatId !== chatId) {
      return "unknown";
    }
    if (isComposeBoxReady()) {
      return "sent";
    }
  }
  return "unknown";
}
