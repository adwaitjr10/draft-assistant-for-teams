import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { viewQuotedImage, writeQuotedImages } from "../host/workspace/quoted-images";

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);

describe("quoted images", () => {
  it("are private files, shown by number only, and recorded as seen", async () => {
    const directory = await mkdtemp(join(tmpdir(), "tda-test-"));
    const auditLog = join(directory, "reads.jsonl");
    const paths = await writeQuotedImages([{ quote: 0, content: jpeg }], directory);
    expect((await stat(paths[0]!)).mode & 0o777).toBe(0o600);
    expect(await viewQuotedImage(paths, 1, auditLog)).toEqual({ mimeType: "image/jpeg", data: jpeg.toString("base64") });
    await expect(viewQuotedImage(paths, 2, auditLog)).rejects.toThrow(/only 1/);
    await expect(viewQuotedImage(paths, 0, auditLog)).rejects.toThrow(/only 1/);
    expect((await readFile(auditLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as unknown)).toEqual([{ path: "quoted-image-1", startLine: 1, endLine: 1, isQuotedImage: true }]);
  });
});
