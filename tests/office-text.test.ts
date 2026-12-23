import { mkdtemp, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { officeTextLines } from "../host/workspace/office-text";
import { PathGuard } from "../host/workspace/path-guard";
import { WorkspaceTools } from "../host/workspace/workspace-tools";

function archive(files: Record<string, string>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)])));
}

const paragraph = (text: string): string => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const word = archive({
  "word/document.xml": `<w:document><w:body>${paragraph("Data &amp; flow")}<w:tbl><w:tr><w:tc>${paragraph("Service")}</w:tc><w:tc>${paragraph("Port")}</w:tc></w:tr></w:tbl>${paragraph("word ".repeat(100))}</w:body></w:document>`,
});
const excel = archive({
  "xl/workbook.xml": "<workbook><sheets><sheet name=\"Summary\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>",
  "xl/_rels/workbook.xml.rels": "<Relationships><Relationship Id=\"rId1\" Target=\"/xl/worksheets/sheet1.xml\"/></Relationships>",
  "xl/sharedStrings.xml": "<sst><si><t>Image</t></si><si><r><t>Crit</t></r><r><t>ical</t></r></si></sst>",
  "xl/worksheets/sheet1.xml": "<worksheet><sheetData><row r=\"1\"><c r=\"A1\" t=\"s\"><v>0</v></c><c r=\"B1\" t=\"s\"><v>1</v></c></row><row r=\"2\"><c r=\"A2\" t=\"inlineStr\"><is><t>delivery</t></is></c><c r=\"B2\"><v>3</v></c><c r=\"C2\"/></row></sheetData></worksheet>",
});

describe("office files", () => {
  it("reads Word paragraphs and table rows, and wraps long paragraphs", () => {
    const lines = officeTextLines(word) ?? [];
    expect(lines[0]).toBe("Data & flow");
    expect(lines[1]).toMatch(/^Service \| Port/);
    expect(lines.length).toBe(4);
    expect(lines.every((line) => line.length <= 300)).toBe(true);
  });

  it("reads Excel sheets with shared and inline strings, one line per row", () => {
    expect(officeTextLines(excel)).toEqual(["=== Sheet: Summary ===", "Image | Critical", "delivery | 3 | "]);
  });

  it("marks a formula whose result was not saved", () => {
    const formula = archive({
      "xl/workbook.xml": "<sheets><sheet name=\"S\" r:id=\"rId1\"/></sheets>",
      "xl/_rels/workbook.xml.rels": "<Relationship Id=\"rId1\" Target=\"worksheets/sheet1.xml\"/>",
      "xl/worksheets/sheet1.xml": "<row><c r=\"A1\"><f>SUM(B1:B9)</f><v></v></c><c r=\"B1\"><f>1+1</f><v>2</v></c></row>",
    });
    expect(officeTextLines(formula)).toEqual(["=== Sheet: S ===", "[formula, result not saved] | 2"]);
  });

  it("returns null for files that are not Office archives", () => {
    expect(officeTextLines(strToU8("not a zip"))).toBeNull();
    expect(officeTextLines(archive({ "other.txt": "x" }))).toBeNull();
  });

  it("can be searched and read through the tools, with secrets redacted", async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), "tda-office-")));
    await writeFile(join(root, "scan.xlsx"), excel);
    await writeFile(join(root, "guide.docx"), archive({ "word/document.xml": `<w:body>${paragraph("password = Hunter2Real")}</w:body>` }));
    await writeFile(join(root, "~$guide.docx"), "lock file");
    const tools = new WorkspaceTools([{ name: "project", guard: await PathGuard.create(root) }], null);
    expect(await tools.grep("critical")).toBe("scan.xlsx:2: Image | Critical");
    expect(await tools.readFile("guide.docx")).not.toContain("Hunter2Real");
    await expect(tools.readFile("~$guide.docx")).rejects.toThrow(/not readable/);
  });
});
