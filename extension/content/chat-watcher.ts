// Tells the panel when the open chat changes. Reads only the chat ID from the
// header element's id; never message text. Teams is a single-page app, so DOM
// changes are the only signal; the callback is debounced and cheap.

import { readChatIdentity } from "./message-reader";

const debounceMilliseconds = 400;

export function watchChat(onChange: (chatId: string | null) => void): () => void {
  let current: string | null | undefined;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const check = (): void => {
    timer = null;
    const { chatId } = readChatIdentity();
    if (chatId !== current) {
      current = chatId;
      onChange(chatId);
    }
  };
  const schedule = (): void => {
    if (timer === null) {
      timer = setTimeout(check, debounceMilliseconds);
    }
  };

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["id"] });
  check();
  return () => {
    observer.disconnect();
    if (timer !== null) {
      clearTimeout(timer);
    }
  };
}
