// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { AttachmentList } from "../../extension/content/attachment-list";

const textFile = (name: string, content = "hello"): File => new File([content], name);

describe("attachment list", () => {
  it("keeps up to three files, says what was left out, and removes one", async () => {
    const report = vi.fn();
    const list = new AttachmentList(report);
    await list.add([textFile("a.txt"), textFile("old.doc"), textFile("b.txt"), textFile("c.txt"), textFile("d.txt")]);
    expect(list.files.map(({ name }) => name)).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(list.files[0]?.data).toBe(btoa("hello"));
    expect(report).toHaveBeenLastCalledWith(expect.stringMatching(/old\.doc.*\n.*d\.txt/));
    list.element.querySelector<HTMLButtonElement>(".chips button")?.click();
    expect(list.files.map(({ name }) => name)).toEqual(["b.txt", "c.txt"]);
  });

  it("drops a file that was still being read when another chat was opened", async () => {
    const list = new AttachmentList(vi.fn());
    const adding = list.add([textFile("a.txt")]);
    list.clear();
    await adding;
    expect(list.files).toEqual([]);
  });

  it("takes files dropped on the panel and keeps them from the page", async () => {
    const list = new AttachmentList(vi.fn());
    const panel = document.createElement("div");
    document.body.append(panel);
    const page = vi.fn();
    document.body.addEventListener("drop", page);
    list.acceptDropsOn(panel);
    const drop = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(drop, "dataTransfer", { value: { types: ["Files"], files: [textFile("a.txt")] } });
    panel.dispatchEvent(drop);
    await vi.waitFor(() => expect(list.files).toHaveLength(1));
    expect(drop.defaultPrevented).toBe(true);
    expect(page).not.toHaveBeenCalled();
  });
});
