// "Attach file" in the panel: files the user picks or drops for the next drafts.
// They stay in memory until removed or until another chat is opened.

import { attachmentProblem, maximumAttachedBytes, maximumAttachments } from "../../shared/attachments";
import type { Attachment } from "../../shared/message-types";
import { toBase64 } from "./base64";

interface AttachedItem extends Attachment {
  byteLength: number;
}

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer?.types.includes("Files") ?? false;
}

export class AttachmentList {
  readonly element = document.createElement("div");
  private readonly chips = document.createElement("ul");
  private items: AttachedItem[] = [];
  // Raised by clear(), so a file still being read cannot end up in the next chat.
  private generation = 0;

  constructor(private readonly report: (problem: string) => void) {
    this.element.className = "attachments";
    this.chips.className = "chips";
    this.element.append(this.buildPicker(), this.chips);
    this.render();
  }

  get files(): readonly Attachment[] {
    return this.items.map(({ name, data }) => ({ name, data }));
  }

  clear(): void {
    this.generation += 1;
    this.items = [];
    this.render();
  }

  async add(files: readonly File[]): Promise<void> {
    const generation = this.generation;
    const problems: string[] = [];
    for (const file of files) {
      const problem = this.findProblem(file);
      if (problem !== null) {
        problems.push(problem);
        continue;
      }
      const data = await toBase64(file);
      if (generation !== this.generation) {
        return;
      }
      this.items.push({ name: file.name, data, byteLength: file.size });
    }
    this.render();
    this.report(problems.join("\n"));
  }

  // Files dropped anywhere on the panel are attached here and do not reach Teams.
  acceptDropsOn(panel: HTMLElement): void {
    for (const type of ["dragenter", "dragover", "dragleave", "drop"] as const) {
      panel.addEventListener(type, (event) => {
        if (!hasFiles(event) || this.element.hidden) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        panel.classList.toggle("dropping", type === "dragenter" || type === "dragover");
        if (type === "drop") {
          this.addAndReport(Array.from(event.dataTransfer?.files ?? []));
        }
      });
    }
  }

  private addAndReport(files: readonly File[]): void {
    this.add(files).catch(() => this.report("The file could not be read. Try attaching it again."));
  }

  private findProblem(file: File): string | null {
    if (this.items.length >= maximumAttachments) {
      return `${file.name} was not attached: at most ${maximumAttachments} files.`;
    }
    const total = this.items.reduce((sum, item) => sum + item.byteLength, file.size);
    return attachmentProblem(file.name, file.size) ?? (total > maximumAttachedBytes ? `${file.name} was not attached: at most 10 MB together.` : null);
  }

  // A label opens the file dialog by itself, so no click has to be simulated.
  private buildPicker(): HTMLLabelElement {
    const label = document.createElement("label");
    label.className = "attach";
    label.title = "Word, Excel, PowerPoint, PDF, images, logs and other text files. Or drop them on this panel. Their content goes to the agent.";
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.addEventListener("change", () => {
      this.addAndReport(Array.from(input.files ?? []));
      // So the same file can be chosen again after removing it.
      input.value = "";
    });
    label.append(input, "Attach file");
    return label;
  }

  private render(): void {
    this.chips.hidden = this.items.length === 0;
    this.chips.replaceChildren(...this.items.map((item) => {
      const chip = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = item.name;
      name.title = item.name;
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "×";
      remove.setAttribute("aria-label", `Remove ${item.name}`);
      remove.addEventListener("click", () => {
        this.items = this.items.filter((other) => other !== item);
        this.render();
      });
      chip.append(name, remove);
      return chip;
    }));
  }
}
