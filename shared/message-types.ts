// Messages between content script, settings page, service worker and native host.
// Validated with Zod on every boundary, in both directions.

import { z } from "zod";
import { maximumAttachedBytes, maximumAttachments } from "./attachments";

export const hostName = "local.teams_draft_assistant";

export const maximumEchoLength = 10_000;
export const maximumMessages = 20;
export const maximumMessageTextLength = 4_000;
export const maximumDraftLength = 4_000;
export const maximumInstructionLength = 500;
export const maximumQuotes = 5;
export const maximumQuotedImages = 3;
export const maximumQuotedImageBytes = 700 * 1024;
export const maximumSources = 20;
export const maximumNoteLength = 400;

export const chatIdSchema = z.string().trim().min(1).max(300);
export const agentNameSchema = z.enum(["claude", "kiro"]);
export type AgentName = z.infer<typeof agentNameSchema>;

export const chatMessageSchema = z
  .object({
    sender: z.string().max(200),
    time: z.string().max(100),
    text: z.string().max(maximumMessageTextLength),
  })
  .strict();
export type ChatMessage = z.infer<typeof chatMessageSchema>;

// Checked by the host: only real PNG, JPEG and WebP images are kept.
export const quotedImageSchema = z
  .object({
    // Position in quotedMessages.
    quote: z.number().int().min(0).max(maximumQuotes - 1),
    // Base64.
    data: z.string().min(1).max(Math.ceil(maximumQuotedImageBytes / 3) * 4),
  })
  .strict();
export type QuotedImage = z.infer<typeof quotedImageSchema>;

// A file the user attached in the panel; the host checks name and content.
export const attachmentSchema = z
  .object({
    name: z.string().min(1).max(300),
    // Base64.
    data: z.string().max(Math.ceil(maximumAttachedBytes / 3) * 4),
  })
  .strict();
export type Attachment = z.infer<typeof attachmentSchema>;

// What happens when someone @mentions the user in a chat that is open:
// nothing, a prepared draft, or a reply that is sent after a countdown.
export const replyModeSchema = z.enum(["draft", "auto-draft", "auto-reply"]);
export type ReplyMode = z.infer<typeof replyModeSchema>;

const draftFieldsSchema = {
  chatId: chatIdSchema,
  chatTitle: z.string().max(300).nullable(),
  messages: z.array(chatMessageSchema).min(1).max(maximumMessages),
  // Messages the user is replying to with a quote; the draft answers only these.
  quotedMessages: z.array(chatMessageSchema).max(maximumQuotes).optional(),
  quotedImages: z.array(quotedImageSchema).max(maximumQuotedImages).optional(),
  attachments: z.array(attachmentSchema).max(maximumAttachments).optional(),
  instruction: z.string().max(maximumInstructionLength).nullable(),
  // The draft being revised by Regenerate, so "make it shorter" has something to shorten.
  // Optional on the wire so an extension that predates Regenerate still works.
  previousDraft: z.string().max(maximumDraftLength).nullable().default(null),
  // Not started by the user but by an @mention; the host checks that the chat allows it.
  trigger: z.literal("mention").optional(),
};

export const maximumFolders = 5;
// The name is what the agent and the panel show, for example "code/src/index.ts".
export const folderNamePattern = /^[a-z0-9][a-z0-9-]{0,29}$/;
export const mappedFolderSchema = z
  .object({
    name: z.string().regex(folderNamePattern, "Folder names use small letters, digits and hyphens."),
    // Absolute path typed by the user on the settings page; the host validates it.
    path: z.string().min(1).max(1_000),
  })
  .strict();
export type MappedFolder = z.infer<typeof mappedFolderSchema>;
export const mappedFoldersSchema = z
  .array(mappedFolderSchema)
  .max(maximumFolders)
  .refine((folders) => new Set(folders.map((folder) => folder.name)).size === folders.length, "Folder names must be different.");

const chatSettingsFieldsSchema = {
  chatId: chatIdSchema,
  label: z.string().max(500),
  agent: agentNameSchema.nullable(),
  folders: mappedFoldersSchema,
  // Questions about the user's own progress are answered from their git commits.
  taskUpdates: z.boolean().default(false),
  // Images in a quoted message go to the agent; text in them cannot be redacted.
  readImages: z.boolean().default(false),
  replyMode: replyModeSchema.default("draft"),
};

// Teams message IDs are the time of sending in milliseconds.
const messageIdSchema = z.string().regex(/^\d{10,20}$/);
const mentionFieldsSchema = { chatId: chatIdSchema, messageId: messageIdSchema };
export const mentionEventSchema = z.enum(["draft-ready", "countdown", "sent", "cancelled", "failed"]);
export type MentionEvent = z.infer<typeof mentionEventSchema>;

// Content script (Teams page) -> service worker. Never paths, agents or config.
export const contentRequestSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping") }).strict(),
  z.object({ type: z.literal("echo"), payload: z.string().max(maximumEchoLength) }).strict(),
  z.object({ type: z.literal("draft"), ...draftFieldsSchema }).strict(),
  z.object({ type: z.literal("cancel-draft") }).strict(),
  z.object({ type: z.literal("open-settings"), chatId: chatIdSchema.nullable(), chatTitle: z.string().max(300).nullable() }).strict(),
  z.object({ type: z.literal("chat-status"), chatId: chatIdSchema }).strict(),
  // Each mention is handled once, by one tab.
  z.object({ type: z.literal("mention-claim"), ...mentionFieldsSchema }).strict(),
  // Asked right before sending; the service worker checks mode, stop switch and hourly limit.
  z.object({ type: z.literal("send-claim"), ...mentionFieldsSchema }).strict(),
  // Shown to the user as a notification; only time, chat and event are stored.
  z.object({ type: z.literal("mention-event"), ...mentionFieldsSchema, event: mentionEventSchema, sender: z.string().max(200), chatTitle: z.string().max(300).nullable(), detail: z.string().max(300).nullable() }).strict(),
  z.object({ type: z.literal("automation-pause"), paused: z.boolean() }).strict(),
]);
export type ContentRequest = z.infer<typeof contentRequestSchema>;

// Settings page (extension origin only) -> service worker.
export const settingsRequestSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("config-get") }).strict(),
  z.object({ type: z.literal("chat-save"), ...chatSettingsFieldsSchema }).strict(),
  z.object({ type: z.literal("chat-remove"), chatId: chatIdSchema }).strict(),
]);
export type SettingsRequest = z.infer<typeof settingsRequestSchema>;

// Service worker -> native host.
export const hostRequestSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("ping"), requestId: z.uuid() }).strict(),
  z.object({ type: z.literal("echo"), requestId: z.uuid(), payload: z.string().max(maximumEchoLength) }).strict(),
  z.object({ type: z.literal("draft"), requestId: z.uuid(), ...draftFieldsSchema }).strict(),
  z.object({ type: z.literal("config-get"), requestId: z.uuid() }).strict(),
  z.object({ type: z.literal("chat-save"), requestId: z.uuid(), ...chatSettingsFieldsSchema }).strict(),
  z.object({ type: z.literal("chat-remove"), requestId: z.uuid(), chatId: chatIdSchema }).strict(),
]);
export type HostRequest = z.infer<typeof hostRequestSchema>;
export type DraftRequest = Extract<HostRequest, { type: "draft" }>;
export type ChatSaveRequest = Extract<HostRequest, { type: "chat-save" }>;

// "live": about the current state of the deployed environment (status, did it run,
// is it resolved). The agent never sees live data; it answers with how to check.
export const intentSchema = z.enum(["answer", "codebase", "debug", "live", "clarify"]);
export type Intent = z.infer<typeof intentSchema>;

export const languageSchema = z.enum(["hinglish", "hindi", "english", "other"]);
export type Language = z.infer<typeof languageSchema>;

export const sourceSchema = z
  .object({
    path: z.string().min(1).max(500),
    startLine: z.number().int().min(1),
    endLine: z.number().int().min(1),
  })
  .strict();
export type Source = z.infer<typeof sourceSchema>;

// Found by the host, not claimed by the agent: code that is not in the main
// branch, or a planning document. Users may not have it yet.
export const fileStateSchema = z.enum(["unmerged", "plan"]);
export type FileState = z.infer<typeof fileStateSchema>;
export const checkedSourceSchema = sourceSchema.extend({ state: fileStateSchema.optional() });
export type CheckedSource = z.infer<typeof checkedSourceSchema>;

export const errorCodeSchema = z.enum([
  "invalid-request",
  "message-too-large",
  "internal-error",
  "chat-not-allowed",
  "agent-unavailable",
  "agent-not-verified",
  "agent-failed",
  "agent-timeout",
  "invalid-agent-output",
  "invalid-folder",
  "invalid-attachment",
  "automation-off",
  "cancelled",
]);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const usageSchema = z
  .object({
    inputTokens: z.number().nullable(),
    outputTokens: z.number().nullable(),
    costUsd: z.number().nullable(),
    credits: z.number().nullable(),
  })
  .strict();
export type Usage = z.infer<typeof usageSchema>;

export const chatSettingsSchema = z.object(chatSettingsFieldsSchema).strict();
export type ChatSettings = z.infer<typeof chatSettingsSchema>;

export const agentStatusSchema = z
  .object({
    name: agentNameSchema,
    configured: z.boolean(),
    verified: z.boolean(),
    model: z.string().nullable(),
    codebaseModel: z.string().nullable(),
  })
  .strict();
export type AgentStatus = z.infer<typeof agentStatusSchema>;

// Only for a mention in a chat with automatic replies: the message to send, or why not to.
export const automaticReplySchema = z.object({ text: z.string().max(maximumDraftLength + 2_000).nullable(), reason: z.string().max(200).nullable() }).strict();
export type AutomaticReply = z.infer<typeof automaticReplySchema>;

// Native host -> service worker.
export const hostResponseSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("pong"), requestId: z.uuid(), hostVersion: z.string() }).strict(),
  z.object({ type: z.literal("echo"), requestId: z.uuid(), payload: z.string().max(maximumEchoLength) }).strict(),
  z
    .object({
      type: z.literal("draft"),
      requestId: z.uuid(),
      agent: z.string(),
      intent: intentSchema,
      language: languageSchema,
      draft: z.string().max(maximumDraftLength),
      confidence: z.number().min(0).max(1),
      usedFolder: z.boolean(),
      filesRead: z.number().int().min(0),
      // Only when the request had quoted images.
      imagesRead: z.number().int().min(0).optional(),
      // Attached files the agent never opened; only when there are any.
      unreadAttachments: z.array(z.string()).max(maximumAttachments).optional(),
      sources: z.array(checkedSourceSchema).max(maximumSources),
      // For the user only; never part of the draft.
      note: z.string().max(maximumNoteLength).nullable().default(null),
      automaticReply: automaticReplySchema.optional(),
      durationMilliseconds: z.number(),
      usage: usageSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("config"),
      requestId: z.uuid(),
      defaultAgent: agentNameSchema,
      userDisplayName: z.string().nullable().default(null),
      agents: z.array(agentStatusSchema),
      chats: z.array(chatSettingsSchema),
    })
    .strict(),
  z.object({ type: z.literal("error"), requestId: z.uuid().nullable(), code: errorCodeSchema, message: z.string() }).strict(),
]);
export type HostResponse = z.infer<typeof hostResponseSchema>;
export type DraftResponse = Extract<HostResponse, { type: "draft" }>;
export type ConfigResponse = Extract<HostResponse, { type: "config" }>;

// Service worker -> content script, for "chat-status". Only what the panel needs.
export const chatStatusResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), allowed: z.boolean(), hasFolder: z.boolean(), readImages: z.boolean(), replyMode: replyModeSchema.default("draft"), userDisplayName: z.string().nullable().default(null), paused: z.boolean().default(false) }).strict(),
  z.object({ ok: z.literal(false), error: z.string() }).strict(),
]);
export type ChatStatusResponse = z.infer<typeof chatStatusResponseSchema>;

// Service worker -> content script, for the mention requests.
export const automationResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true) }).strict(),
  z.object({ ok: z.literal(false), error: z.string() }).strict(),
]);
export type AutomationResponse = z.infer<typeof automationResponseSchema>;

// Service worker -> content script: keyboard shortcut.
export const runDraftCommandSchema = z.object({ type: z.literal("run-draft-command") }).strict();

// Service worker -> content script or settings page.
export const backgroundResponseSchema = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), response: hostResponseSchema, durationMilliseconds: z.number() }).strict(),
  z.object({ ok: z.literal(false), error: z.string() }).strict(),
]);
export type BackgroundResponse = z.infer<typeof backgroundResponseSchema>;
