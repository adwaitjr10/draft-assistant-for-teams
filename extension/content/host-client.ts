import {
  automationResponseSchema,
  backgroundResponseSchema,
  chatStatusResponseSchema,
  type AutomationResponse,
  type BackgroundResponse,
  type ChatStatusResponse,
  type ContentRequest,
} from "../../shared/message-types";

type AutomationRequest = Extract<ContentRequest, { type: "mention-claim" | "send-claim" | "mention-event" | "automation-pause" }>;

export async function requestAutomation(request: AutomationRequest): Promise<AutomationResponse> {
  try {
    const raw: unknown = await chrome.runtime.sendMessage(request);
    const parsed = automationResponseSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ok: false, error: "Invalid response from the extension." };
  } catch {
    return { ok: false, error: "The extension was reloaded. Reload this Teams tab." };
  }
}

export async function requestFromHost(request: Exclude<ContentRequest, { type: "chat-status" | AutomationRequest["type"] }>): Promise<BackgroundResponse> {
  try {
    const raw: unknown = await chrome.runtime.sendMessage(request);
    const parsed = backgroundResponseSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ok: false, error: "Invalid response from the extension." };
  } catch {
    return { ok: false, error: "The extension was reloaded. Reload this Teams tab." };
  }
}

export async function requestChatStatus(chatId: string): Promise<ChatStatusResponse> {
  try {
    const raw: unknown = await chrome.runtime.sendMessage({ type: "chat-status", chatId });
    const parsed = chatStatusResponseSchema.safeParse(raw);
    return parsed.success ? parsed.data : { ok: false, error: "Invalid response from the extension." };
  } catch {
    return { ok: false, error: "The extension was reloaded. Reload this Teams tab." };
  }
}
