// Plain text from PDF files, read in memory only. Scans have no text and give null.

import { getDocumentProxy } from "unpdf";
import { wrapLine } from "./office-text";

const maximumPages = 300;

export function isPdfFile(path: string): boolean {
  return /\.pdf$/i.test(path);
}

type PdfDocument = Awaited<ReturnType<typeof getDocumentProxy>>;

async function readPage(document: PdfDocument, number: number): Promise<string[]> {
  const page = await document.getPage(number);
  const { items } = await page.getTextContent();
  const text = items.map((item) => ("str" in item ? `${item.str}${item.hasEOL ? "\n" : ""}` : "")).join("");
  return text.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter((line) => line !== "").flatMap(wrapLine);
}

// null when the file is damaged, needs a password or has no text.
export async function pdfTextLines(content: Uint8Array): Promise<string[] | null> {
  let document: PdfDocument | null = null;
  try {
    document = await getDocumentProxy(new Uint8Array(content), { verbosity: 0 });
    const lines: string[] = [];
    let hasText = false;
    for (let number = 1; number <= Math.min(document.numPages, maximumPages); number += 1) {
      const pageLines = await readPage(document, number);
      hasText ||= pageLines.length > 0;
      lines.push(`=== Page ${number} ===`, ...(pageLines.length > 0 ? pageLines : ["[no text on this page: a scan or picture]"]));
    }
    if (document.numPages > maximumPages) {
      lines.push(`[only the first ${maximumPages} of ${document.numPages} pages are shown]`);
    }
    return hasText ? lines : null;
  } catch {
    return null;
  } finally {
    await document?.cleanup();
  }
}
