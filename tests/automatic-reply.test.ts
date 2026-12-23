import { describe, expect, it } from "vitest";
import { decideAutomaticReply } from "../host/automatic-reply";
import type { DraftResponse } from "../shared/message-types";

const response: DraftResponse = {
  type: "draft", requestId: "3f2504e0-4f89-41d3-9a0c-0305e82c3301", agent: "claude", intent: "codebase", language: "english",
  draft: "Open Patch Runs and filter by Failed.", confidence: 0.9, usedFolder: true, filesRead: 1,
  sources: [{ path: "docs/client/guide.docx", startLine: 4, endLine: 9 }], note: null, durationMilliseconds: 1,
  usage: { inputTokens: null, outputTokens: null, costUsd: null, credits: null },
};

describe("automatic reply", () => {
  it("names the bot and the source file, without its folders, and warns about mistakes", () => {
    const { text } = decideAutomaticReply(response, "Asha Rao");
    expect(text).toBe("[Asha Bot · automatic reply]\nOpen Patch Runs and filter by Failed.\n\nSource: guide.docx (lines 4-9)\nAsha Bot can make mistakes.");
  });

  it.each<[string, Partial<DraftResponse>]>([
    ["live status", { intent: "live" }],
    ["a failure", { intent: "debug" }],
    ["an unclear question", { intent: "clarify" }],
    ["no source", { sources: [] }],
    ["a plan as source", { sources: [{ path: "plan.md", startLine: 1, endLine: 2, state: "plan" }] }],
    ["unmerged code", { sources: [{ path: "a.ts", startLine: 1, endLine: 2, state: "unmerged" }] }],
    ["low confidence", { confidence: 0.79 }],
    ["a note for the user", { note: "Check the date." }],
    ["a promise instead of an answer", { draft: "I'll check and let you know." }],
  ])("holds back a draft with %s", (_name, change) => {
    const decision = decideAutomaticReply({ ...response, ...change }, "Asha Rao");
    expect(decision.text).toBeNull();
    expect(decision.reason).not.toBeNull();
  });

  it("holds back when the user's name is not known", () => {
    expect(decideAutomaticReply(response, null).text).toBeNull();
  });
});
