// Reads and changes chat mappings for the settings page. The service worker
// only forwards these requests from the extension's own settings page.

import type { ChatSaveRequest, ConfigResponse, HostRequest, HostResponse } from "../shared/message-types";
import { isVerifiedBinary } from "./agents/agent-registry";
import { loadConfig, saveConfig, type AgentName, type HostConfig } from "./config";
import { FolderPolicyError, validateMappedFolder } from "./folder-policy";

export interface SettingsServiceOptions {
  loadHostConfig?: () => Promise<HostConfig>;
  saveHostConfig?: (config: HostConfig) => Promise<void>;
  validateFolder?: (folder: string) => Promise<string>;
}

async function describeConfig(requestId: string, config: HostConfig): Promise<ConfigResponse> {
  const names: AgentName[] = ["claude", "kiro"];
  const agents = await Promise.all(
    names.map(async (name) => {
      const agent = config.agents[name];
      return {
        name,
        configured: agent !== null,
        verified: agent !== null && (await isVerifiedBinary(agent)),
        model: agent?.model ?? null,
        codebaseModel: agent?.codebaseModel ?? null,
      };
    }),
  );
  const chats = Object.entries(config.chats)
    .map(([chatId, chat]) => ({ chatId, label: chat.label, agent: chat.agent, folders: chat.folders, taskUpdates: chat.taskUpdates, readImages: chat.readImages, replyMode: chat.replyMode }))
    .sort((left, right) => left.label.localeCompare(right.label));
  return { type: "config", requestId, defaultAgent: config.defaultAgent, userDisplayName: config.userDisplayName, agents, chats };
}

async function saveChat(request: ChatSaveRequest, config: HostConfig, options: SettingsServiceOptions): Promise<void> {
  const validateFolder = options.validateFolder ?? validateMappedFolder;
  const folders = await Promise.all(request.folders.map(async ({ name, path }) => ({ name, path: await validateFolder(path.trim()) })));
  config.chats[request.chatId.trim()] = { label: request.label.trim(), agent: request.agent, folders, taskUpdates: request.taskUpdates, readImages: request.readImages, replyMode: request.replyMode };
}

export async function handleSettings(
  request: Extract<HostRequest, { type: "config-get" | "chat-save" | "chat-remove" }>,
  options: SettingsServiceOptions = {},
): Promise<HostResponse> {
  const config = await (options.loadHostConfig ?? loadConfig)();
  try {
    if (request.type === "chat-save") {
      await saveChat(request, config, options);
      await (options.saveHostConfig ?? saveConfig)(config);
    } else if (request.type === "chat-remove") {
      delete config.chats[request.chatId.trim()];
      await (options.saveHostConfig ?? saveConfig)(config);
    }
  } catch (error: unknown) {
    if (error instanceof FolderPolicyError) {
      return { type: "error", requestId: request.requestId, code: "invalid-folder", message: error.message };
    }
    throw error;
  }
  return describeConfig(request.requestId, config);
}
