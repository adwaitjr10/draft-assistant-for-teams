// Limits for all tabs together, in the service worker.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { claimMention, claimSend, maximumRepliesPerHour, readMentionRecords, recordEvent, setPaused } from "../../extension/background/automation";

const key = (number: number, chatId = "chat"): { chatId: string; messageId: string } => ({ chatId, messageId: String(1_798_000_000_000 + number) });

beforeEach(() => {
  let stored: Record<string, unknown> = {};
  vi.stubGlobal("chrome", {
    storage: { local: { get: async (name: string) => structuredClone({ [name]: stored[name] }), set: async (values: object) => { stored = { ...stored, ...structuredClone(values) }; } } },
  });
});

async function readyToSend(number: number, chatId?: string): Promise<void> {
  await claimMention(key(number, chatId));
  await recordEvent(key(number, chatId), "countdown");
}

describe("automation limits", () => {
  it("gives a mention to one tab only, even when two ask at once", async () => {
    const results = await Promise.all([claimMention(key(1)), claimMention(key(1))]);
    expect(results.map(({ ok }) => ok)).toEqual([true, false]);
  });

  it("allows sending once, and only after a countdown", async () => {
    await claimMention(key(1));
    expect((await claimSend(key(1))).ok).toBe(false);
    await recordEvent(key(1), "countdown");
    const results = await Promise.all([claimSend(key(1)), claimSend(key(1))]);
    expect(results.map(({ ok }) => ok)).toEqual([true, false]);
  });

  it("stops after the hourly limit, for that chat only", async () => {
    for (let number = 1; number <= maximumRepliesPerHour; number += 1) {
      await readyToSend(number);
      expect((await claimSend(key(number))).ok).toBe(true);
      await recordEvent(key(number), number === 1 ? "failed" : "sent");
    }
    await readyToSend(99);
    expect((await claimSend(key(99))).ok).toBe(false);
    await readyToSend(99, "other");
    expect((await claimSend(key(99, "other"))).ok).toBe(true);
  });

  it("refuses everything while stopped, but still records results", async () => {
    await readyToSend(1);
    await setPaused(true);
    expect((await claimSend(key(1))).ok).toBe(false);
    expect((await claimMention(key(2))).ok).toBe(false);
    await recordEvent(key(1), "cancelled");
    expect((await readMentionRecords()).map(({ status }) => status)).toEqual(["cancelled"]);
  });
});
