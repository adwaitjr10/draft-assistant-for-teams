// Kiro CLI in headless mode with the v3 engine. Verified on 3.8.2:
// a workspace-local agent with no built-in tools and
// chat.disableInheritingDefaultResources loads only "settings" and "agents"
// (no skills, steering or AGENTS.md) in an empty directory. Sessions are saved
// per directory, so the adapter deletes them.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { extractJsonObject } from "../draft-output";
import { AgentOutputError, type AgentAdapter, type AgentResult, type AgentRunContext } from "./agent-adapter";
import { minimalEnvironment, runProcess, type ProcessInvocation, type ProcessResult } from "./process-runner";

export const kiroAgentName = "teams-draft-assistant";

const runFinishedSchema = z.object({
  type: z.literal("runFinished"),
  data: z.object({ status: z.string(), finalText: z.string().optional() }).loose(),
});
const runStartedSchema = z.object({
  type: z.literal("runStarted"),
  data: z.object({ engine: z.string().optional() }).loose(),
});
const meteringSchema = z.object({
  type: z.literal("metadata"),
  data: z.object({ meteringUsage: z.array(z.object({ value: z.number() }).loose()) }).loose(),
});
const toolCallSchema = z.object({
  type: z.literal("sessionUpdate"),
  data: z.object({
    update: z.object({
      sessionUpdate: z.literal("tool_call"),
      title: z.string().optional(),
      rawInput: z.object({ id: z.string().optional(), tool_id: z.string().optional() }).loose().optional(),
      _meta: z.object({ kiro: z.object({ serverName: z.string().optional() }).loose().optional() }).loose().optional(),
    }).loose(),
  }).loose(),
});

export interface KiroToolCall {
  title: string;
  serverName: string | null;
  // For the built-in "Tool Load" and "Tool Call" dispatch steps: the target tool,
  // e.g. tool::project_files::read_file.
  loadedToolId: string | null;
}
const sessionIdSchema = z.object({ data: z.object({ sessionId: z.string().min(1) }).loose() }).loose();

export interface KiroEvents {
  engine: string | null;
  sessionId: string | null;
  status: string | null;
  finalText: string | null;
  credits: number | null;
  toolCalls: KiroToolCall[];
}

function parseJsonLine(line: string): unknown {
  if (line.trim() === "") {
    return undefined;
  }
  try {
    return JSON.parse(line) as unknown;
  } catch {
    return undefined;
  }
}

export function readKiroEvents(stdout: string): KiroEvents {
  const events: KiroEvents = { engine: null, sessionId: null, status: null, finalText: null, credits: null, toolCalls: [] };
  for (const line of stdout.split("\n")) {
    const value = parseJsonLine(line);
    if (value === undefined) {
      continue;
    }
    // The session ID appears on most events, so it is known even if the run is killed.
    const session = sessionIdSchema.safeParse(value);
    if (session.success) {
      events.sessionId = session.data.data.sessionId;
    }
    const started = runStartedSchema.safeParse(value);
    if (started.success) {
      events.engine = started.data.data.engine ?? null;
    }
    const finished = runFinishedSchema.safeParse(value);
    if (finished.success) {
      events.status = finished.data.data.status;
      events.finalText = finished.data.data.finalText ?? null;
    }
    const metering = meteringSchema.safeParse(value);
    if (metering.success) {
      events.credits = metering.data.data.meteringUsage.reduce((total, entry) => total + entry.value, 0);
    }
    const toolCall = toolCallSchema.safeParse(value);
    if (toolCall.success) {
      const update = toolCall.data.data.update;
      events.toolCalls.push({ title: update.title ?? "", serverName: update._meta?.kiro?.serverName ?? null, loadedToolId: update.rawInput?.id ?? update.rawInput?.tool_id ?? null });
    }
  }
  return events;
}

// Kiro v3 loads MCP tools on demand ("Tool Load") and may call them directly
// ("@server/tool") or through its generic dispatcher ("Tool Call").
// Allowed: any of these aimed at a tool of our workspace server. Anything else counts as foreign.
export function countForeignToolCalls(calls: readonly KiroToolCall[], context: AgentRunContext): number {
  return foreignToolCalls(calls, context).length;
}

export function foreignToolCalls(calls: readonly KiroToolCall[], context: AgentRunContext): KiroToolCall[] {
  const workspace = context.workspace;
  if (workspace === null) {
    return [...calls];
  }
  const allowedLoads = new Set(workspace.toolNames.map((tool) => `tool::${workspace.serverName}::${tool}`));
  const allowedTitles = new Set(workspace.toolNames.map((tool) => `@${workspace.serverName}/${tool}`));
  return calls.filter((call) => {
    const isOurCall = call.serverName === workspace.serverName && allowedTitles.has(call.title);
    const isDispatch = call.title === "Tool Load" || call.title === "Tool Call";
    const isOurLoad = isDispatch && call.loadedToolId !== null && allowedLoads.has(call.loadedToolId);
    return !isOurCall && !isOurLoad;
  });
}

export const deniedCapabilities = ["shell", "write", "web", "subagent"] as const;

export function kiroAgentConfig(context: AgentRunContext): Record<string, unknown> {
  const workspace = context.workspace;
  return {
    name: kiroAgentName,
    description: "Drafts short Teams replies.",
    prompt: context.prompt.systemPrompt,
    tools: workspace === null ? [] : [`@${workspace.serverName}`],
    // With a workspace, "@builtin" cannot be excluded: it also removes the Tool Load
    // step that v3 needs to load MCP tools. "tools" still allows only our server,
    // --trust-tools trusts only it, and countForeignToolCalls rejects anything else.
    excludedTools: workspace === null ? ["@builtin", "@mcp"] : [],
    resources: [],
    // Documented hard block: denied capabilities are removed from the agent entirely,
    // so even the Tool Load step cannot reach shell, write, web or sub-agents.
    permissions: { rules: deniedCapabilities.map((capability) => ({ capability, effect: "deny" })) },
    mcpServers: workspace === null ? {} : { [workspace.serverName]: { command: workspace.command, args: workspace.args, env: {} } },
    includeMcpJson: false,
    includePowers: false,
    model: context.model,
  };
}

export function kiroArguments(context: AgentRunContext): string[] {
  const workspace = context.workspace;
  return [
    "chat",
    "--v3",
    "--no-interactive",
    "--trust-workspace",
    "--agent", kiroAgentName,
    workspace === null ? "--trust-tools=" : `--trust-tools=@${workspace.serverName}`,
    ...(workspace === null ? [] : ["--require-mcp-startup"]),
    "--output-format", "stream-json",
  ];
}

export const kiroAdapter: AgentAdapter = {
  name: "kiro",

  outputInstructions(jsonSchema: string): string {
    return `Reply with one JSON object only, no prose and no code fences around it, matching this JSON schema:\n${jsonSchema}`;
  },

  async prepare(context: AgentRunContext): Promise<void> {
    const kiroDirectory = join(context.workingDirectory, ".kiro");
    await mkdir(join(kiroDirectory, "agents"), { recursive: true, mode: 0o700 });
    await mkdir(join(kiroDirectory, "settings"), { recursive: true, mode: 0o700 });
    await writeFile(join(kiroDirectory, "agents", `${kiroAgentName}.json`), JSON.stringify(kiroAgentConfig(context), null, 2), { mode: 0o600 });
    await writeFile(
      join(kiroDirectory, "settings", "cli.json"),
      JSON.stringify({ "chat.disableInheritingDefaultResources": true, "mcp.noInteractiveTimeout": 20_000 }),
      { mode: 0o600 },
    );
  },

  buildInvocation(context: AgentRunContext): ProcessInvocation {
    return {
      binary: context.config.binary,
      args: kiroArguments(context),
      stdin: context.prompt.userPrompt,
      cwd: context.workingDirectory,
      environment: minimalEnvironment(),
    };
  },

  parseResult(result: ProcessResult, context: AgentRunContext): AgentResult {
    const events = readKiroEvents(result.stdout);
    if (events.engine !== "v3") {
      throw new AgentOutputError(`Kiro ran engine ${events.engine ?? "unknown"}, expected v3.`);
    }
    const foreign = foreignToolCalls(events.toolCalls, context);
    if (foreign.length > 0) {
      const names = foreign.map((call) => call.loadedToolId ?? call.title).slice(0, 3).join(", ");
      throw new AgentOutputError(`Kiro tried a tool that is not allowed (${names}), so the draft was discarded. Try again, or use Claude for this chat.`);
    }
    if (events.status !== "success" || events.finalText === null) {
      throw new AgentOutputError(`Kiro finished with status ${events.status ?? "unknown"}.`);
    }
    return {
      output: extractJsonObject(events.finalText),
      foreignToolCalls: 0,
      usage: { inputTokens: null, outputTokens: null, costUsd: null, credits: events.credits },
    };
  },

  async cleanUp(context: AgentRunContext, result: ProcessResult | null): Promise<void> {
    const sessionId = result === null ? null : readKiroEvents(result.stdout).sessionId;
    if (sessionId === null) {
      return;
    }
    await runProcess(
      {
        binary: context.config.binary,
        args: ["chat", "--v3", "--delete-session", sessionId],
        stdin: "",
        cwd: context.workingDirectory,
        environment: minimalEnvironment(),
      },
      { timeoutMilliseconds: 15_000, signal: new AbortController().signal },
    );
  },
};
