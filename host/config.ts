// Host configuration. Lives outside the repo and is only read by the host.
// The Teams page can never change it; only the extension's settings page can,
// and the host validates every folder.

import { readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import { agentNameSchema, chatIdSchema, mappedFoldersSchema, replyModeSchema, type AgentName } from "../shared/message-types";

export { agentNameSchema, type AgentName };

export const configDirectory = join(homedir(), ".config", "teams-draft-assistant");
export const configPath = join(configDirectory, "config.json");

const absolutePathSchema = z.string().refine((value) => isAbsolute(value), "Must be an absolute path.");

export const binaryFingerprintSchema = z
  .object({
    realPath: z.string(),
    size: z.number(),
    modifiedMilliseconds: z.number(),
    verifiedAt: z.string(),
  })
  .strict();
export type BinaryFingerprint = z.infer<typeof binaryFingerprintSchema>;

const agentConfigSchema = z
  .object({
    binary: absolutePathSchema,
    // Small, cheap model: classifies every question and answers generic ones.
    model: z.string().min(1),
    // Stronger model for questions answered from the mapped folder. Falls back to `model`.
    codebaseModel: z.string().min(1).nullable().default(null),
    maximumBudgetUsd: z.number().positive().max(5).default(0.1),
    maximumCodebaseBudgetUsd: z.number().positive().max(5).default(0.5),
    // Set by `--verify-agents`. The host refuses to run a binary that changed since.
    verified: binaryFingerprintSchema.nullable().default(null),
  })
  .strict();
export type AgentConfig = z.infer<typeof agentConfigSchema>;

// Configs written before several folders were possible have `folder`; it is read
// as one folder named "project" and saved in the new form.
function upgradeChatConfig(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("folder" in value)) {
    return value;
  }
  const { folder, ...rest } = value;
  return "folders" in rest || folder === null ? rest : { ...rest, folders: [{ name: "project", path: folder }] };
}

const chatConfigSchema = z.preprocess(upgradeChatConfig, z
  .object({
    label: z.string().max(500).default(""),
    agent: agentNameSchema.nullable().default(null),
    // Real paths, validated by folder-policy.ts when saved and before every run.
    folders: mappedFoldersSchema.default([]),
    taskUpdates: z.boolean().default(false),
    readImages: z.boolean().default(false),
    replyMode: replyModeSchema.default("draft"),
  })
  .strict());
export type ChatConfig = z.infer<typeof chatConfigSchema>;

export const hostConfigSchema = z
  .object({
    userDisplayName: z.string().max(200).nullable().default(null),
    defaultAgent: agentNameSchema.default("claude"),
    // Extra file and folder names no agent may read, in every mapped folder.
    blockedNames: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
    timeoutMilliseconds: z.number().int().min(5_000).max(300_000).default(90_000),
    agents: z
      .object({
        claude: agentConfigSchema.nullable().default(null),
        kiro: agentConfigSchema.nullable().default(null),
      })
      .strict(),
    chats: z.record(chatIdSchema, chatConfigSchema).default({}),
  })
  .strict();
export type HostConfig = z.infer<typeof hostConfigSchema>;

export async function loadConfig(path: string = configPath): Promise<HostConfig> {
  const raw: unknown = JSON.parse(await readFile(path, "utf8"));
  return hostConfigSchema.parse(raw);
}

export async function saveConfig(config: HostConfig, path: string = configPath): Promise<void> {
  const temporaryPath = `${path}.${process.pid}.tmp`;
  await writeFile(temporaryPath, `${JSON.stringify(hostConfigSchema.parse(config), null, 2)}\n`, { mode: 0o600 });
  await rename(temporaryPath, path);
}

// Changes only one agent's verification, in the config as it is now: a
// verification takes minutes and settings may be saved meanwhile.
export async function saveVerification(name: AgentName, binary: string, verified: BinaryFingerprint | null, path: string = configPath): Promise<void> {
  const config = await loadConfig(path);
  const agent = config.agents[name];
  if (agent !== null && agent.binary === binary) {
    agent.verified = verified;
    await saveConfig(config, path);
  }
}

export function agentForChat(config: HostConfig, chatId: string): AgentName | null {
  const chat = config.chats[chatId];
  if (chat === undefined) {
    return null;
  }
  return chat.agent ?? config.defaultAgent;
}
