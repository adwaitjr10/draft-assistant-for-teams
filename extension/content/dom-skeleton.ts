// Builds an anonymised outline of the Teams DOM: tags and stable attributes only.
// Text, names and aria-label values are replaced by their length.

import { maskIdentifiers } from "./redact";

const attributesWithValue = new Set(["data-tid", "data-testid", "role", "id", "contenteditable", "type", "tabindex"]);
const ariaAttributesWithValue = new Set([
  "aria-hidden",
  "aria-live",
  "aria-multiline",
  "aria-roledescription",
  "aria-level",
  "aria-posinset",
  "aria-setsize",
  "aria-busy",
  "aria-readonly",
  "aria-orientation",
]);
const skippedTags = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "LINK", "META"]);
const collapsedTags = new Set(["SVG", "IFRAME", "IMG", "VIDEO", "CANVAS"]);
const maximumDepth = 80;
const maximumLines = 8000;
const fullySimilarSiblings = 3;

interface SkeletonOptions {
  markedElement: HTMLElement | null;
}

function describeAttribute(attribute: Attr): string | null {
  const { name, value } = attribute;
  if (attributesWithValue.has(name) || ariaAttributesWithValue.has(name)) {
    return `${name}="${maskIdentifiers(value)}"`;
  }
  if (name.startsWith("aria-") || name.startsWith("data-") || name === "title" || name === "alt") {
    return `${name}=[${value.length} chars]`;
  }
  return null;
}

function describeElement(element: Element): string {
  const attributes = Array.from(element.attributes)
    .map(describeAttribute)
    .filter((description): description is string => description !== null);
  const tag = element.tagName.toLowerCase();
  return attributes.length > 0 ? `<${tag} ${attributes.join(" ")}>` : `<${tag}>`;
}

function directTextLength(element: Element): number {
  let length = 0;
  for (const node of Array.from(element.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      length += (node.textContent ?? "").trim().length;
    }
  }
  return length;
}

function siblingSignature(element: Element): string {
  return [element.tagName, element.getAttribute("data-tid") ?? "", element.getAttribute("role") ?? ""].join("|");
}

class SkeletonWriter {
  private readonly lines: string[] = [];

  constructor(private readonly options: SkeletonOptions) {}

  get isFull(): boolean {
    return this.lines.length >= maximumLines;
  }

  push(line: string): void {
    if (!this.isFull) {
      this.lines.push(line);
    }
  }

  writeElement(element: Element, depth: number): void {
    if (this.isFull || depth > maximumDepth || skippedTags.has(element.tagName)) {
      return;
    }
    const indent = "  ".repeat(depth);
    const textLength = directTextLength(element);
    const textNote = textLength > 0 ? ` #text(${textLength})` : "";
    const marker = element === this.options.markedElement ? "   <== COMPOSE BOX (focused editor)" : "";
    this.push(`${indent}${describeElement(element)}${textNote}${marker}`);
    if (collapsedTags.has(element.tagName.toUpperCase())) {
      return;
    }
    if (element.shadowRoot !== null) {
      this.push(`${indent}  #shadow-root`);
      this.writeChildren(Array.from(element.shadowRoot.children), depth + 2);
    }
    this.writeChildren(Array.from(element.children), depth + 1);
  }

  private writeChildren(children: Element[], depth: number): void {
    let previousSignature = "";
    let similarCount = 0;
    let hiddenCount = 0;
    for (const child of children) {
      const signature = siblingSignature(child);
      similarCount = signature === previousSignature ? similarCount + 1 : 1;
      previousSignature = signature;
      const containsMarked = this.options.markedElement !== null && child.contains(this.options.markedElement);
      if (similarCount > fullySimilarSiblings && !containsMarked) {
        hiddenCount += 1;
        continue;
      }
      this.flushHidden(hiddenCount, depth);
      hiddenCount = 0;
      this.writeElement(child, depth);
    }
    this.flushHidden(hiddenCount, depth);
  }

  private flushHidden(hiddenCount: number, depth: number): void {
    if (hiddenCount > 0) {
      this.push(`${"  ".repeat(depth)}… ${hiddenCount} more similar siblings`);
    }
  }

  toText(): string {
    const truncation = this.isFull ? "\n… output truncated" : "";
    return `${this.lines.join("\n")}${truncation}`;
  }
}

function describePage(): string {
  const conversationInUrl = /\d+:[\w.-]+@[\w.-]+/.test(decodeURIComponent(location.href));
  return [
    "# Teams DOM skeleton (anonymised)",
    `# host: ${location.host}`,
    `# path: ${maskIdentifiers(decodeURIComponent(location.pathname + location.hash))}`,
    `# conversation id in url: ${conversationInUrl ? "yes" : "no"}`,
    `# elements: ${document.getElementsByTagName("*").length}`,
    `# iframes: ${document.getElementsByTagName("iframe").length}`,
    `# created: ${new Date().toISOString()}`,
    "",
  ].join("\n");
}

export function buildDomSkeleton(markedElement: HTMLElement | null): string {
  const writer = new SkeletonWriter({ markedElement });
  writer.writeElement(document.body, 0);
  return `${describePage()}${writer.toText()}\n`;
}

export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  // Allowed click: our own detached anchor for a file download. See check-no-send.mjs.
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
