// Decides whether a draft may be sent without review, and writes the message
// that would be sent. Every doubt means: leave it as a draft for the user.

import { basename } from "node:path/posix";
import type { AutomaticReply, CheckedSource, DraftResponse } from "../shared/message-types";
import { isHoldingReply } from "./holding-reply";

export const minimumAutomaticConfidence = 0.8;
const maximumShownSources = 3;

function describeSource({ path, startLine, endLine }: CheckedSource): string {
  // Only the file name: folder names say more about the project than the reader needs.
  return endLine === 1 ? basename(path) : `${basename(path)} (lines ${startLine}-${endLine})`;
}

function reasonToHold(response: DraftResponse, userDisplayName: string | null): string | null {
  if (userDisplayName === null) {
    return "your name is not set in the config";
  }
  if (response.intent !== "answer" && response.intent !== "codebase") {
    return { live: "it asks about live status", debug: "it is about a failure", clarify: "the question is not clear or no answer was found" }[response.intent];
  }
  if (response.sources.length === 0) {
    return "the answer has no checked source";
  }
  if (response.sources.some((source) => source.state !== undefined)) {
    return "a source is a plan or not in main yet";
  }
  if (response.confidence < minimumAutomaticConfidence) {
    return `the confidence is only ${response.confidence.toFixed(2)}`;
  }
  if (response.note !== null) {
    return "the agent left a note for you";
  }
  return isHoldingReply(response.draft) ? "the draft only promises an answer" : null;
}

export function decideAutomaticReply(response: DraftResponse, userDisplayName: string | null): AutomaticReply {
  const reason = reasonToHold(response, userDisplayName);
  if (reason !== null) {
    return { text: null, reason };
  }
  const firstName = (userDisplayName ?? "").trim().split(/\s+/)[0] ?? "";
  const shown = [...new Set(response.sources.map(describeSource))].slice(0, maximumShownSources);
  const name = `${firstName} Bot`;
  return { text: `[${name} · automatic reply]\n${response.draft.trim()}\n\nSource: ${shown.join(", ")}\n${name} can make mistakes.`, reason: null };
}
