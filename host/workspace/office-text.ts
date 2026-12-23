// Plain text from Word (.docx), Excel (.xlsx) and PowerPoint (.pptx) files, read in
// memory only. All are ZIP archives of XML. Macros, links and embedded files are ignored.

import { strFromU8, unzipSync } from "fflate";

const maximumEntryBytes = 50 * 1024 * 1024;
const maximumCellLength = 100;
// Long paragraphs are wrapped so each line stays readable and can be cited.
const wrapLength = 300;

export function isOfficeFile(path: string): boolean {
  return /\.(docx|xlsx|pptx)$/i.test(path);
}

function unzipXml(content: Uint8Array): Map<string, string> {
  const files = unzipSync(content, {
    filter: (file) => /^(word\/document|ppt\/slides\/slide\d+|xl\/workbook|xl\/_rels\/workbook\.xml|xl\/sharedStrings|xl\/worksheets\/[^/]+)\.(xml|rels)$/.test(file.name) && file.originalSize <= maximumEntryBytes,
  });
  return new Map(Object.entries(files).map(([name, bytes]) => [name, strFromU8(bytes)]));
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (match, code: string) => fromCodePoint(Number.parseInt(code, 16), match))
    .replace(/&#(\d{1,7});/g, (match, code: string) => fromCodePoint(Number(code), match))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function fromCodePoint(code: number, fallback: string): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
}

export function wrapLine(line: string): string[] {
  const wrapped: string[] = [];
  let rest = line;
  while (rest.length > wrapLength) {
    const space = rest.lastIndexOf(" ", wrapLength);
    const end = space > 0 ? space : wrapLength;
    wrapped.push(rest.slice(0, end));
    rest = rest.slice(end).trimStart();
  }
  return [...wrapped, rest];
}

// Paragraphs become lines; a table row becomes one line with cells split by " | ".
function readWord(xml: string): string[] {
  const lines: string[] = [];
  let current = "";
  let cellDepth = 0;
  const finishLine = (): void => {
    lines.push(...wrapLine(current.replace(/[ \t]+/g, " ").trim()));
    current = "";
  };
  for (const match of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(tab|br|tc)(?:\s[^>]*)?\/?>|<\/w:(p|tc|tr)>/g)) {
    const [, text, opened, closed] = match;
    if (text !== undefined) {
      current += decodeEntities(text);
    } else if (opened === "tc") {
      cellDepth += 1;
    } else if (opened !== undefined) {
      current += " ";
    } else if (closed === "tc") {
      cellDepth -= 1;
      current += "| ";
    } else if (closed === "tr" || (closed === "p" && cellDepth === 0)) {
      if (cellDepth === 0) {
        finishLine();
      }
    } else {
      current += " ";
    }
  }
  if (current.trim() !== "") {
    finishLine();
  }
  return lines.filter((line) => line !== "");
}

function richText(xml: string): string {
  return [...xml.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((match) => decodeEntities(match[1] ?? "")).join("");
}

export function attribute(tag: string, name: string): string | null {
  const value = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
  return value === undefined ? null : decodeEntities(value);
}

function sheetPath(target: string): string {
  return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
}

function cellText(tag: string, body: string, sharedStrings: readonly string[]): string {
  const type = attribute(tag, "t");
  // A formula saved without its result must not look like an empty cell.
  if (/<f[\s>]/.test(body) && !/<v(?:\s[^>]*)?>[^<]/.test(body)) {
    return "[formula, result not saved]";
  }
  const value = /<v(?:\s[^>]*)?>([^<]*)<\/v>/.exec(body)?.[1] ?? "";
  const text = type === "inlineStr" ? richText(body) : type === "s" ? sharedStrings[Number(value)] ?? "" : decodeEntities(value);
  const singleLine = text.replace(/\s+/g, " ").trim();
  return singleLine.length > maximumCellLength ? `${singleLine.slice(0, maximumCellLength)}…` : singleLine;
}

// One line per row, cells split by " | ", below a line that names the sheet.
function readSheet(name: string, xml: string, sharedStrings: readonly string[]): string[] {
  const lines = [`=== Sheet: ${name} ===`];
  for (const row of xml.matchAll(/<row(?:\s[^>]*)?>(.*?)<\/row>/gs)) {
    const cells = [...(row[1] ?? "").matchAll(/<c(\s[^>]*?)?(?:\/>|>(.*?)<\/c>)/gs)].map((cell) => cellText(cell[1] ?? "", cell[2] ?? "", sharedStrings));
    if (cells.some((cell) => cell !== "")) {
      lines.push(cells.join(" | "));
    }
  }
  return lines;
}

function readExcel(files: ReadonlyMap<string, string>): string[] {
  const sharedStrings = [...(files.get("xl/sharedStrings.xml") ?? "").matchAll(/<si(?:\s[^>]*)?>(.*?)<\/si>/gs)].map((match) => richText(match[1] ?? ""));
  const targets = new Map<string | null, string>();
  for (const [tag] of (files.get("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\s[^>]*>/g)) {
    targets.set(attribute(tag, "Id"), sheetPath(attribute(tag, "Target") ?? ""));
  }
  return [...(files.get("xl/workbook.xml") ?? "").matchAll(/<sheet\s[^>]*>/g)].flatMap(([tag]) => {
    const xml = files.get(targets.get(attribute(tag, "r:id")) ?? "");
    return xml === undefined ? [] : readSheet(attribute(tag, "name") ?? "", xml, sharedStrings);
  });
}

// Paragraphs of each slide, below a line with the slide's number.
function readPowerPoint(files: ReadonlyMap<string, string>): string[] {
  const slides = [...files].flatMap(([name, xml]) => {
    const number = /^ppt\/slides\/slide(\d+)\.xml$/.exec(name)?.[1];
    return number === undefined ? [] : [{ number: Number(number), xml }];
  });
  return slides.sort((left, right) => left.number - right.number).flatMap(({ number, xml }) => {
    const paragraphs = [...xml.matchAll(/<a:p(?:\s[^>]*)?>(.*?)<\/a:p>/gs)].map(([, body]) =>
      [...(body ?? "").matchAll(/<a:t(?:\s[^>]*)?>([^<]*)<\/a:t>|<a:br\b/g)].map((match) => (match[1] === undefined ? " " : decodeEntities(match[1]))).join(""));
    return [`=== Slide ${number} ===`, ...paragraphs.map((text) => text.replace(/\s+/g, " ").trim()).filter((text) => text !== "").flatMap(wrapLine)];
  });
}

// null when the file is damaged, encrypted or not really an Office file.
export function officeTextLines(content: Uint8Array): string[] | null {
  try {
    const files = unzipXml(content);
    const word = files.get("word/document.xml");
    const lines = word !== undefined ? readWord(word) : files.has("xl/workbook.xml") ? readExcel(files) : readPowerPoint(files);
    return lines.length === 0 ? null : lines;
  } catch {
    return null;
  }
}
