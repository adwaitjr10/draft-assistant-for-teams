// Settings page: add, edit and remove chat mappings. Runs on the extension
// origin; the service worker forwards these requests only from this page.

import {
  backgroundResponseSchema,
  maximumFolders,
  replyModeSchema,
  type AgentStatus,
  type BackgroundResponse,
  type ChatSettings,
  type ConfigResponse,
  type MappedFolder,
  type ReplyMode,
  type SettingsRequest,
} from "../../shared/message-types";
import { readMentionRecords, type MentionRecord } from "../background/automation";

function element<Type extends HTMLElement>(id: string): Type {
  const found = document.getElementById(id);
  if (found === null) {
    throw new Error(`Missing element #${id}`);
  }
  return found as Type;
}

const form = element<HTMLFormElement>("chat-form");
const chatIdInput = element<HTMLInputElement>("chat-id");
const labelInput = element<HTMLTextAreaElement>("label");
const folderRows = element<HTMLDivElement>("folders");
const addFolderButton = element<HTMLButtonElement>("add-folder");
const taskUpdatesInput = element<HTMLInputElement>("task-updates");
const readImagesInput = element<HTMLInputElement>("read-images");
const replyModeSelect = element<HTMLSelectElement>("reply-mode");
const agentSelect = element<HTMLSelectElement>("agent");
const formMessage = element<HTMLDivElement>("form-message");
const formTitle = element<HTMLHeadingElement>("form-title");

let current: ConfigResponse | null = null;

async function send(request: SettingsRequest): Promise<BackgroundResponse> {
  const raw: unknown = await chrome.runtime.sendMessage(request);
  const parsed = backgroundResponseSchema.safeParse(raw);
  return parsed.success ? parsed.data : { ok: false, error: "Invalid response from the service worker." };
}

function showMessage(text: string, kind: "ok" | "error"): void {
  formMessage.textContent = text;
  formMessage.className = `message ${kind}`;
}

function clearMessage(): void {
  formMessage.className = "message";
}

function cell(text: string, className = ""): HTMLTableCellElement {
  const td = document.createElement("td");
  td.textContent = text;
  td.className = className;
  return td;
}

function button(label: string, onClick: () => void, className = ""): HTMLButtonElement {
  const result = document.createElement("button");
  result.type = "button";
  result.textContent = label;
  result.className = className;
  result.addEventListener("click", onClick);
  return result;
}

function textInput(className: string, value: string, placeholder: string, label: string, maximumLength: number): HTMLInputElement {
  const input = document.createElement("input");
  input.className = className;
  input.value = value;
  input.placeholder = placeholder;
  input.maxLength = maximumLength;
  input.setAttribute("aria-label", label);
  return input;
}

function updateAddButton(): void {
  addFolderButton.disabled = folderRows.childElementCount >= maximumFolders;
}

function addFolderRow(folder: MappedFolder = { name: "", path: "" }): void {
  const row = document.createElement("div");
  row.className = "folder-row";
  row.append(
    textInput("folder-name", folder.name, "name, e.g. code", "Folder name", 30),
    textInput("folder-path", folder.path, "/Users/you/Projects/patch-service", "Folder path", 1_000),
    button("Remove", () => {
      row.remove();
      updateAddButton();
    }),
  );
  folderRows.append(row);
  updateAddButton();
}

function showFolders(folders: readonly MappedFolder[]): void {
  folderRows.replaceChildren();
  folders.forEach((folder) => addFolderRow(folder));
  if (folders.length === 0) {
    addFolderRow();
  }
}

// Small letters, digits and hyphens; taken from the folder itself if left empty.
function toFolderName(typedName: string, path: string): string {
  const source = typedName.trim() === "" ? path.split("/").filter((part) => part !== "").at(-1) ?? "" : typedName;
  return source.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-/, "").slice(0, 30).replace(/-$/, "");
}

function readFolders(): MappedFolder[] {
  return Array.from(folderRows.children).flatMap((row) => {
    const path = row.querySelector<HTMLInputElement>(".folder-path")?.value.trim() ?? "";
    const typedName = row.querySelector<HTMLInputElement>(".folder-name")?.value ?? "";
    return path === "" ? [] : [{ name: toFolderName(typedName, path), path }];
  });
}

function renderAgents(agents: AgentStatus[], defaultAgent: string): void {
  const container = element<HTMLDivElement>("agents");
  container.replaceChildren(
    ...agents.map((agent) => {
      const box = document.createElement("div");
      box.className = "agent";
      const name = document.createElement("strong");
      name.textContent = agent.name === defaultAgent ? `${agent.name} (default)` : agent.name;
      const badge = document.createElement("span");
      badge.className = `badge ${agent.verified ? "ok" : "warn"}`;
      badge.textContent = !agent.configured ? "not installed" : agent.verified ? "verified" : "not verified";
      const models = document.createElement("div");
      models.className = "hint";
      models.textContent = agent.configured ? `questions: ${agent.model ?? "–"} · code: ${agent.codebaseModel ?? agent.model ?? "–"}` : "";
      box.append(name, badge, models);
      return box;
    }),
  );
  agentSelect.replaceChildren(
    new Option(`Default (${defaultAgent})`, ""),
    ...agents.filter((agent) => agent.configured).map((agent) => new Option(agent.verified ? agent.name : `${agent.name} (not verified)`, agent.name)),
  );
}

function fillForm(chat: ChatSettings | null, prefill: { chatId?: string | undefined; label?: string | undefined } = {}): void {
  chatIdInput.value = chat?.chatId ?? prefill.chatId ?? "";
  labelInput.value = chat?.label ?? prefill.label ?? "";
  showFolders(chat?.folders ?? []);
  taskUpdatesInput.checked = chat?.taskUpdates ?? false;
  readImagesInput.checked = chat?.readImages ?? false;
  replyModeSelect.value = chat?.replyMode ?? "draft";
  agentSelect.value = chat?.agent ?? "";
  formTitle.textContent = chat === null ? "Add a chat" : "Edit chat";
  clearMessage();
}

const replyModeLabels: Readonly<Record<ReplyMode, string[]>> = {
  "draft": [],
  "auto-draft": ["+ prepares a draft on @mention"],
  "auto-reply": ["+ REPLIES AUTOMATICALLY on @mention"],
};

function renderChats(chats: ChatSettings[]): void {
  const container = element<HTMLDivElement>("chats");
  if (chats.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "No chats yet. Open a Teams chat and press “Set up this chat” in the Draft Assistant panel.";
    container.replaceChildren(empty);
    return;
  }
  const table = document.createElement("table");
  const head = document.createElement("tr");
  for (const title of ["Description", "Chat ID", "Folders", "Agent", ""]) {
    const th = document.createElement("th");
    th.textContent = title;
    head.append(th);
  }
  table.append(head);
  for (const chat of chats) {
    const row = document.createElement("tr");
    const buttons = document.createElement("td");
    buttons.className = "buttons";
    buttons.append(
      button("Edit", () => {
        fillForm(chat);
        form.scrollIntoView({ behavior: "smooth" });
      }),
      button("Remove", () => {
        removeChat(chat).catch((error: unknown) => showMessage(String(error), "error"));
      }, "danger"),
    );
    row.append(cell(chat.label || "–"), cell(chat.chatId, "id"), cell([...chat.folders.map((folder) => `${folder.name}: ${folder.path}`), ...(chat.taskUpdates ? ["+ task updates from git"] : []), ...(chat.readImages ? ["+ images in quoted messages"] : []), ...replyModeLabels[chat.replyMode]].join("\n") || "general questions only", "path"), cell(chat.agent ?? "default"), buttons);
    table.append(row);
  }
  container.replaceChildren(table);
}

const maximumShownRecords = 20;
const recordLabels: Readonly<Record<MentionRecord["status"], string>> = {
  drafting: "drafting", "draft-ready": "draft left for you", countdown: "countdown", sending: "sending, result unknown",
  sent: "SENT automatically", cancelled: "cancelled", failed: "not sent, or uncertain: check the chat",
};

async function renderMentionRecords(chats: readonly ChatSettings[]): Promise<void> {
  const labels = new Map(chats.map((chat) => [chat.chatId, chat.label]));
  const records = (await readMentionRecords()).slice(-maximumShownRecords).reverse();
  const list = element<HTMLUListElement>("mention-records");
  list.replaceChildren(...(records.length === 0 ? ["Nothing yet."] : records.map(({ at, chatId, status }) => `${new Date(at).toLocaleString()} · ${labels.get(chatId) || chatId} · ${recordLabels[status]}`)).map((text) => {
    const item = document.createElement("li");
    item.textContent = text;
    return item;
  }));
}

function render(config: ConfigResponse): void {
  current = config;
  renderAgents(config.agents, config.defaultAgent);
  renderChats(config.chats);
  renderMentionRecords(config.chats).catch((error: unknown) => showMessage(String(error), "error"));
}

function applyResponse(result: BackgroundResponse, successText: string | null): boolean {
  if (!result.ok) {
    showMessage(result.error, "error");
    return false;
  }
  if (result.response.type === "error") {
    showMessage(result.response.message, "error");
    return false;
  }
  if (result.response.type === "config") {
    render(result.response);
    if (successText !== null) {
      showMessage(successText, "ok");
    }
    return true;
  }
  showMessage("Unexpected response.", "error");
  return false;
}

async function load(): Promise<void> {
  const result = await send({ type: "config-get" });
  if (!applyResponse(result, null)) {
    element<HTMLDivElement>("chats").textContent = "Could not reach the native host. Run npm run install-host.";
    return;
  }
  const parameters = new URLSearchParams(location.search);
  const chatId = parameters.get("chatId") ?? undefined;
  const existing = current?.chats.find((chat) => chat.chatId === chatId) ?? null;
  fillForm(existing, { chatId, label: parameters.get("title") ?? undefined });
}

function findReplyModeProblem(replyMode: ReplyMode, folders: readonly MappedFolder[]): string | null {
  if (replyMode !== "draft" && current?.userDisplayName === null) {
    return "Mentions need your name: set \"userDisplayName\" in the config file exactly as Teams shows it, then reload this page.";
  }
  return replyMode === "auto-reply" && folders.length === 0 ? "Automatic replies need at least one folder: only answers with a checked source are sent." : null;
}

async function save(): Promise<void> {
  const agent = agentSelect.value === "claude" || agentSelect.value === "kiro" ? agentSelect.value : null;
  const folders = readFolders();
  if (new Set(folders.map((folder) => folder.name)).size !== folders.length) {
    showMessage("Two folders have the same name. Give each its own name.", "error");
    return;
  }
  if (taskUpdatesInput.checked && folders.length === 0) {
    showMessage("Task updates need at least one folder with your git repositories.", "error");
    return;
  }
  const replyMode = replyModeSchema.parse(replyModeSelect.value);
  const problem = findReplyModeProblem(replyMode, folders);
  if (problem !== null) {
    showMessage(problem, "error");
    return;
  }
  const result = await send({
    type: "chat-save",
    chatId: chatIdInput.value.trim(),
    label: labelInput.value.trim(),
    agent,
    folders,
    taskUpdates: taskUpdatesInput.checked,
    readImages: readImagesInput.checked,
    replyMode,
  });
  if (applyResponse(result, "Saved. Drafts in this chat use these settings from now on.")) {
    const saved = current?.chats.find((chat) => chat.chatId === chatIdInput.value.trim());
    if (saved !== undefined) {
      showFolders(saved.folders);
    }
  }
}

async function removeChat(chat: ChatSettings): Promise<void> {
  if (!window.confirm(`Remove “${chat.label || chat.chatId}”? Drafts will stop working in that chat.`)) {
    return;
  }
  applyResponse(await send({ type: "chat-remove", chatId: chat.chatId }), "Removed.");
  if (chatIdInput.value.trim() === chat.chatId) {
    fillForm(null);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  save().catch((error: unknown) => showMessage(String(error), "error"));
});
addFolderButton.addEventListener("click", () => addFolderRow());
element<HTMLButtonElement>("reset").addEventListener("click", () => fillForm(null));

load().catch((error: unknown) => showMessage(String(error), "error"));
