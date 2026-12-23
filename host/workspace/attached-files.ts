// Files the user attached in the panel. The host keeps them in the run's
// temporary folder, where the normal read-only tools (path guard, redaction)
// can read them, and deletes them after the draft.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { attachmentKind, attachmentProblem, maximumAttachedBytes, type AttachmentKind } from "../../shared/attachments";
import type { Attachment } from "../../shared/message-types";
import { imageType } from "./image-type";
import { isBlockedRelativePath } from "./path-guard";

export class AttachmentError extends Error {}

export interface AttachedFile {
  name: string;
  content: Buffer;
}

const maximumNameLength = 100;

// Only the last part of the name, without characters that mean something to a path or a prompt.
function safeName(name: string): string {
  const last = name.split(/[\\/]/).at(-1) ?? "";
  const cleaned = last.normalize("NFC").replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, "_").replace(/^[. ]+/, "").trim();
  return cleaned.length > maximumNameLength ? cleaned.slice(-maximumNameLength).trim() : cleaned;
}

function uniqueName(name: string, taken: ReadonlySet<string>): string {
  let candidate = name;
  for (let number = 2; taken.has(candidate.toLowerCase()); number += 1) {
    candidate = `${number}-${name}`;
  }
  return candidate;
}

// The content must be what the name says.
function hasExpectedContent(kind: AttachmentKind, content: Buffer): boolean {
  switch (kind) {
    case "image":
      return imageType(content) !== null;
    case "document":
      return content.subarray(0, 2).toString("latin1") === "PK";
    case "pdf":
      return content.subarray(0, 1024).includes("%PDF-");
    case "text":
      return !content.subarray(0, 8_000).includes(0);
  }
}

export function checkAttachments(attachments: readonly Attachment[], blockedNames: readonly string[] = []): AttachedFile[] {
  const files: AttachedFile[] = [];
  let totalBytes = 0;
  for (const attachment of attachments) {
    // The original name is checked too: cleaning must not turn ".env" into "env".
    const original = attachment.name.split(/[\\/]/).at(-1) ?? "";
    const name = uniqueName(safeName(attachment.name) || "file", new Set(files.map((file) => file.name.toLowerCase())));
    const content = Buffer.from(attachment.data, "base64");
    totalBytes += content.length;
    if (isBlockedRelativePath(original, blockedNames) || isBlockedRelativePath(name, blockedNames)) {
      throw new AttachmentError(`${name} is blocked because it may contain secrets or customer data.`);
    }
    const problem = attachmentProblem(name, content.length);
    if (problem !== null) {
      throw new AttachmentError(problem);
    }
    if (!hasExpectedContent(attachmentKind(name), content)) {
      throw new AttachmentError(`${name} could not be read: damaged, protected with a password, or another type of file.`);
    }
    files.push({ name, content });
  }
  if (totalBytes > maximumAttachedBytes) {
    throw new AttachmentError("The attached files are too large together (at most 10 MB).");
  }
  return files;
}

// A folder name that no mapped folder of the chat uses.
export function attachedFolderName(folderNames: readonly string[]): string {
  return folderNames.includes("attached-files") ? "attached-files-from-user" : "attached-files";
}

export async function writeAttachedFiles(files: readonly AttachedFile[], directory: string): Promise<void> {
  await mkdir(directory, { mode: 0o700 });
  await Promise.all(files.map(({ name, content }) => writeFile(join(directory, name), content, { mode: 0o600, flag: "wx" })));
}
