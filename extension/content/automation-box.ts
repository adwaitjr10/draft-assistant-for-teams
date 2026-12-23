// The part of the panel for automatic drafts and replies: what is on, the
// countdown before a reply is sent, and the switch that stops everything.

import type { ReplyMode } from "../../shared/message-types";

const tickMilliseconds = 500;
// After sleep the countdown would end unseen; then nothing is sent.
const maximumLateMilliseconds = 90_000;

export interface AutomationState {
  replyMode: ReplyMode;
  paused: boolean;
}

function createButton(label: string, className: string, onActivate: () => void): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.className = className;
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", onActivate);
  return button;
}

export class AutomationBox {
  readonly element = document.createElement("div");
  private readonly line = document.createElement("span");
  private readonly countdownText = document.createElement("div");
  private readonly cancelButton = createButton("Cancel automatic reply", "secondary", () => this.stopCountdown("you cancelled it"));
  private readonly switchButton: HTMLButtonElement;
  private state: AutomationState = { replyMode: "draft", paused: false };
  private stopCurrent: ((reason: string) => void) | null = null;

  constructor(onSwitch: (paused: boolean) => void) {
    this.element.className = "automation";
    this.countdownText.className = "countdown";
    this.countdownText.setAttribute("role", "status");
    this.switchButton = createButton("", "link", () => {
      const paused = !this.state.paused;
      if (paused) {
        this.stopCountdown("you stopped automatic replies");
      }
      onSwitch(paused);
    });
    const row = document.createElement("div");
    row.className = "automation-line";
    row.append(this.line, this.switchButton);
    this.element.append(this.countdownText, this.cancelButton, row);
    this.show(this.state);
    this.showCountdown(null);
  }

  show(state: AutomationState): void {
    this.state = state;
    this.element.hidden = state.replyMode === "draft";
    const on = state.replyMode === "auto-reply" ? "Replies automatically when you are @mentioned" : "Prepares a draft when you are @mentioned";
    this.line.textContent = state.paused ? "Automatic drafts and replies are stopped in all chats" : on;
    this.switchButton.textContent = state.paused ? "Resume" : "Stop all";
  }

  stopCountdown(reason: string): void {
    this.stopCurrent?.(reason);
  }

  private showCountdown(seconds: number | null): void {
    this.countdownText.hidden = seconds === null;
    this.cancelButton.hidden = seconds === null;
    this.countdownText.textContent = seconds === null ? "" : `Sending this reply in ${seconds} s, marked as automatic`;
  }

  countDown(seconds: number, problem: () => string | null): Promise<string | null> {
    this.stopCountdown("another reply started");
    const end = Date.now() + seconds * 1_000;
    return new Promise((resolve) => {
      const finish = (reason: string | null): void => {
        clearInterval(timer);
        this.stopCurrent = null;
        this.showCountdown(null);
        resolve(reason);
      };
      const tick = (): void => {
        const reason = Date.now() > end + maximumLateMilliseconds ? "the computer was asleep" : problem();
        if (reason !== null || Date.now() >= end) {
          finish(reason);
          return;
        }
        this.showCountdown(Math.ceil((end - Date.now()) / 1_000));
      };
      const timer = setInterval(tick, tickMilliseconds);
      this.stopCurrent = finish;
      this.showCountdown(seconds);
    });
  }
}
