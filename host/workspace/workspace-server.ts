// Host-owned MCP server (stdio, no port). The agent CLI starts it with the
// arguments the host wrote: `--root <name>=<mapped folder>` (one or more) and
// `--audit-log <file>`; `--author <name>` adds the recent_work tool for that person's commits;
// `--attached <name>=<folder>` adds the files the user attached in the panel;
// `--blocked-name <name>` hides files and folders with that name;
// `--quoted-image <file>` adds view_quoted_image, also without any folder. The agent cannot change these. Logs go to stderr without file contents.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseArgs } from "node:util";
import { z } from "zod";
import { PathGuard, PathGuardError } from "./path-guard";
import { viewQuotedImage } from "./quoted-images";
import { recentWorkLimits } from "./recent-work";
import { quotedImageToolName, recentWorkToolName } from "./workspace-constants";
import { type ImageContent, WorkspaceTools, type WorkspaceRoot } from "./workspace-tools";

export { workspaceServerName, workspaceToolNames } from "./workspace-constants";

type ToolContent = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
type ToolResult = { content: ToolContent[]; isError?: boolean };

async function run(action: () => Promise<string | ImageContent>): Promise<ToolResult> {
  try {
    const result = await action();
    return { content: [typeof result === "string" ? { type: "text", text: result } : { type: "image", ...result }] };
  } catch (error: unknown) {
    const message = error instanceof PathGuardError ? error.message : "Tool failed.";
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

const readOnly = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };

function registerRecentWork(server: McpServer, tools: WorkspaceTools, author: string): void {
  server.registerTool(
    recentWorkToolName,
    {
      description: `Recent git commits by ${author} in all project folders, for a progress update. days: 1 is today, 2 is since yesterday. topic: optional words that must all appear in the repository name or commit message.`,
      inputSchema: { days: z.number().int().min(1).max(recentWorkLimits.maximumDays).default(7), topic: z.string().max(100).optional() },
      annotations: readOnly,
    },
    async ({ days, topic }) => run(() => tools.recentWork(author, days, topic ?? null)),
  );
}

function registerQuotedImages(server: McpServer, paths: readonly string[], auditLogPath: string | null): void {
  server.registerTool(
    quotedImageToolName,
    {
      description: `Look at an image from the quoted Teams message. number: 1 to ${paths.length}.`,
      inputSchema: { number: z.number().int().min(1).max(paths.length) },
      annotations: readOnly,
    },
    async ({ number }) => run(() => viewQuotedImage(paths, number, auditLogPath)),
  );
}

function registerSearchTools(server: McpServer, tools: WorkspaceTools): void {
  server.registerTool(
    "list_directory",
    {
      description: "List files and folders in a folder of the project. Paths are relative to the project root.",
      inputSchema: { path: z.string().default(".") },
      annotations: readOnly,
    },
    async ({ path }) => run(() => tools.listDirectory(path)),
  );
  server.registerTool(
    "glob",
    {
      description: "Find files by glob pattern, for example **/*.sql or migrations/*.ts. Returns relative paths.",
      inputSchema: { pattern: z.string(), path: z.string().default(".") },
      annotations: readOnly,
    },
    async ({ pattern, path }) => run(() => tools.glob(pattern, path)),
  );
  server.registerTool(
    "grep",
    {
      description: "Search file contents, including Word, Excel, PowerPoint and draw.io files (PDF only when attached), with a case-insensitive regular expression. Returns path:line: text. Optional fileGlob limits the files.",
      inputSchema: { pattern: z.string(), path: z.string().default("."), fileGlob: z.string().optional() },
      annotations: readOnly,
    },
    async ({ pattern, path, fileGlob }) => run(() => tools.grep(pattern, path, fileGlob)),
  );
}

function registerReadTools(server: McpServer, tools: WorkspaceTools): void {
  server.registerTool(
    "read_file",
    {
      description: "Read lines of a text, Word (.docx), Excel (.xlsx), PowerPoint (.pptx) or PDF file with line numbers (at most 400 lines per call). An Excel row is one line, with cells split by \" | \". A draw.io diagram is listed as boxes and arrows.",
      inputSchema: { path: z.string(), startLine: z.number().int().min(1).default(1), endLine: z.number().int().min(1).optional() },
      annotations: readOnly,
    },
    async ({ path, startLine, endLine }) => run(() => tools.readFile(path, startLine, endLine)),
  );
  server.registerTool(
    "view_image",
    {
      description: "Look at a PNG, JPEG or WebP image, for example an architecture diagram.",
      inputSchema: { path: z.string() },
      annotations: readOnly,
    },
    async ({ path }) => run(() => tools.viewImage(path)),
  );
}

interface ServerSetup {
  roots: readonly WorkspaceRoot[];
  quotedImages: readonly string[];
  author: string | null;
  auditLogPath: string | null;
}

export function createWorkspaceServer({ roots, quotedImages, author, auditLogPath }: ServerSetup): McpServer {
  const server = new McpServer({ name: "teams-draft-assistant-workspace", version: "0.1.0" });
  if (roots.length > 0) {
    const tools = new WorkspaceTools(roots, auditLogPath);
    registerSearchTools(server, tools);
    registerReadTools(server, tools);
    if (author !== null) {
      registerRecentWork(server, tools, author);
    }
  }
  if (quotedImages.length > 0) {
    registerQuotedImages(server, quotedImages, auditLogPath);
  }
  return server;
}

async function openRoot(argument: string, blockedNames: readonly string[]): Promise<WorkspaceRoot> {
  const separator = argument.indexOf("=");
  if (separator < 1) {
    throw new Error("--root and --attached must be <name>=<folder>");
  }
  return { name: argument.slice(0, separator), guard: await PathGuard.create(argument.slice(separator + 1), blockedNames) };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { root: { type: "string", multiple: true }, "audit-log": { type: "string" }, author: { type: "string" }, "quoted-image": { type: "string", multiple: true }, attached: { type: "string" }, "blocked-name": { type: "string", multiple: true } } });
  const blockedNames = values["blocked-name"] ?? [];
  const mapped = await Promise.all((values.root ?? []).map((root) => openRoot(root, blockedNames)));
  const roots = values.attached === undefined ? mapped : [...mapped, { ...(await openRoot(values.attached, blockedNames)), isAttached: true }];
  const quotedImages = values["quoted-image"] ?? [];
  if (roots.length === 0 && quotedImages.length === 0) {
    throw new Error("--root, --attached or --quoted-image is required");
  }
  const server = createWorkspaceServer({ roots, quotedImages, author: values.author ?? null, auditLogPath: values["audit-log"] ?? null });
  await server.connect(new StdioServerTransport());
}

if (["--root", "--attached", "--quoted-image"].some((argument) => process.argv.includes(argument))) {
  main().catch((error: unknown) => {
    process.stderr.write(`workspace server failed: ${error instanceof Error ? error.name : "unknown"}\n`);
    process.exit(1);
  });
}
