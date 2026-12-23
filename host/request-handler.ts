import { hostRequestSchema, type HostRequest, type HostResponse } from "../shared/message-types";
import type { LogFields } from "./logger";
import { createDraft, type DraftServiceOptions } from "./draft-service";
import { handleSettings, type SettingsServiceOptions } from "./settings-service";

export const hostVersion = "0.1.0";

export type HandlerOptions = DraftServiceOptions & SettingsServiceOptions;

export interface HandledMessage {
  response: HostResponse;
  requestType: string;
}

function readRequestId(value: unknown): string | null {
  if (typeof value === "object" && value !== null && "requestId" in value) {
    const requestId = (value).requestId;
    return typeof requestId === "string" && /^[0-9a-f-]{36}$/i.test(requestId) ? requestId : null;
  }
  return null;
}

async function respond(request: HostRequest, options: HandlerOptions): Promise<HostResponse> {
  switch (request.type) {
    case "ping":
      return { type: "pong", requestId: request.requestId, hostVersion };
    case "echo":
      return { type: "echo", requestId: request.requestId, payload: request.payload };
    case "draft":
      return createDraft(request, options);
    case "config-get":
    case "chat-save":
    case "chat-remove":
      return handleSettings(request, options);
  }
}

export async function handleMessage(value: unknown, options: HandlerOptions): Promise<HandledMessage> {
  const parsed = hostRequestSchema.safeParse(value);
  if (!parsed.success) {
    return {
      requestType: "invalid",
      response: { type: "error", requestId: readRequestId(value), code: "invalid-request", message: "The extension and the local helper do not match. Reload the extension in brave://extensions, then reload this tab." },
    };
  }
  return { requestType: parsed.data.type, response: await respond(parsed.data, options) };
}

// Only metadata: never message text, titles, drafts, paths or file names.
export function describeResponse(response: HostResponse): LogFields {
  switch (response.type) {
    case "draft":
      return {
        responseType: "draft",
        agent: response.agent,
        intent: response.intent,
        language: response.language,
        confidence: response.confidence,
        usedFolder: response.usedFolder,
        filesRead: response.filesRead,
        imagesRead: response.imagesRead ?? 0,
        unreadAttachments: response.unreadAttachments?.length ?? 0,
        sourceCount: response.sources.length,
        automaticReply: response.automaticReply === undefined ? "off" : response.automaticReply.text === null ? "held" : "allowed",
        draftLength: response.draft.length,
        agentMilliseconds: response.durationMilliseconds,
        inputTokens: response.usage.inputTokens,
        outputTokens: response.usage.outputTokens,
        costUsd: response.usage.costUsd,
        credits: response.usage.credits,
      };
    case "config":
      return { responseType: "config", chatCount: response.chats.length };
    case "error":
      return { responseType: "error", code: response.code };
    default:
      return { responseType: response.type };
  }
}
