// Structured logging to stderr and a log file. Never log message text or drafts:
// callers pass only timing, status, identifiers and counts.

import { appendFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type LogLevel = "info" | "warn" | "error";

export type LogFields = Record<string, string | number | boolean | null>;

const logDirectory = join(homedir(), "Library", "Logs", "teams-draft-assistant");
const logFile = join(logDirectory, "host.log");

let fileLoggingAvailable = true;

function appendToFile(line: string): void {
  if (!fileLoggingAvailable) {
    return;
  }
  try {
    mkdirSync(logDirectory, { recursive: true, mode: 0o700 });
    appendFileSync(logFile, line, { mode: 0o600 });
  } catch {
    fileLoggingAvailable = false;
  }
}

export function log(level: LogLevel, event: string, fields: LogFields = {}): void {
  const line = `${JSON.stringify({ time: new Date().toISOString(), level, event, ...fields })}\n`;
  process.stderr.write(line);
  appendToFile(line);
}
