// Lets the user drag the panel by its header and remembers where it was.
// The position is stored from the nearest side, so expanding, collapsing or
// resizing the window keeps the panel on the side the user chose.

import { z } from "zod";

const placementSchema = z.object({ side: z.enum(["left", "right"]), offset: z.number(), top: z.number() }).strict();
export type Placement = z.infer<typeof placementSchema>;

export interface Size {
  width: number;
  height: number;
}

export const defaultPlacement: Placement = { side: "right", offset: 16, top: 64 };
const storageKey = "panelPlacement";
const edgeMargin = 8;
const dragThreshold = 4;

function clamp(value: number, maximum: number): number {
  return Math.max(edgeMargin, Math.min(value, maximum - edgeMargin));
}

// Keeps the whole panel inside the window.
export function keepVisible(placement: Placement, panel: Size, viewport: Size): Placement {
  return { side: placement.side, offset: clamp(placement.offset, viewport.width - panel.width), top: clamp(placement.top, viewport.height - panel.height) };
}

export function placementAt(left: number, top: number, panel: Size, viewport: Size): Placement {
  const right = viewport.width - left - panel.width;
  return keepVisible(left < right ? { side: "left", offset: left, top } : { side: "right", offset: right, top }, panel, viewport);
}

async function loadPlacement(): Promise<Placement | null> {
  const stored = await chrome.storage.local.get(storageKey);
  const parsed = placementSchema.safeParse(stored[storageKey]);
  return parsed.success ? parsed.data : null;
}

function savePlacement(placement: Placement): void {
  chrome.storage.local.set({ [storageKey]: placement }).catch(() => undefined);
}

function viewportSize(): Size {
  return { width: window.innerWidth, height: window.innerHeight };
}

interface Drag {
  pointerId: number;
  startX: number;
  startY: number;
  left: number;
  top: number;
  moved: boolean;
}

class PanelMover {
  private placement = defaultPlacement;
  private drag: Drag | null = null;
  private suppressClick = false;

  constructor(private readonly panel: HTMLElement, private readonly handle: HTMLElement) {}

  start(): void {
    this.listenForDragging();
    this.listenForClicks();
    window.addEventListener("resize", () => this.show());
    // The panel grows when a draft arrives and shrinks when collapsed.
    new ResizeObserver(() => this.show()).observe(this.panel);
    this.show();
    loadPlacement().then((stored) => {
      if (stored !== null && this.drag === null) {
        this.placement = stored;
        this.show();
      }
    }, () => undefined);
  }

  private show(): void {
    const visible = keepVisible(this.placement, this.panel.getBoundingClientRect(), viewportSize());
    this.panel.style.top = `${visible.top}px`;
    this.panel.style.left = visible.side === "left" ? `${visible.offset}px` : "auto";
    this.panel.style.right = visible.side === "right" ? `${visible.offset}px` : "auto";
  }

  private listenForDragging(): void {
    const { handle, panel } = this;
    // Keeps the focus and the text selection where they are.
    handle.addEventListener("mousedown", (event) => event.preventDefault());
    handle.addEventListener("pointerdown", (event) => {
      this.suppressClick = false;
      if (event.button !== 0) {
        return;
      }
      const { left, top } = panel.getBoundingClientRect();
      this.drag = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, left, top, moved: false };
    });
    handle.addEventListener("pointermove", (event) => this.move(event));
    handle.addEventListener("pointerup", () => this.finish());
    handle.addEventListener("pointercancel", () => this.finish());
  }

  private move(event: PointerEvent): void {
    const { drag, panel } = this;
    if (drag === null || event.pointerId !== drag.pointerId) {
      return;
    }
    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(deltaX, deltaY) < dragThreshold) {
        return;
      }
      drag.moved = true;
      // Keeps receiving moves when the pointer is faster than the panel.
      this.handle.setPointerCapture(event.pointerId);
      panel.classList.add("dragging");
    }
    this.placement = placementAt(drag.left + deltaX, drag.top + deltaY, panel.getBoundingClientRect(), viewportSize());
    this.show();
  }

  private finish(): void {
    if (this.drag?.moved === true) {
      this.suppressClick = true;
      savePlacement(this.placement);
    }
    this.drag = null;
    this.panel.classList.remove("dragging");
  }

  private listenForClicks(): void {
    // The end of a drag must not also expand or collapse the panel.
    this.handle.addEventListener("click", (event) => {
      if (this.suppressClick) {
        this.suppressClick = false;
        event.stopImmediatePropagation();
      }
    }, true);
    this.handle.addEventListener("dblclick", () => {
      if (!this.panel.classList.contains("collapsed")) {
        this.placement = defaultPlacement;
        this.show();
        savePlacement(this.placement);
      }
    });
  }
}

export function makeMovable(panel: HTMLElement, handle: HTMLElement): void {
  new PanelMover(panel, handle).start();
}
