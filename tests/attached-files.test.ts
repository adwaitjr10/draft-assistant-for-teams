import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { attachedFolderName, checkAttachments, writeAttachedFiles } from "../host/workspace/attached-files";
import { officeTextLines } from "../host/workspace/office-text";
import { PathGuard } from "../host/workspace/path-guard";
import { pdfTextLines } from "../host/workspace/pdf-text";
import { WorkspaceTools } from "../host/workspace/workspace-tools";

const file = (name: string, content: string | Uint8Array): { name: string; data: string } => ({ name, data: Buffer.from(content).toString("base64") });

function pdf(pages: readonly string[]): string {
  const kids = pages.map((_text, index) => `${4 + index * 2} 0 R`).join(" ");
  const objects = pages.flatMap((text, index) => {
    const stream = text === "" ? "" : `BT /F1 12 Tf 50 700 Td (${text}) Tj ET`;
    return [
      `${4 + index * 2} 0 obj <</Type/Page/Parent 2 0 R/MediaBox[0 0 600 800]/Resources<</Font<</F1 3 0 R>>>>/Contents ${5 + index * 2} 0 R>> endobj`,
      `${5 + index * 2} 0 obj <</Length ${stream.length}>> stream\n${stream}\nendstream endobj`,
    ];
  });
  return ["%PDF-1.4", "1 0 obj <</Type/Catalog/Pages 2 0 R>> endobj", `2 0 obj <</Type/Pages/Count ${pages.length}/Kids[${kids}]>> endobj`, "3 0 obj <</Type/Font/Subtype/Type1/BaseFont/Helvetica>> endobj", ...objects, "trailer <</Root 1 0 R>>", "%%EOF"].join("\n");
}

describe("attached files", () => {
  it("keeps only a plain, unique file name", () => {
    const names = checkAttachments([file("../../etc/<report>\n1.txt", "a"), file("log.txt", "b"), file("LOG.txt", "c")]).map(({ name }) => name);
    expect(names).toEqual(["_report__1.txt", "log.txt", "2-LOG.txt"]);
  });

  it.each([
    [".env", "A=1", /blocked/],
    ["prod.pem", "x", /blocked/],
    ["photo.png", "not an image", /could not be read/],
    ["report.pdf", "plain text", /could not be read/],
    ["tool.bin", "a\0b", /could not be read/],
    ["old.xls", "x", /cannot be read/],
    ["empty.txt", "", /empty/],
    ["big.log", "x".repeat(1024 * 1024 + 1), /too large/],
  ])("refuses %s", (name, content, reason) => {
    expect(() => checkAttachments([file(name, content)])).toThrow(reason);
  });

  it("does not share a name with a mapped folder", () => {
    expect(attachedFolderName(["code"])).toBe("attached-files");
    expect(attachedFolderName(["attached-files"])).not.toBe("attached-files");
  });

  it("are read next to the project, with secrets redacted, and PDFs searched only when attached", async () => {
    const directory = await mkdtemp(join(tmpdir(), "tda-test-"));
    const project = join(directory, "project");
    const attached = join(directory, "attached-files");
    await mkdir(project);
    await writeFile(join(project, "guide.pdf"), pdf(["invoice guide"]));
    await writeAttachedFiles(checkAttachments([file("bill.pdf", pdf(["invoice 42 overdue"])), file("app.log", "db_password=Hunter2Real\nboom")]), attached);
    const tools = new WorkspaceTools([{ name: "code", guard: await PathGuard.create(project) }, { name: "attached-files", guard: await PathGuard.create(attached), isAttached: true }], null);
    expect(await tools.grep("invoice")).toBe("attached-files/bill.pdf:2: invoice 42 overdue");
    expect(await tools.readFile("code/guide.pdf")).toContain("invoice guide");
    expect(await tools.readFile("attached-files/app.log")).not.toContain("Hunter2Real");
  });
});

describe("document text", () => {
  it("reads PDF text by page and says which page has none", async () => {
    expect(await pdfTextLines(strToU8(pdf(["Hello", ""])))).toEqual(["=== Page 1 ===", "Hello", "=== Page 2 ===", "[no text on this page: a scan or picture]"]);
    expect(await pdfTextLines(strToU8(pdf([""])))).toBeNull();
    expect(await pdfTextLines(strToU8("%PDF-1.4 broken"))).toBeNull();
  });

  it("reads PowerPoint slides in order", () => {
    const slide = (text: string): Uint8Array => strToU8(`<p:sld><a:p><a:pPr/><a:r><a:t>${text}</a:t></a:r><a:r><a:t> &amp; more</a:t></a:r></a:p><a:p/></p:sld>`);
    expect(officeTextLines(zipSync({ "ppt/slides/slide10.xml": slide("Ten"), "ppt/slides/slide2.xml": slide("Two") })))
      .toEqual(["=== Slide 2 ===", "Two & more", "=== Slide 10 ===", "Ten & more"]);
  });
});
