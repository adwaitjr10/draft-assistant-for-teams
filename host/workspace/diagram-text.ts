// Text from draw.io diagrams: every box, what it sits in, and every arrow.

import { inflateSync, strFromU8 } from "fflate";
import { attribute, decodeEntities } from "./office-text";

interface Cell {
  id: string;
  parent: string | null;
  label: string;
  isArrow: boolean;
  source: string | null;
  target: string | null;
}

export function isDiagramFile(path: string): boolean {
  return /\.drawio$/i.test(path);
}

// Labels are HTML inside an XML attribute, so entities are decoded twice.
function plainLabel(tag: string, name: string): string {
  const html = (attribute(tag, name) ?? "").replace(/<[^>]*>/g, " ");
  return decodeEntities(html).replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
}

// draw.io may store a page as deflated, URI-encoded XML in base64.
function pageXml(content: string): string {
  if (content.includes("<mxGraphModel")) {
    return content;
  }
  return decodeURIComponent(strFromU8(inflateSync(Buffer.from(content.trim(), "base64"))));
}

function readCells(xml: string): Cell[] {
  const cells: Cell[] = [];
  // A box with extra data is an <object> or <UserObject> that wraps its mxCell.
  let wrapper: { id: string; label: string } | null = null;
  for (const [tag, name] of xml.matchAll(/<(mxCell|object|UserObject)(?:\s+[\w:.-]+="[^"]*")*\s*\/?>/g)) {
    const id = attribute(tag, "id") ?? "";
    if (name !== "mxCell") {
      wrapper = { id, label: plainLabel(tag, "label") };
      continue;
    }
    cells.push({
      id: wrapper?.id ?? id,
      label: wrapper?.label ?? plainLabel(tag, "value"),
      parent: attribute(tag, "parent"),
      isArrow: attribute(tag, "edge") === "1",
      source: attribute(tag, "source"),
      target: attribute(tag, "target"),
    });
    wrapper = null;
  }
  return cells;
}

function describePage(name: string, cells: readonly Cell[]): string[] {
  const byId = new Map(cells.map((cell) => [cell.id, cell]));
  const labelOf = (id: string | null): string => {
    const label = id === null ? "" : byId.get(id)?.label ?? "";
    return label === "" ? "(unlabelled)" : label;
  };
  const isArrowLabel = (cell: Cell): boolean => cell.parent !== null && byId.get(cell.parent)?.isArrow === true;
  const boxes = cells.filter((cell) => !cell.isArrow && cell.label !== "" && !isArrowLabel(cell)).map((cell) => {
    const container = cell.parent === null ? "" : byId.get(cell.parent)?.label ?? "";
    return `Box: ${cell.label}${container === "" ? "" : ` [inside: ${container}]`}`;
  });
  const arrows = cells.filter((cell) => cell.isArrow).map((arrow) => {
    const labels = [arrow.label, ...cells.filter((cell) => cell.parent === arrow.id).map((cell) => cell.label)].filter((label) => label !== "");
    return `Arrow: ${labelOf(arrow.source)} -> ${labelOf(arrow.target)}${labels.length === 0 ? "" : ` (${labels.join("; ")})`}`;
  });
  return [`=== Diagram page: ${name} ===`, ...boxes, ...arrows];
}

// null when the file has no readable boxes or arrows.
export function diagramTextLines(content: Uint8Array): string[] | null {
  try {
    const pages = [...strFromU8(content).matchAll(/<diagram(\s[^>]*)?>(.*?)<\/diagram>/gs)];
    const lines = pages.flatMap((page) => describePage(attribute(page[1] ?? "", "name") ?? "", readCells(pageXml(page[2] ?? ""))));
    return lines.length === pages.length ? null : lines;
  } catch {
    return null;
  }
}
