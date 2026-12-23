// Images of the message the user quotes in Teams. The host keeps them in the
// run's temporary folder, which is deleted after every draft; never in a mapped folder.

import { appendFile, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { QuotedImage } from "../../shared/message-types";
import { imageType } from "./image-type";
import { PathGuardError } from "./path-guard";
import type { ImageContent, ReadRecord } from "./workspace-tools";

const recordPrefix = "quoted-image-";

export interface CheckedImage {
  // Position of the quoted message it belongs to.
  quote: number;
  content: Buffer;
}

// Drops anything that is not really a PNG, JPEG or WebP image.
export function checkQuotedImages(images: readonly QuotedImage[], quoteCount: number): CheckedImage[] {
  return images
    .map(({ quote, data }) => ({ quote, content: Buffer.from(data, "base64") }))
    .filter(({ quote, content }) => quote < quoteCount && imageType(content) !== null);
}

export async function writeQuotedImages(images: readonly CheckedImage[], directory: string): Promise<string[]> {
  return Promise.all(images.map(async ({ content }, index) => {
    const path = join(directory, `${recordPrefix}${index + 1}`);
    await writeFile(path, content, { mode: 0o600, flag: "wx" });
    return path;
  }));
}

// The agent passes only a number; the paths were fixed by the host.
export async function viewQuotedImage(paths: readonly string[], number: number, auditLogPath: string | null): Promise<ImageContent> {
  const path = paths[number - 1];
  if (path === undefined) {
    throw new PathGuardError(`There are only ${paths.length} quoted image(s).`);
  }
  const content = await readFile(path);
  const mimeType = imageType(content);
  if (mimeType === null) {
    throw new PathGuardError("Not a PNG, JPEG or WebP image.");
  }
  if (auditLogPath !== null) {
    const record: ReadRecord = { path: `${recordPrefix}${number}`, startLine: 1, endLine: 1, isQuotedImage: true };
    await appendFile(auditLogPath, `${JSON.stringify(record)}\n`, { mode: 0o600 });
  }
  return { data: content.toString("base64"), mimeType };
}
