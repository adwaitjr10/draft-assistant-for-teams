// Keeps automatic replies in check, for all tabs together: each mention is
// handled once, a chat gets only a few replies an hour, and one switch stops
// everything. Stores times, chat IDs and results, never names or text.

import { z } from "zod";
import type { AutomationResponse, MentionEvent } from "../../shared/message-types";

export const maximumRepliesPerHour = 5;
const hourMilliseconds = 3_600_000;
const maximumRecords = 300;
const recordsKey = "mentionRecords";
const pausedKey = "automationPaused";

const mentionRecordSchema = z.object({
  at: z.number(),
  chatId: z.string(),
  messageId: z.string(),
  status: z.enum(["drafting", "draft-ready", "countdown", "sending", "sent", "cancelled", "failed"]),
});
export type MentionRecord = z.infer<typeof mentionRecordSchema>;

export interface MentionKey {
  chatId: string;
  messageId: string;
}

export async function readMentionRecords(): Promise<MentionRecord[]> {
  const stored: Record<string, unknown> = await chrome.storage.local.get(recordsKey);
  const parsed = z.array(mentionRecordSchema).safeParse(stored[recordsKey]);
  return parsed.success ? parsed.data : [];
}

export async function isPaused(): Promise<boolean> {
  const stored: Record<string, unknown> = await chrome.storage.local.get(pausedKey);
  return stored[pausedKey] === true;
}

export async function setPaused(paused: boolean): Promise<void> {
  await chrome.storage.local.set({ [pausedKey]: paused });
}

// One change at a time, so two tabs cannot claim the same mention.
let lastChange: Promise<unknown> = Promise.resolve();

function changeRecords(change: (records: MentionRecord[]) => string | null): Promise<AutomationResponse> {
  const next = lastChange.then(async (): Promise<AutomationResponse> => {
    if (await isPaused()) {
      return { ok: false, error: "Automatic replies are stopped." };
    }
    const records = await readMentionRecords();
    const refusal = change(records);
    if (refusal !== null) {
      return { ok: false, error: refusal };
    }
    await chrome.storage.local.set({ [recordsKey]: records.slice(-maximumRecords) });
    return { ok: true };
  });
  lastChange = next.catch(() => undefined);
  return next;
}

function findRecord(records: readonly MentionRecord[], { chatId, messageId }: MentionKey): MentionRecord | undefined {
  return records.find((record) => record.chatId === chatId && record.messageId === messageId);
}

export function claimMention({ chatId, messageId }: MentionKey): Promise<AutomationResponse> {
  return changeRecords((records) => {
    if (findRecord(records, { chatId, messageId }) !== undefined) {
      return "This mention was already handled.";
    }
    records.push({ at: Date.now(), chatId, messageId, status: "drafting" });
    return null;
  });
}

// "sending" counts too: if it is not known whether a reply went out, it is not sent again.
export function claimSend(key: MentionKey): Promise<AutomationResponse> {
  return changeRecords((records) => {
    const record = findRecord(records, key);
    if (record === undefined || record.status !== "countdown") {
      return "This mention was already handled.";
    }
    const recent = records.filter(({ chatId, status, at }) => chatId === key.chatId && (status === "sending" || status === "sent" || status === "failed") && at > Date.now() - hourMilliseconds);
    if (recent.length >= maximumRepliesPerHour) {
      return `This chat already got ${maximumRepliesPerHour} automatic replies in the last hour.`;
    }
    record.status = "sending";
    record.at = Date.now();
    return null;
  });
}

// Also works while stopped, so the result of a reply on its way is not lost.
export function recordEvent(key: MentionKey, event: MentionEvent): Promise<void> {
  const next = lastChange.then(async () => {
    const records = await readMentionRecords();
    const record = findRecord(records, key);
    if (record !== undefined) {
      record.status = event;
      await chrome.storage.local.set({ [recordsKey]: records });
    }
  });
  lastChange = next.catch(() => undefined);
  return next;
}
