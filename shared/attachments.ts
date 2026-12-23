// Files the user attaches in the panel. The same limits apply in the panel and in the host.

export const maximumAttachments = 3;
export const maximumAttachedBytes = 10 * 1024 * 1024;

const megabyte = 1024 * 1024;

export type AttachmentKind = "image" | "document" | "pdf" | "text";

const kindsByExtension: ReadonlyMap<string, AttachmentKind> = new Map([
  ["png", "image"], ["jpg", "image"], ["jpeg", "image"], ["webp", "image"],
  ["docx", "document"], ["xlsx", "document"], ["pptx", "document"],
  ["pdf", "pdf"],
]);

const maximumBytes: Readonly<Record<AttachmentKind, number>> = { image: 3 * megabyte, document: 10 * megabyte, pdf: 10 * megabyte, text: megabyte };

const unsupportedExtensions = new Set(["doc", "xls", "ppt", "xlsm", "xlsb", "zip", "gif", "heic", "msg", "eml", "mp4", "mov"]);

function extensionOf(name: string): string {
  return /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
}

// Anything else is tried as text; the host looks at the content.
export function attachmentKind(name: string): AttachmentKind {
  return kindsByExtension.get(extensionOf(name)) ?? "text";
}

// Why this file cannot be used; null if it can.
export function attachmentProblem(name: string, byteLength: number): string | null {
  if (unsupportedExtensions.has(extensionOf(name))) {
    return `${name}: this type cannot be read. Use Word (.docx), Excel (.xlsx), PowerPoint (.pptx), PDF, PNG, JPEG or a text file.`;
  }
  if (byteLength === 0) {
    return `${name} is empty.`;
  }
  const maximum = maximumBytes[attachmentKind(name)];
  return byteLength > maximum ? `${name} is too large (at most ${maximum / megabyte} MB for this type).` : null;
}
