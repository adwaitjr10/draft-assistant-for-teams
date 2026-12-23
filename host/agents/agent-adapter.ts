// One interface for every agent CLI. Adding an agent means one adapter file
// and a config entry; nothing else in the host changes.

import type { Usage } from "../../shared/message-types";
import type { AgentConfig } from "../config";
import type { DraftPrompt } from "../prompt";
import type { ProcessInvocation, ProcessResult } from "./process-runner";

// The host-owned MCP server for one chat's mapped folders. Its arguments are fixed by
// the host; the agent can only call its read-only tools.
export interface WorkspaceAccess {
  serverName: string;
  command: string;
  args: readonly string[];
  toolNames: readonly string[];
}

export interface AgentRunContext {
  config: AgentConfig;
  model: string;
  budgetUsd: number;
  prompt: DraftPrompt;
  outputJsonSchema: string;
  // null: no tools at all.
  workspace: WorkspaceAccess | null;
  // Empty per-request directory owned by the host. Never the user's folder,
  // so repo instruction files (CLAUDE.md, AGENTS.md, .kiro/) are not loaded.
  workingDirectory: string;
}

export interface AgentResult {
  // Validated by the caller against the expected schema.
  output: unknown;
  usage: Usage;
  // Tool calls that were not to the workspace server (must be zero).
  foreignToolCalls: number;
}

export class AgentOutputError extends Error {}

export interface AgentAdapter {
  readonly name: string;
  // How the output must be shaped; appended to the system prompt.
  outputInstructions(jsonSchema: string): string;
  // Writes any per-request files (for example an agent config) into the working directory.
  prepare(context: AgentRunContext): Promise<void>;
  buildInvocation(context: AgentRunContext): ProcessInvocation;
  parseResult(result: ProcessResult, context: AgentRunContext): AgentResult;
  // Removes anything the agent persisted outside the working directory.
  cleanUp(context: AgentRunContext, result: ProcessResult | null): Promise<void>;
}
