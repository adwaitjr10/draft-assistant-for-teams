import { describe, expect, it } from "vitest";
import type { AgentRunContext } from "../host/agents/agent-adapter";
import { countForeignToolCalls, kiroAdapter, kiroAgentConfig, kiroArguments, readKiroEvents } from "../host/agents/kiro-adapter";
import type { ProcessResult } from "../host/agents/process-runner";

const draftJson = JSON.stringify({ intent: "clarify", language: "hinglish", draft: "Kaunsi meeting?", confidence: 0.7 });

function stream(engine: string, finalText: string, extra: object[] = []): string {
  return [
    { type: "runStarted", data: { payloadSchema: "acp", engine } },
    { type: "sessionUpdate", data: { sessionId: "sess_1", update: { sessionUpdate: "agent_message_chunk" } } },
    ...extra,
    { type: "metadata", data: { sessionId: "sess_1", meteringUsage: [{ value: 0.004 }] } },
    { type: "runFinished", data: { sessionId: "sess_1", status: "success", finalText } },
  ].map((event) => JSON.stringify(event)).join("\n");
}

function toolCall(title: string, options: { id?: string; toolId?: string; serverName?: string } = {}): object {
  const rawInput = { ...(options.id === undefined ? {} : { id: options.id }), ...(options.toolId === undefined ? {} : { tool_id: options.toolId, arguments: {} }) };
  return {
    type: "sessionUpdate",
    data: { sessionId: "sess_1", update: { sessionUpdate: "tool_call", title, rawInput, _meta: { kiro: options.serverName === undefined ? {} : { serverName: options.serverName } } } },
  };
}

function processResult(stdout: string): ProcessResult {
  return { exitCode: 0, signal: null, stdout, stderrLength: 0, timedOut: false, cancelled: false, outputTruncated: false };
}

const noTools: AgentRunContext = {
  config: { binary: "/bin/false", model: "claude-haiku-5.5", codebaseModel: null, maximumBudgetUsd: 0.1, maximumCodebaseBudgetUsd: 0.5, verified: null },
  model: "claude-haiku-5.5",
  budgetUsd: 0.1,
  outputJsonSchema: "{}",
  workspace: null,
  workingDirectory: "/tmp",
  prompt: { systemPrompt: "system", userPrompt: "user" },
};
const withWorkspace: AgentRunContext = {
  ...noTools,
  workspace: { serverName: "project_files", command: "/node", args: ["server.mjs", "--root", "/p"], toolNames: ["read_file", "grep"] },
};

describe("kiro adapter", () => {
  it("parses the final JSON, even inside a code fence", () => {
    const result = kiroAdapter.parseResult(processResult(stream("v3", `\`\`\`json\n${draftJson}\n\`\`\``)), noTools);
    expect(result.output).toMatchObject({ draft: "Kaunsi meeting?" });
    expect(result.usage.credits).toBeCloseTo(0.004);
  });

  it("rejects runs on the v2 engine, which ignores our isolation settings", () => {
    expect(() => kiroAdapter.parseResult(processResult(stream("v2", draftJson)), noTools)).toThrow(/v3/);
  });

  it("rejects any tool call when no tools are allowed", () => {
    expect(() => kiroAdapter.parseResult(processResult(stream("v3", draftJson, [toolCall("@project_files/read_file", { serverName: "project_files" })])), noTools)).toThrow(/not allowed/);
  });

  it("allows loading and calling only our workspace tools", () => {
    const ours = [
      toolCall("Tool Load", { id: "tool::project_files::read_file" }),
      toolCall("@project_files/read_file", { serverName: "project_files" }),
      toolCall("Tool Call", { toolId: "tool::project_files::grep" }),
    ];
    expect(kiroAdapter.parseResult(processResult(stream("v3", draftJson, ours)), withWorkspace).foreignToolCalls).toBe(0);
    const calls = readKiroEvents(stream("v3", draftJson, [
      toolCall("Tool Load", { id: "tool::shell::execute" }),
      toolCall("@Neon/run_sql", { serverName: "Neon" }),
      toolCall("@project_files/write_file", { serverName: "project_files" }),
      toolCall("shell"),
      toolCall("Tool Call", { toolId: "tool::shell::execute" }),
      toolCall("Tool Call"),
    ])).toolCalls;
    expect(countForeignToolCalls(calls, withWorkspace)).toBe(6);
  });

  it("finds the session ID even if the run was killed before finishing", () => {
    const partial = stream("v3", draftJson).split("\n").slice(0, 2).join("\n");
    expect(readKiroEvents(partial).sessionId).toBe("sess_1");
  });

  it("generates an agent with no tools, MCP, resources or powers when no folder is used", () => {
    expect(kiroAgentConfig(noTools)).toMatchObject({ tools: [], excludedTools: ["@builtin", "@mcp"], resources: [], mcpServers: {}, includeMcpJson: false, includePowers: false });
    expect(kiroArguments(noTools)).toEqual(expect.arrayContaining(["--v3", "--no-interactive", "--trust-tools="]));
    expect(kiroArguments(noTools).join(" ")).not.toMatch(/trust-all-tools|-a\b/);
  });

  it("allows and trusts only our MCP server when a folder is used", () => {
    expect(kiroAgentConfig(withWorkspace)).toMatchObject({ tools: ["@project_files"], resources: [], includeMcpJson: false, mcpServers: { project_files: { command: "/node" } } });
    expect(kiroArguments(withWorkspace)).toEqual(expect.arrayContaining(["--trust-tools=@project_files", "--require-mcp-startup"]));
  });
});
