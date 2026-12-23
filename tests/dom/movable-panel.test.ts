// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { defaultPlacement, keepVisible, makeMovable, placementAt } from "../../extension/content/movable-panel";

const panelSize = { width: 340, height: 200 };
const viewport = { width: 1200, height: 800 };

describe("placement", () => {
  it("sticks to the nearer side", () => {
    expect(placementAt(100, 50, panelSize, viewport)).toEqual({ side: "left", offset: 100, top: 50 });
    expect(placementAt(800, 50, panelSize, viewport)).toEqual({ side: "right", offset: 60, top: 50 });
  });

  it("never leaves the window, even a window smaller than the panel", () => {
    expect(placementAt(-500, -500, panelSize, viewport)).toEqual({ side: "left", offset: 8, top: 8 });
    expect(placementAt(5000, 5000, panelSize, viewport)).toEqual({ side: "right", offset: 8, top: 592 });
    expect(keepVisible(defaultPlacement, panelSize, { width: 100, height: 100 })).toEqual({ side: "right", offset: 8, top: 8 });
  });
});

describe("dragging", () => {
  let panel: HTMLDivElement;
  let handle: HTMLDivElement;
  let clicks: number;
  const save = vi.fn(() => Promise.resolve());

  function pointer(type: string, clientX: number, clientY: number): void {
    handle.dispatchEvent(new PointerEvent(type, { pointerId: 1, button: 0, clientX, clientY, bubbles: true }));
  }

  function mount(stored: unknown): void {
    vi.stubGlobal("chrome", { storage: { local: { get: () => Promise.resolve({ panelPlacement: stored }), set: save } } });
    panel = document.createElement("div");
    handle = document.createElement("div");
    handle.setPointerCapture = () => undefined;
    clicks = 0;
    handle.addEventListener("click", () => { clicks += 1; });
    panel.append(handle);
    document.body.replaceChildren(panel);
    makeMovable(panel, handle);
  }

  beforeEach(() => {
    save.mockClear();
    mount(undefined);
  });

  it("moves with the pointer, saves the place, and does not count as a click", () => {
    pointer("pointerdown", 10, 10);
    pointer("pointermove", 110, 210);
    pointer("pointerup", 110, 210);
    handle.click();
    expect(panel.style.top).toBe("200px");
    expect(panel.style.left).toBe("100px");
    expect(save).toHaveBeenCalledWith({ panelPlacement: { side: "left", offset: 100, top: 200 } });
    expect(clicks).toBe(0);
    handle.click();
    expect(clicks).toBe(1);
  });

  it("treats a tiny movement as a click", () => {
    pointer("pointerdown", 10, 10);
    pointer("pointermove", 12, 11);
    pointer("pointerup", 12, 11);
    handle.click();
    expect(save).not.toHaveBeenCalled();
    expect(clicks).toBe(1);
  });

  it("restores a saved place, ignores a damaged one, and resets on double-click", async () => {
    mount({ side: "left", offset: 40, top: 90 });
    await vi.waitFor(() => expect(panel.style.left).toBe("40px"));
    handle.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(panel.style.right).toBe("16px");
    mount({ side: "middle" });
    await Promise.resolve();
    expect(panel.style.right).toBe("16px");
  });
});
