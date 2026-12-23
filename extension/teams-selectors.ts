// Every Teams selector lives in this file.
// Source: anonymised DOM skeleton of live Teams web (teams.cloud.microsoft), 2026-12-22.
// Only data-tid, data-testid, role and element ids are used, never generated class names.
// The Send button is deliberately absent; only content/send-button.ts may know it (see check-no-send.mjs).

export interface TeamsSelectors {
  chatHeader: string;
  chatHeaderIdPrefix: string;
  chatTitle: string;
  messageItem: string;
  messageSender: string;
  messageTime: string;
  messageText: string;
  messageImage: string;
  messageMention: string;
  messageFiles: string;
  composeBox: string;
  quoteCard: string;
  quoteTime: string;
  quoteText: string;
}

export const teamsSelectors: TeamsSelectors = {
  // The header element id is "chat-header-<chat id>", for example "chat-header-48:notes".
  chatHeader: "[data-tid=\"app-layout-area--header\"] [id^=\"chat-header-\"]",
  chatHeaderIdPrefix: "chat-header-",
  chatTitle: "[data-tid=\"chat-title\"]",
  // A list item that holds a message; date dividers are list items without one.
  messageItem: "[data-tid=\"message-pane-list-runway\"] [data-tid=\"chat-pane-item\"]:has([data-tid=\"chat-pane-message\"])",
  // Follow-up messages from the same person may have no author or time; the reader carries them over.
  messageSender: "[data-tid=\"message-author-name\"]",
  messageTime: "time",
  messageText: "[data-tid=\"chat-pane-message\"] [data-message-content]",
  messageImage: "[data-tid=\"chat-pane-message\"] [data-message-content] img",
  // Outline of 2026-12-24: only the mention of the signed-in user had "data-at-mention".
  messageMention: "[data-tid=\"chat-pane-message\"] [data-message-content] [data-at-mention]",
  messageFiles: "[data-tid=\"file-attachment-grid\"]",
  // CKEditor 5 instance inside the compose footer.
  composeBox: "[data-tid=\"chat-pane-compose-message-footer\"] [data-tid=\"ckeditor\"][contenteditable=\"true\"][role=\"textbox\"]",
  // "Reply with quote" puts a card inside the editor (outline of 2026-12-23).
  quoteCard: "[data-tid=\"quoted-reply-card\"]",
  quoteTime: "[data-tid=\"quoted-reply-timestamp\"]",
  quoteText: "[data-tid=\"quoted-reply-preview-content\"]",
};
