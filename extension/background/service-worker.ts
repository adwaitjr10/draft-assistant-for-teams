// Relays validated requests to the native host. One host process per request;
// disconnecting it cancels the agent.
// Two kinds of senders, kept apart:
// - the Teams content script: ping, echo, draft, cancel, open settings;
// - the extension's own settings page: read and change chat mappings.
// A Teams page can never reach the settings requests.

import {
  contentRequestSchema,
  hostName,
  hostResponseSchema,
  settingsRequestSchema,
  type AutomationResponse,
  type BackgroundResponse,
  type ChatStatusResponse,
  type ContentRequest,
  type HostRequest,
  type HostResponse,
  type ReplyMode,
  type SettingsRequest,
} from "../../shared/message-types";
import { claimMention, claimSend, isPaused, recordEvent, setPaused } from "./automation";
import { notifyAboutMention, openMentionTab } from "./mention-notification";

// Longer than the host's own 90 s agent deadline, so the host reports it.
const hostTimeoutMilliseconds = 110_000;
const allowedTeamsOrigins = new Set(["https://teams.cloud.microsoft", "https://teams.microsoft.com"]);
const settingsPageUrl = chrome.runtime.getURL("options/options.html");
const activeDraftCancellations = new Map<number, () => void>();

type SenderKind = "teams" | "settings" | "untrusted";

function classifySender(sender: chrome.runtime.MessageSender): SenderKind {
  if (sender.id !== chrome.runtime.id || sender.url === undefined) {
    return "untrusted";
  }
  const url = new URL(sender.url);
  if (`${url.origin}${url.pathname}` === settingsPageUrl) {
    return "settings";
  }
  if (allowedTeamsOrigins.has(url.origin) && sender.tab?.id !== undefined) {
    return "teams";
  }
  return "untrusted";
}

type AutomationRequest = Extract<ContentRequest, { type: "mention-claim" | "send-claim" | "mention-event" | "automation-pause" }>;
type HostBoundRequest = Exclude<ContentRequest, { type: "cancel-draft" | "open-settings" | "chat-status" | AutomationRequest["type"] }> | SettingsRequest;

function toHostRequest(request: HostBoundRequest): HostRequest {
  const requestId = crypto.randomUUID();
  switch (request.type) {
    case "ping":
    case "config-get":
      return { type: request.type, requestId };
    case "echo":
      return { type: "echo", requestId, payload: request.payload };
    case "draft":
    case "chat-save":
    case "chat-remove":
      return { ...request, requestId };
  }
}

function sendToHost(request: HostRequest, onStarted: (cancel: () => void) => void): Promise<HostResponse> {
  return new Promise((resolve, reject) => {
    const port = chrome.runtime.connectNative(hostName);
    const timer = setTimeout(() => {
      port.disconnect();
      reject(new Error("Native host timed out."));
    }, hostTimeoutMilliseconds);
    // Chrome does not fire onDisconnect for our own disconnect(), so cancelling
    // must settle the promise itself.
    onStarted(() => {
      clearTimeout(timer);
      port.disconnect();
      reject(new Error("Cancelled."));
    });
    port.onMessage.addListener((message: unknown) => {
      clearTimeout(timer);
      port.disconnect();
      const parsed = hostResponseSchema.safeParse(message);
      if (!parsed.success || (parsed.data.requestId !== null && parsed.data.requestId !== request.requestId)) {
        reject(new Error("Native host sent an invalid response."));
        return;
      }
      resolve(parsed.data);
    });
    port.onDisconnect.addListener(() => {
      clearTimeout(timer);
      reject(new Error(chrome.runtime.lastError?.message ?? "Native host disconnected."));
    });
    port.postMessage(request);
  });
}

function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/native messaging host not found/i.test(message)) {
    return "The local helper is not installed. Run: npm run install-host";
  }
  if (/forbidden/i.test(message)) {
    return "The local helper does not accept this extension ID. Run: npm run install-host";
  }
  if (/exited|disconnected/i.test(message)) {
    return "The local helper stopped unexpectedly. Check ~/Library/Logs/teams-draft-assistant/host.log";
  }
  return message;
}

async function forward(request: HostBoundRequest, onStarted: (cancel: () => void) => void = () => undefined): Promise<BackgroundResponse> {
  const startedAt = performance.now();
  try {
    const response = await sendToHost(toHostRequest(request), onStarted);
    if (request.type === "chat-save" || request.type === "chat-remove") {
      allowlistCache = null;
    }
    return { ok: true, response, durationMilliseconds: Math.round(performance.now() - startedAt) };
  } catch (error: unknown) {
    return { ok: false, error: friendlyError(error) };
  }
}

// Which chats are set up, cached briefly so switching chats does not start the
// host every time. Folder paths stay in the service worker.
interface AllowlistEntry {
  hasFolder: boolean;
  readImages: boolean;
  replyMode: ReplyMode;
}
const allowlistLifetimeMilliseconds = 60_000;
interface Allowlist {
  loadedAt: number;
  userDisplayName: string | null;
  chats: Map<string, AllowlistEntry>;
}
let allowlistCache: Allowlist | null = null;

async function loadAllowlist(): Promise<Allowlist> {
  if (allowlistCache !== null && Date.now() - allowlistCache.loadedAt < allowlistLifetimeMilliseconds) {
    return allowlistCache;
  }
  const response = await sendToHost({ type: "config-get", requestId: crypto.randomUUID() }, () => undefined);
  if (response.type !== "config") {
    throw new Error(response.type === "error" ? response.message : "Unexpected host response.");
  }
  const chats = new Map(response.chats.map((chat) => [chat.chatId, { hasFolder: chat.folders.length > 0, readImages: chat.readImages, replyMode: chat.replyMode }]));
  const allowlist = { loadedAt: Date.now(), userDisplayName: response.userDisplayName, chats };
  allowlistCache = allowlist;
  return allowlist;
}

async function chatStatus(chatId: string): Promise<ChatStatusResponse> {
  try {
    const [{ chats, userDisplayName }, paused] = await Promise.all([loadAllowlist(), isPaused()]);
    const entry = chats.get(chatId);
    return {
      ok: true, allowed: entry !== undefined, hasFolder: entry?.hasFolder ?? false, readImages: entry?.readImages ?? false,
      replyMode: entry?.replyMode ?? "draft", userDisplayName: entry === undefined ? null : userDisplayName, paused,
    };
  } catch (error: unknown) {
    return { ok: false, error: friendlyError(error) };
  }
}

// Reads the settings anew, so a change made a moment ago counts.
async function isAutomaticReplyOn(chatId: string): Promise<boolean> {
  allowlistCache = null;
  return (await loadAllowlist()).chats.get(chatId)?.replyMode === "auto-reply";
}

async function handleAutomation(request: AutomationRequest, tabId: number): Promise<AutomationResponse> {
  switch (request.type) {
    case "automation-pause":
      await setPaused(request.paused);
      return { ok: true };
    case "mention-claim":
      return claimMention(request);
    case "send-claim":
      return (await isAutomaticReplyOn(request.chatId)) ? claimSend(request) : { ok: false, error: "Automatic replies are off in this chat." };
    case "mention-event":
      await recordEvent(request, request.event);
      await notifyAboutMention(request, tabId);
      return { ok: true };
  }
}

function cancelDraft(tabId: number): BackgroundResponse {
  const cancel = activeDraftCancellations.get(tabId);
  activeDraftCancellations.delete(tabId);
  cancel?.();
  return { ok: false, error: cancel === undefined ? "Nothing to cancel." : "Cancelled." };
}

async function runDraft(request: Extract<ContentRequest, { type: "draft" }>, tabId: number): Promise<BackgroundResponse> {
  cancelDraft(tabId);
  let ownCancel: (() => void) | null = null;
  try {
    return await forward(request, (cancel) => {
      ownCancel = cancel;
      activeDraftCancellations.set(tabId, cancel);
    });
  } finally {
    // A newer draft in the same tab may have registered its own cancellation.
    if (activeDraftCancellations.get(tabId) === ownCancel) {
      activeDraftCancellations.delete(tabId);
    }
  }
}

async function openSettings(chatId: string | null, chatTitle: string | null): Promise<BackgroundResponse> {
  const url = new URL(settingsPageUrl);
  if (chatId !== null) {
    url.searchParams.set("chatId", chatId);
  }
  if (chatTitle !== null) {
    url.searchParams.set("title", chatTitle);
  }
  await chrome.tabs.create({ url: url.toString() });
  return { ok: false, error: "Settings opened." };
}

type TeamsResponse = BackgroundResponse | ChatStatusResponse | AutomationResponse;

async function handleTeams(message: unknown, tabId: number): Promise<TeamsResponse> {
  const parsed = contentRequestSchema.safeParse(message);
  if (!parsed.success) {
    return { ok: false, error: "Invalid request." };
  }
  const request = parsed.data;
  switch (request.type) {
    case "cancel-draft":
      return cancelDraft(tabId);
    case "open-settings":
      return openSettings(request.chatId, request.chatTitle);
    case "chat-status":
      return chatStatus(request.chatId);
    case "draft":
      return runDraft(request, tabId);
    case "mention-claim":
    case "send-claim":
    case "mention-event":
    case "automation-pause":
      return handleAutomation(request, tabId);
    default:
      return forward(request);
  }
}

async function handleSettings(message: unknown): Promise<BackgroundResponse> {
  const parsed = settingsRequestSchema.safeParse(message);
  return parsed.success ? forward(parsed.data) : { ok: false, error: "Invalid request." };
}

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse: (response: TeamsResponse) => void) => {
  const kind = classifySender(sender);
  const tabId = sender.tab?.id;
  let task: Promise<TeamsResponse>;
  if (kind === "teams" && tabId !== undefined) {
    task = handleTeams(message, tabId);
  } else if (kind === "settings") {
    task = handleSettings(message);
  } else {
    sendResponse({ ok: false, error: "Untrusted sender." });
    return false;
  }
  task.then(sendResponse, (error: unknown) => sendResponse({ ok: false, error: String(error) }));
  return true;
});

chrome.notifications.onClicked.addListener((notificationId) => {
  openMentionTab(notificationId).catch(() => undefined);
});

// Keyboard shortcut (chrome://extensions/shortcuts). Asks the content script in
// the active tab to run Draft reply; it does nothing outside Teams.
chrome.commands.onCommand.addListener((command) => {
  if (command !== "draft-reply") {
    return;
  }
  chrome.tabs.query({ active: true, currentWindow: true }).then(
    ([tab]) => {
      if (tab?.id !== undefined) {
        chrome.tabs.sendMessage(tab.id, { type: "run-draft-command" }).catch(() => undefined);
      }
    },
    () => undefined,
  );
});
