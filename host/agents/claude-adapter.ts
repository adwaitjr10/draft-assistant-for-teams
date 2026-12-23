// Claude Code in headless mode. Verified on 2.1.355:
// --tools "" + --strict-mcp-config gives no built-in tools and only our MCP
// server; project and global CLAUDE.md are not loaded with --restricted and
// --system-prompt in an empty working directory.

import { z } from "zod";
import { AgentOutputError, type AgentAdapter, type AgentResult, type AgentRunContext } from "./agent-adapter";
import { minimalEnvironment, type ProcessInvocation, type ProcessResult } from "./process-runner";

const claudeResultSchema = z
  .object({
    type: z.literal("result"),
    subtype: z.string(),
    is_error: z.boolean(),
    structured_output: z.unknown().optional(),
    total_cost_usd: z.number().optional(),
    usage: z.object({ input_tokens: z.number().optional(), output_tokens: z.number().optional() }).partial().optional(),
  })
  .loose();

export function claudeToolName(serverName: string, toolName: string): string {
  return `mcp__${serverName}__${toolName}`;
}

function workspaceArguments(context: AgentRunContext): string[] {
  const workspace = context.workspace;
  if (workspace === null) {
    return [];
  }
  const mcpConfig = { mcpServers: { [workspace.serverName]: { type: "stdio", command: workspace.command, args: workspace.args, env: {} } } };
  return [
    "--mcp-config", JSON.stringify(mcpConfig),
    "--allowedTools", workspace.toolNames.map((tool) => claudeToolName(workspace.serverName, tool)).join(","),
  ];
}

export function claudeArguments(context: AgentRunContext): string[] {
  return [
    "-p",
    "--model", context.model,
    "--output-format", "json",
    "--json-schema", context.outputJsonSchema,
    "--tools", "",
    "--strict-mcp-config",
    ...workspaceArguments(context),
    "--restricted",
    "--permission-prompts", "none",
    "--no-session-persistence",
    "--disable-slash-commands",
    "--max-budget-usd", String(context.budgetUsd),
    "--system-prompt", context.prompt.systemPrompt,
  ];
}

export const claudeAdapter: AgentAdapter = {
  name: "claude",

  outputInstructions(): string {
    return "Return the result in the required JSON schema.";
  },

  async prepare(): Promise<void> {
    // Nothing to write; everything is passed as arguments.
  },

  buildInvocation(context: AgentRunContext): ProcessInvocation {
    return {
      binary: context.config.binary,
      args: claudeArguments(context),
      stdin: context.prompt.userPrompt,
      cwd: context.workingDirectory,
      environment: minimalEnvironment(),
    };
  },

  parseResult(result: ProcessResult): AgentResult {
    const parsed = claudeResultSchema.safeParse(JSON.parse(result.stdout));
    if (!parsed.success || parsed.data.is_error || parsed.data.subtype !== "success") {
      throw new AgentOutputError(`Claude returned ${parsed.success ? parsed.data.subtype : "unreadable output"}.`);
    }
    return {
      output: parsed.data.structured_output,
      // Built-in tools are absent (--tools ""); only allowed MCP tools can run.
      foreignToolCalls: 0,
      usage: {
        inputTokens: parsed.data.usage?.input_tokens ?? null,
        outputTokens: parsed.data.usage?.output_tokens ?? null,
        costUsd: parsed.data.total_cost_usd ?? null,
        credits: null,
      },
    };
  },

  async cleanUp(): Promise<void> {
    // --no-session-persistence: nothing saved.
  },
};
