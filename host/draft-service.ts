// Turns a validated draft request into a draft.
// Chat without folders: cheap model, no tools.
// Chat with folders: every question goes to the stronger model with read-only
// tools for that chat's folders and nothing else.

import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { CheckedSource, DraftRequest, DraftResponse, ErrorCode, HostResponse, MappedFolder, Source, Usage } from "../shared/message-types";
import { maximumSources } from "../shared/message-types";
import { AgentOutputError, type AgentAdapter, type AgentRunContext, type WorkspaceAccess } from "./agents/agent-adapter";
import { agentAdapters, isVerifiedBinary } from "./agents/agent-registry";
import { runProcess, type ProcessResult } from "./agents/process-runner";
import { decideAutomaticReply } from "./automatic-reply";
import { agentForChat, loadConfig, type AgentConfig, type ChatConfig, type HostConfig } from "./config";
import {
  codebaseOutputJsonSchema,
  codebaseOutputSchema,
  draftOutputJsonSchema,
  draftOutputSchema,
  type CodebaseOutput,
  type DraftOutput,
} from "./draft-output";
import { FolderPolicyError, validateMappedFolder } from "./folder-policy";
import { isHoldingReply, noHoldingRetryInstruction } from "./holding-reply";
import { log } from "./logger";
import { buildCodebasePrompt, buildDraftPrompt, type DraftPrompt, type PromptContext } from "./prompt";
import { attachedFolderName, AttachmentError, checkAttachments, writeAttachedFiles, type AttachedFile } from "./workspace/attached-files";
import { checkQuotedImages, writeQuotedImages, type CheckedImage } from "./workspace/quoted-images";
import { quotedImageToolName, recentWorkToolName, workspaceServerName, workspaceToolNames } from "./workspace/workspace-constants";
import type { ReadRecord } from "./workspace/workspace-tools";

export interface DraftServiceOptions {
  signal: AbortSignal;
  loadHostConfig?: () => Promise<HostConfig>;
  validateFolder?: (folder: string) => Promise<string>;
  workspaceServerScript?: string;
}

class DraftFailure extends Error {
  constructor(readonly code: ErrorCode, message: string) {
    super(message);
  }
}

interface PassResult<Output> {
  output: Output;
  usage: Usage;
  reads: ReadRecord[];
}

interface PassPlan {
  adapter: AgentAdapter;
  agentConfig: AgentConfig;
  model: string;
  budgetUsd: number;
  prompt: DraftPrompt;
  outputJsonSchema: string;
  folders: readonly MappedFolder[];
  // Whose commits the agent may list; null when the chat is not for task updates.
  commitAuthor: string | null;
  blockedNames: readonly string[];
  quotedImages: readonly CheckedImage[];
  attachments: AttachedFolder | null;
  deadline: number;
}

interface AttachedFolder {
  name: string;
  files: readonly AttachedFile[];
}

const auditLogName = "reads.jsonl";

function defaultWorkspaceServerScript(): string {
  // Installed next to the host bundle (dist/host or the install directory).
  return join(dirname(process.argv[1] ?? "."), "workspace-server.mjs");
}

function checkProcess(result: ProcessResult): void {
  if (result.cancelled) {
    throw new DraftFailure("cancelled", "Cancelled.");
  }
  if (result.timedOut) {
    throw new DraftFailure("agent-timeout", "The agent did not answer in time.");
  }
  if (result.outputTruncated) {
    throw new DraftFailure("invalid-agent-output", "The agent output was too large.");
  }
  if (result.stdout.trim() === "") {
    throw new DraftFailure("agent-failed", `The agent exited with code ${String(result.exitCode)} and no output.`);
  }
}

async function readAuditLog(path: string): Promise<ReadRecord[]> {
  try {
    const lines = (await readFile(path, "utf8")).split("\n").filter((line) => line.trim() !== "");
    return lines.map((line) => JSON.parse(line) as ReadRecord);
  } catch {
    return [];
  }
}

// Keeps only sources the agent actually read, so the panel never shows invented files or lines.
export function verifiedSources(claimed: readonly Source[], reads: readonly ReadRecord[]): CheckedSource[] {
  const seen = new Set<string>();
  const kept: CheckedSource[] = [];
  for (const source of claimed) {
    const path = source.path.replace(/^\.\//, "");
    const startLine = Math.min(source.startLine, source.endLine);
    const endLine = Math.max(source.startLine, source.endLine);
    const matchingRead = reads.find((read) => read.isQuotedImage !== true && read.path === path && read.startLine <= endLine && read.endLine >= startLine);
    const key = `${path}:${startLine}-${endLine}`;
    if (matchingRead !== undefined && !seen.has(key)) {
      seen.add(key);
      kept.push({ path, startLine, endLine, ...(matchingRead.state === undefined ? {} : { state: matchingRead.state }) });
    }
  }
  return kept.slice(0, maximumSources);
}

function addUsage(first: Usage, second: Usage): Usage {
  const add = (left: number | null, right: number | null): number | null => (left === null && right === null ? null : (left ?? 0) + (right ?? 0));
  return {
    inputTokens: add(first.inputTokens, second.inputTokens),
    outputTokens: add(first.outputTokens, second.outputTokens),
    costUsd: add(first.costUsd, second.costUsd),
    credits: add(first.credits, second.credits),
  };
}

const pendingCleanups = new Set<Promise<void>>();

function trackCleanup(task: Promise<void>): void {
  pendingCleanups.add(task);
  task.finally(() => pendingCleanups.delete(task)).catch(() => undefined);
}

export async function waitForCleanups(): Promise<void> {
  await Promise.allSettled([...pendingCleanups]);
}

// The read-only tools this run needs; null if it needs none.
function workspaceAccess(plan: PassPlan, script: string, workingDirectory: string, imagePaths: readonly string[]): WorkspaceAccess | null {
  const { attachments } = plan;
  const hasFiles = plan.folders.length > 0 || attachments !== null;
  if (!hasFiles && imagePaths.length === 0) {
    return null;
  }
  return {
    serverName: workspaceServerName,
    command: process.execPath,
    args: [
      script,
      ...plan.folders.flatMap(({ name, path }) => ["--root", `${name}=${path}`]),
      ...(attachments === null ? [] : ["--attached", `${attachments.name}=${join(workingDirectory, attachments.name)}`]),
      ...imagePaths.flatMap((path) => ["--quoted-image", path]),
      ...plan.blockedNames.map((name) => `--blocked-name=${name}`),
      "--audit-log", join(workingDirectory, auditLogName),
      ...(plan.commitAuthor === null ? [] : [`--author=${plan.commitAuthor}`]),
    ],
    toolNames: [
      ...(hasFiles ? workspaceToolNames : []),
      ...(plan.commitAuthor === null ? [] : [recentWorkToolName]),
      ...(imagePaths.length === 0 ? [] : [quotedImageToolName]),
    ],
  };
}

// Writes images and attached files into the run's folder and starts the agent there.
async function runAgent(plan: PassPlan, context: AgentRunContext, options: DraftServiceOptions): Promise<ProcessResult> {
  const { workingDirectory } = context;
  const imagePaths = await writeQuotedImages(plan.quotedImages, workingDirectory);
  if (plan.attachments !== null) {
    await writeAttachedFiles(plan.attachments.files, join(workingDirectory, plan.attachments.name));
  }
  context.workspace = workspaceAccess(plan, options.workspaceServerScript ?? defaultWorkspaceServerScript(), workingDirectory, imagePaths);
  await plan.adapter.prepare(context);
  const remaining = plan.deadline - Date.now();
  if (remaining <= 1_000) {
    throw new DraftFailure("agent-timeout", "The agent did not answer in time.");
  }
  return runProcess(plan.adapter.buildInvocation(context), { timeoutMilliseconds: remaining, signal: options.signal });
}

async function runPass<Output>(
  plan: PassPlan,
  validate: (value: unknown) => Output,
  options: DraftServiceOptions,
): Promise<PassResult<Output>> {
  const workingDirectory = await mkdtemp(join(tmpdir(), "tda-run-"));
  const { adapter, agentConfig, model, budgetUsd, prompt, outputJsonSchema } = plan;
  const context: AgentRunContext = { config: agentConfig, model, budgetUsd, prompt, outputJsonSchema, workspace: null, workingDirectory };
  let result: ProcessResult | null = null;
  // Inside "try", so images and attached files are deleted whatever happens.
  try {
    result = await runAgent(plan, context, options);
    checkProcess(result);
    const parsed = adapter.parseResult(result, context);
    const output = validate(parsed.output);
    return { output, usage: parsed.usage, reads: await readAuditLog(join(workingDirectory, auditLogName)) };
  } catch (error: unknown) {
    if (error instanceof AgentOutputError || error instanceof SyntaxError) {
      throw new DraftFailure("invalid-agent-output", error.message);
    }
    throw error;
  } finally {
    // Clean-up (for example deleting a Kiro session) runs after the draft is
    // returned; the host waits for it before exiting.
    const finished = result;
    trackCleanup(
      adapter
        .cleanUp(context, finished)
        .catch(() => log("warn", "agent.cleanup-failed", { agent: adapter.name }))
        .finally(() => rm(workingDirectory, { recursive: true, force: true })),
    );
  }
}

function validateWith<Output>(schema: { safeParse: (value: unknown) => { success: true; data: Output } | { success: false } }, agent: string): (value: unknown) => Output {
  return (value) => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new AgentOutputError(`${agent} output did not match the expected schema.`);
    }
    return parsed.data;
  };
}

interface ResolvedChat {
  chat: ChatConfig;
  adapter: AgentAdapter;
  agentConfig: AgentConfig;
  config: HostConfig;
}

async function resolveChat(request: DraftRequest, options: DraftServiceOptions): Promise<ResolvedChat> {
  const config = await (options.loadHostConfig ?? loadConfig)();
  const agentName = agentForChat(config, request.chatId);
  const chat = config.chats[request.chatId];
  if (agentName === null || chat === undefined) {
    throw new DraftFailure("chat-not-allowed", "This chat is not set up. Open Settings to add it.");
  }
  if (request.trigger === "mention" && chat.replyMode === "draft") {
    throw new DraftFailure("automation-off", "Automatic drafts are off in this chat.");
  }
  const agentConfig = config.agents[agentName];
  if (agentConfig === null) {
    throw new DraftFailure("agent-unavailable", `Agent ${agentName} is not configured.`);
  }
  if (!(await isVerifiedBinary(agentConfig))) {
    throw new DraftFailure("agent-not-verified", `Agent ${agentName} changed or was never verified. Run: npm run verify-agents`);
  }
  return { chat, adapter: agentAdapters[agentName], agentConfig, config };
}

function countPaths(reads: readonly ReadRecord[]): number {
  return new Set(reads.map((read) => read.path)).size;
}

function toResponse(
  request: DraftRequest,
  adapter: AgentAdapter,
  output: DraftOutput | CodebaseOutput,
  details: { usedFolder: boolean; reads: ReadRecord[]; sources: CheckedSource[]; note: string | null; usage: Usage; startedAt: number; unreadAttachments?: string[] },
): DraftResponse {
  return {
    type: "draft",
    requestId: request.requestId,
    agent: adapter.name,
    intent: output.intent,
    language: output.language,
    draft: output.draft,
    confidence: output.confidence,
    usedFolder: details.usedFolder,
    filesRead: countPaths(details.reads.filter((read) => read.isQuotedImage !== true)),
    ...(request.quotedImages === undefined ? {} : { imagesRead: countPaths(details.reads.filter((read) => read.isQuotedImage === true)) }),
    ...(request.attachments === undefined ? {} : { unreadAttachments: details.unreadAttachments ?? [] }),
    sources: details.sources,
    note: details.note,
    durationMilliseconds: Math.round(performance.now() - details.startedAt),
    usage: details.usage,
  };
}

function withRetryInstruction(prompt: DraftPrompt, retry: boolean): DraftPrompt {
  return retry ? { ...prompt, systemPrompt: `${prompt.systemPrompt}\n\n${noHoldingRetryInstruction}` } : prompt;
}

interface DraftContext {
  request: DraftRequest;
  options: DraftServiceOptions;
  adapter: AgentAdapter;
  agentConfig: AgentConfig;
  deadline: number;
  promptContext: Omit<PromptContext, "outputInstructions">;
  quotedImages: readonly CheckedImage[];
  attachments: AttachedFolder | null;
  blockedNames: readonly string[];
}

function runGenericPass(context: DraftContext, retry: boolean): Promise<PassResult<DraftOutput>> {
  const { adapter, agentConfig, deadline, request, promptContext, quotedImages, blockedNames, options } = context;
  const prompt = buildDraftPrompt(request, { ...promptContext, outputInstructions: adapter.outputInstructions(draftOutputJsonSchema) });
  return runPass(
    {
      adapter, agentConfig, deadline, quotedImages, blockedNames, attachments: null, folders: [], commitAuthor: null,
      model: agentConfig.model,
      budgetUsd: agentConfig.maximumBudgetUsd,
      outputJsonSchema: draftOutputJsonSchema,
      prompt: withRetryInstruction(prompt, retry),
    },
    validateWith(draftOutputSchema, adapter.name),
    options,
  );
}

function runFolderPass(context: DraftContext, folders: readonly MappedFolder[], retry: boolean): Promise<PassResult<CodebaseOutput>> {
  const { adapter, agentConfig, deadline, request, promptContext, quotedImages, blockedNames, options } = context;
  const prompt = buildCodebasePrompt(request, { ...promptContext, outputInstructions: adapter.outputInstructions(codebaseOutputJsonSchema) });
  return runPass(
    {
      adapter, agentConfig, deadline, quotedImages, blockedNames, folders, attachments: context.attachments,
      commitAuthor: promptContext.taskUpdates === true ? promptContext.userDisplayName : null,
      model: agentConfig.codebaseModel ?? agentConfig.model,
      budgetUsd: agentConfig.maximumCodebaseBudgetUsd,
      outputJsonSchema: codebaseOutputJsonSchema,
      prompt: withRetryInstruction(prompt, retry),
    },
    validateWith(codebaseOutputSchema, adapter.name),
    options,
  );
}

// If the draft only promises to answer later, runs the pass once more with a
// stricter instruction. Usage of both runs is added up. If the retry fails (for
// example no time left), the first draft is kept: the user reviews it anyway.
async function retryHoldingReply<Output extends { draft: string }>(
  first: PassResult<Output>,
  retry: () => Promise<PassResult<Output>>,
): Promise<PassResult<Output>> {
  if (!isHoldingReply(first.output.draft)) {
    return first;
  }
  log("info", "draft.holding-reply-retry");
  let second: PassResult<Output>;
  try {
    second = await retry();
  } catch (error: unknown) {
    if (error instanceof DraftFailure && error.code !== "cancelled") {
      log("warn", "draft.holding-reply-retry-failed", { code: error.code });
      return first;
    }
    throw error;
  }
  return { ...second, usage: addUsage(first.usage, second.usage), reads: [...first.reads, ...second.reads] };
}

function isAutomaticReply(request: DraftRequest, chat: ChatConfig): boolean {
  return request.trigger === "mention" && chat.replyMode === "auto-reply";
}

async function draft(request: DraftRequest, options: DraftServiceOptions): Promise<DraftResponse> {
  const resolved = await resolveChat(request, options);
  const response = await answer(request, resolved, options);
  return isAutomaticReply(request, resolved.chat) ? { ...response, automaticReply: decideAutomaticReply(response, resolved.config.userDisplayName) } : response;
}

async function answer(request: DraftRequest, { chat, adapter, agentConfig, config }: ResolvedChat, options: DraftServiceOptions): Promise<DraftResponse> {
  const startedAt = performance.now();
  // The panel does not send images when they are off for the chat; the host does not rely on that.
  const quotedImages = chat.readImages ? checkQuotedImages(request.quotedImages ?? [], request.quotedMessages?.length ?? 0) : [];
  const attachments = readAttachments(request, chat, config.blockedNames);
  const context: DraftContext = {
    request, options, adapter, agentConfig, quotedImages, attachments, blockedNames: config.blockedNames,
    deadline: Date.now() + config.timeoutMilliseconds,
    promptContext: { userDisplayName: config.userDisplayName, chatLabel: chat.label, folderNames: [...chat.folders.map((folder) => folder.name), ...(attachments === null ? [] : [attachments.name])], attachedPaths: attachedPaths(attachments, chat), taskUpdates: chat.taskUpdates && config.userDisplayName !== null, imageQuotes: quotedImages.map(({ quote }) => quote), isAutomaticReply: isAutomaticReply(request, chat) },
  };

  if (chat.folders.length === 0 && attachments === null) {
    const generic = await retryHoldingReply(await runGenericPass(context, false), () => runGenericPass(context, true));
    return toResponse(request, adapter, generic.output, { usedFolder: false, reads: generic.reads, sources: [], note: null, usage: generic.usage, startedAt });
  }
  const folders = await validateFolders(chat.folders, options);
  const result = await retryHoldingReply(await runFolderPass(context, folders, false), () => runFolderPass(context, folders, true));
  return toResponse(request, adapter, result.output, {
    usedFolder: true,
    reads: result.reads,
    sources: verifiedSources(result.output.sources, result.reads),
    note: result.output.note,
    usage: result.usage,
    startedAt,
    unreadAttachments: unreadAttachments(attachments, chat, result.reads),
  });
}

function readAttachments(request: DraftRequest, chat: ChatConfig, blockedNames: readonly string[]): AttachedFolder | null {
  if (request.attachments === undefined || request.attachments.length === 0) {
    return null;
  }
  try {
    return { name: attachedFolderName(chat.folders.map((folder) => folder.name)), files: checkAttachments(request.attachments, blockedNames) };
  } catch (error: unknown) {
    throw error instanceof AttachmentError ? new DraftFailure("invalid-attachment", error.message) : error;
  }
}

// As the tools show them: with only one folder, paths have no folder name.
function attachedPaths(attachments: AttachedFolder | null, chat: ChatConfig): string[] {
  return (attachments?.files ?? []).map(({ name }) => (chat.folders.length === 0 ? name : `${attachments?.name}/${name}`));
}

function unreadAttachments(attachments: AttachedFolder | null, chat: ChatConfig, reads: readonly ReadRecord[]): string[] {
  const read = new Set(reads.map(({ path }) => path));
  return attachedPaths(attachments, chat).flatMap((path, index) => (read.has(path) ? [] : [attachments?.files[index]?.name ?? path]));
}

async function validateFolders(folders: readonly MappedFolder[], options: DraftServiceOptions): Promise<MappedFolder[]> {
  const validateFolder = options.validateFolder ?? validateMappedFolder;
  return Promise.all(folders.map(async ({ name, path }) => {
    try {
      return { name, path: await validateFolder(path) };
    } catch (error: unknown) {
      throw new DraftFailure("invalid-folder", `Folder "${name}": ${error instanceof FolderPolicyError ? error.message : "not usable."}`);
    }
  }));
}

export async function createDraft(request: DraftRequest, options: DraftServiceOptions): Promise<HostResponse> {
  try {
    return await draft(request, options);
  } catch (error: unknown) {
    if (error instanceof DraftFailure) {
      return { type: "error", requestId: request.requestId, code: error.code, message: error.message };
    }
    throw error;
  }
}
