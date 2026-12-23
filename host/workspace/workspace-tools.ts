// Read-only tools over the project folders of one chat. Every path goes through PathGuard.
// Each read is recorded so the host can check the sources an agent cites.

import { appendFile, open, opendir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { FileState } from "../../shared/message-types";
import { diagramTextLines, isDiagramFile } from "./diagram-text";
import { FileStates } from "./file-state";
import { imageType } from "./image-type";
import { isOfficeFile, officeTextLines } from "./office-text";
import { formatCommits, matchesTopic, readRecentWork, recentWorkLimits } from "./recent-work";
import { type PathGuard, PathGuardError, redactFileLines, skippedDirectoryNames } from "./path-guard";
import { isPdfFile, pdfTextLines } from "./pdf-text";

export const limits = {
  maximumFileBytes: 1024 * 1024,
  maximumOfficeFileBytes: 10 * 1024 * 1024,
  maximumImageBytes: 3 * 1024 * 1024,
  maximumLinesPerRead: 400,
  maximumLineLength: 400,
  // Spreadsheet rows hold many short cells.
  maximumRowLength: 1_500,
  maximumWalkEntries: 80_000,
  maximumResults: 200,
  // So one file full of matches cannot hide the others.
  maximumMatchesPerFile: 30,
  maximumListedFiles: 10,
  parallelFiles: 16,
  maximumPatternLength: 300,
  binaryProbeBytes: 8_000,
};

export interface ReadRecord {
  path: string;
  startLine: number;
  endLine: number;
  state?: FileState;
  // Not a file of the project, so never a source.
  isQuotedImage?: boolean;
}

export interface ImageContent {
  data: string;
  mimeType: string;
}

// One mapped folder. With several folders, paths start with the folder's name.
export interface WorkspaceRoot {
  name: string;
  guard: PathGuard;
  // Files the user attached for this draft.
  isAttached?: boolean;
}

interface Location {
  root: WorkspaceRoot;
  absolutePath: string;
  // As the agent sees it, for example "code/src/index.ts".
  displayPath: string;
}

export class WorkspaceTools {
  private readonly documents = new Map<string, string[] | null>();
  private readonly fileStates = new FileStates();

  constructor(private readonly roots: readonly WorkspaceRoot[], private readonly auditLogPath: string | null) {}

  // Records lines of a file as read and returns the file's state.
  private async recordFile({ root, absolutePath, displayPath }: Location, startLine: number, endLine: number): Promise<FileState | null> {
    const state = await this.fileStates.read(absolutePath, root.guard.root);
    await this.record({ path: displayPath, startLine, endLine, ...(state === null ? {} : { state }) });
    return state;
  }

  private async record(entry: ReadRecord): Promise<void> {
    if (this.auditLogPath !== null) {
      await appendFile(this.auditLogPath, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
    }
  }

  private displayPath(root: WorkspaceRoot, relativePath: string): string {
    if (this.roots.length === 1) {
      return relativePath;
    }
    return relativePath === "." ? root.name : `${root.name}/${relativePath}`;
  }

  private isTop(path: string): boolean {
    return this.roots.length > 1 && /^(\.?\/?)$/.test(path);
  }

  private async locate(path: string): Promise<Location> {
    let root = this.roots[0];
    let inner = path;
    if (this.roots.length > 1) {
      const [name = "", ...rest] = path.replace(/^\.\//, "").split("/");
      root = this.roots.find((candidate) => candidate.name === name);
      inner = rest.join("/");
      if (inner.startsWith("/")) {
        throw new PathGuardError("Path is outside the project folder.");
      }
    }
    if (root === undefined) {
      throw new PathGuardError(`Path is outside the project folders. Start it with one of: ${this.roots.map((candidate) => `${candidate.name}/`).join(", ")}`);
    }
    const resolved = await root.guard.resolve(inner === "" ? "." : inner);
    return { root, absolutePath: resolved.absolutePath, displayPath: this.displayPath(root, resolved.relativePath) };
  }

  // Lines of a text, Word, Excel, PowerPoint, PDF or draw.io file; null if it is too large or not readable as text.
  private async readLines(absolutePath: string): Promise<string[] | null> {
    if (!isOfficeFile(absolutePath) && !isDiagramFile(absolutePath) && !isPdfFile(absolutePath)) {
      return readTextLines(absolutePath);
    }
    const known = this.documents.get(absolutePath);
    if (known !== undefined) {
      return known;
    }
    const { size } = await stat(absolutePath);
    const lines = size > limits.maximumOfficeFileBytes ? null : await toDocumentLines(absolutePath, await readFile(absolutePath));
    this.documents.set(absolutePath, lines);
    return lines;
  }

  async listDirectory(path: string): Promise<string> {
    if (this.isTop(path)) {
      return this.roots.map((root) => `${root.name}/`).join("\n");
    }
    const { root, absolutePath } = await this.locate(path);
    if (!(await stat(absolutePath)).isDirectory()) {
      throw new PathGuardError("Not a folder.");
    }
    const lines: string[] = [];
    const directory = await opendir(absolutePath);
    for await (const entry of directory) {
      if (root.guard.isBlocked(root.guard.toRelative(join(absolutePath, entry.name)))) {
        continue;
      }
      lines.push(entry.isDirectory() ? `${entry.name}/` : entry.name);
      if (lines.length >= limits.maximumResults) {
        lines.push("… more entries not shown");
        break;
      }
    }
    return lines.sort().join("\n") || "(empty folder)";
  }

  async readFile(path: string, startLine = 1, endLine?: number): Promise<string> {
    const location = await this.locate(path);
    const { absolutePath, displayPath } = location;
    const details = await stat(absolutePath);
    if (!details.isFile()) {
      throw new PathGuardError("Not a file.");
    }
    const allLines = await this.readLines(absolutePath);
    if (allLines === null) {
      throw new PathGuardError("File is too large or not readable as text.");
    }
    const first = Math.max(1, Math.floor(startLine));
    const last = Math.min(allLines.length, Math.floor(endLine ?? first + limits.maximumLinesPerRead - 1), first + limits.maximumLinesPerRead - 1);
    if (first > allLines.length) {
      return `(file has ${allLines.length} lines)`;
    }
    const state = await this.recordFile(location, first, last);
    const numbered = redactFileLines(allLines).slice(first - 1, last).map((line, index) => `${first + index}: ${clipLine(line, absolutePath)}`);
    const more = last < allLines.length ? `\n… ${allLines.length - last} more lines (use startLine ${last + 1})` : "";
    return `${displayPath} lines ${first}-${last} of ${allLines.length}${state === null ? "" : `\n(${stateText[state]})`}\n${numbered.join("\n")}${more}`;
  }

  // The picture itself. Text in it cannot be redacted, so only the path guard protects it.
  async viewImage(path: string): Promise<ImageContent> {
    const location = await this.locate(path);
    const { absolutePath } = location;
    const details = await stat(absolutePath);
    if (!details.isFile()) {
      throw new PathGuardError("Not a file.");
    }
    if (details.size > limits.maximumImageBytes) {
      throw new PathGuardError("Image is too large to view.");
    }
    const content = await readFile(absolutePath);
    const mimeType = imageType(content);
    if (mimeType === null) {
      throw new PathGuardError("Not a PNG, JPEG or WebP image.");
    }
    await this.recordFile(location, 1, 1);
    return { data: content.toString("base64"), mimeType };
  }

  // The user's own commits, newest first, grouped by repository.
  async recentWork(author: string, days: number, topic: string | null): Promise<string> {
    const now = new Date();
    const { commits, unreadableRepositories } = await readRecentWork(this.roots.map((root) => root.guard.root), author, days, now);
    const matching = topic === null ? commits : commits.filter((commit) => matchesTopic(commit, topic));
    const shown = matching.slice(0, recentWorkLimits.maximumCommits);
    const blocks = formatCommits(shown);
    for (const { path, lines } of blocks) {
      await this.record({ path, startLine: 1, endLine: lines.length });
    }
    return [
      `Today: ${now.toLocaleDateString("en-CA")}. Commits by ${author}, last ${days} day(s): ${matching.length}${topic === null ? "" : ` about "${topic}" (${commits.length} in total)`}.`,
      ...(matching.length > shown.length ? [`Only the newest ${shown.length} are shown.`] : []),
      ...(unreadableRepositories.length > 0 ? [`Could not read: ${unreadableRepositories.join(", ")}`] : []),
      ...blocks.flatMap(({ path, lines }) => [`== ${path}`, ...lines.map((line, index) => `${index + 1}: ${line}`)]),
    ].join("\n");
  }

  async glob(pattern: string, path = "."): Promise<string> {
    const matcher = globToRegExp(checkPattern(pattern));
    const matches: string[] = [];
    const isMatch = (location: Location, relativePath: string): Promise<true | null> =>
      Promise.resolve(matcher.test(relativePath) || matcher.test(location.displayPath) ? true : null);
    const notices = await this.walkAll(path, isMatch, (location, _match, room) => {
      matches.push(location.displayPath);
      return Promise.resolve(room - 1);
    });
    return withNotices(notices, matches.sort().join("\n"), "(no files match)");
  }

  async grep(pattern: string, path = ".", fileGlob?: string): Promise<string> {
    const expression = toExpression(pattern);
    const fileMatcher = fileGlob === undefined ? null : globToRegExp(checkPattern(fileGlob));
    const results: string[] = [];
    const tooLarge: string[] = [];
    const states = new Map<string, FileState>();
    const findHits = async (location: Location, relativePath: string): Promise<FileHits | null> => {
      if (fileMatcher !== null && !fileMatcher.test(relativePath) && !fileMatcher.test(location.displayPath)) {
        return null;
      }
      return this.searchFile(location, expression, tooLarge);
    };
    const notices = await this.walkAll(path, findHits, async (location, found, room) => {
      const { lines, shownCount, state } = await this.showHits(location, found, room);
      results.push(...lines);
      if (state !== null) {
        states.set(location.displayPath, state);
      }
      return room - shownCount;
    });
    return withNotices([...notices, ...searchNotices(tooLarge, states)], results.join("\n"), "(no matches)");
  }

  private async searchFile({ root, absolutePath, displayPath }: Location, expression: RegExp, tooLarge: string[]): Promise<FileHits | null> {
    // Reading every PDF of a large folder is too slow for a search; read_file still opens them.
    if (isPdfFile(absolutePath) && root.isAttached !== true) {
      return null;
    }
    const lines = await this.readLines(absolutePath);
    if (lines === null) {
      if (await isLargeText(absolutePath)) {
        tooLarge.push(displayPath);
      }
      return null;
    }
    const allHits = lines.flatMap((line, index) => (expression.test(line) ? [index] : []));
    return allHits.length === 0 ? null : { lines, allHits };
  }

  // Grep hits show file content, so they count as reads for source checking.
  private async showHits(location: Location, { lines, allHits }: FileHits, room: number): Promise<{ lines: string[]; shownCount: number; state: FileState | null }> {
    const { absolutePath, displayPath } = location;
    const hits = allHits.slice(0, Math.min(room, limits.maximumMatchesPerFile));
    const redactedLines = redactFileLines(lines);
    const shown: string[] = [];
    let state: FileState | null = null;
    for (const index of hits) {
      shown.push(`${displayPath}:${index + 1}: ${clipLine((redactedLines[index] ?? "").trim(), absolutePath)}`);
      state = await this.recordFile(location, index + 1, index + 1);
    }
    if (allHits.length > hits.length) {
      shown.push(`${displayPath}: … ${allHits.length - hits.length} more matches in this file (use read_file or a narrower pattern)`);
    }
    return { lines: shown, shownCount: hits.length, state };
  }

  // Each folder gets an equal share of the results, so a large one cannot hide the others.
  // Returns what was left out.
  private async walkAll<Found>(path: string, find: Find<Found>, visit: Visit<Found>): Promise<string[]> {
    const notices: string[] = [];
    const starts = this.isTop(path) ? await Promise.all(this.roots.map((root) => this.locate(root.name))) : [await this.locate(path)];
    for (const start of starts) {
      const end = await this.walk(start, Math.floor(limits.maximumResults / starts.length), find, visit);
      if (end !== "complete") {
        notices.push(`Search in ${start.displayPath} stopped early (${end === "results-full" ? "too many results" : "too many files"}): there may be more. Use a narrower pattern, path or fileGlob.`);
      }
    }
    return notices;
  }

  // Walks without following symlinks; skips blocked and noisy folders. Files of a
  // folder are examined in parallel, but results are taken in order.
  private async walk<Found>({ root, absolutePath }: Location, maximumResults: number, find: Find<Found>, visit: Visit<Found>): Promise<WalkEnd> {
    const queue: string[] = [absolutePath];
    let room = maximumResults;
    let seen = 0;
    while (queue.length > 0) {
      const current = queue.shift();
      if (current === undefined) {
        break;
      }
      const { files, folders, entryCount } = await this.listEntries(root, current, limits.maximumWalkEntries - seen);
      seen += entryCount;
      queue.push(...folders);
      room = await examineFiles(files, room, find, visit);
      if (room <= 0) {
        return "results-full";
      }
      if (seen > limits.maximumWalkEntries) {
        return "too-many-files";
      }
    }
    return "complete";
  }

  // Entries beyond the limit are counted but left out.
  private async listEntries(root: WorkspaceRoot, folder: string, limit: number): Promise<{ files: WalkedFile[]; folders: string[]; entryCount: number }> {
    const files: WalkedFile[] = [];
    const folders: string[] = [];
    let entryCount = 0;
    for await (const entry of await opendir(folder)) {
      entryCount += 1;
      const entryPath = join(folder, entry.name);
      const relativePath = root.guard.toRelative(entryPath);
      if (entryCount > limit || root.guard.isBlocked(relativePath) || entry.isSymbolicLink()) {
        continue;
      }
      if (entry.isDirectory()) {
        if (!skippedDirectoryNames.has(entry.name) && !entry.name.startsWith(".venv")) {
          folders.push(entryPath);
        }
      } else if (entry.isFile()) {
        files.push({ location: { root, absolutePath: entryPath, displayPath: this.displayPath(root, relativePath) }, relativePath });
      }
    }
    return { files, folders, entryCount };
  }
}

interface WalkedFile {
  location: Location;
  relativePath: string;
}

// Returns how many more results fit.
async function examineFiles<Found>(files: readonly WalkedFile[], maximumResults: number, find: Find<Found>, visit: Visit<Found>): Promise<number> {
  let room = maximumResults;
  for (let start = 0; start < files.length && room > 0; start += limits.parallelFiles) {
    const batch = files.slice(start, start + limits.parallelFiles);
    const found = await Promise.all(batch.map(({ location, relativePath }) => find(location, relativePath)));
    for (const [index, { location }] of batch.entries()) {
      const result = found[index] ?? null;
      if (result !== null && room > 0) {
        room = await visit(location, result, room);
      }
    }
  }
  return room;
}

function toExpression(pattern: string): RegExp {
  const checkedPattern = checkPattern(pattern);
  try {
    return new RegExp(checkedPattern, "i");
  } catch {
    throw new PathGuardError("Invalid regular expression.");
  }
}

function searchNotices(tooLarge: readonly string[], states: ReadonlyMap<string, FileState>): string[] {
  const notices = tooLarge.length > 0 ? [`Not searched, too large: ${listFiles(tooLarge)}.`] : [];
  for (const state of ["unmerged", "plan"] as const) {
    const files = [...states].filter(([, value]) => value === state).map(([file]) => file);
    if (files.length > 0) {
      notices.push(`${stateText[state]}: ${listFiles(files)}.`);
    }
  }
  return notices;
}

type WalkEnd = "complete" | "results-full" | "too-many-files";

const stateText: Readonly<Record<FileState, string>> = {
  unmerged: "Not in the main branch yet, so users may not have it",
  plan: "Planning document, may describe something that is not built",
};

function listFiles(files: readonly string[]): string {
  const more = files.length - limits.maximumListedFiles;
  return `${files.slice(0, limits.maximumListedFiles).join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
}

// Notices come first, so the agent cannot miss that a search was incomplete.
function withNotices(notices: readonly string[], results: string, emptyText: string): string {
  return [...notices.map((notice) => `[!] ${notice}`), results || emptyText].join("\n");
}

interface FileHits {
  lines: string[];
  allHits: number[];
}

// Examines one file; null if it holds nothing of interest.
type Find<Found> = (location: Location, relativePath: string) => Promise<Found | null>;
// Takes the results of one file and returns how many more results fit.
type Visit<Found> = (location: Location, found: Found, room: number) => Promise<number>;

async function toDocumentLines(path: string, content: Buffer): Promise<string[] | null> {
  if (isPdfFile(path)) {
    return pdfTextLines(content);
  }
  return isDiagramFile(path) ? diagramTextLines(content) : officeTextLines(content);
}

function checkPattern(pattern: string): string {
  if (pattern.length === 0 || pattern.length > limits.maximumPatternLength) {
    throw new PathGuardError("Pattern is empty or too long.");
  }
  return pattern;
}

function clipLine(line: string, path: string): string {
  const maximum = /\.xlsx$/i.test(path) ? limits.maximumRowLength : limits.maximumLineLength;
  return line.length > maximum ? `${line.slice(0, maximum)}…` : line;
}

async function readTextLines(absolutePath: string): Promise<string[] | null> {
  const handle = await open(absolutePath, "r");
  try {
    const { size } = await handle.stat();
    if (size > limits.maximumFileBytes) {
      return null;
    }
    const content = await handle.readFile();
    return content.subarray(0, limits.binaryProbeBytes).includes(0) ? null : content.toString("utf8").split("\n");
  } finally {
    await handle.close();
  }
}

async function isLargeText(absolutePath: string): Promise<boolean> {
  const handle = await open(absolutePath, "r");
  try {
    if ((await handle.stat()).size <= limits.maximumFileBytes) {
      return false;
    }
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(limits.binaryProbeBytes), 0, limits.binaryProbeBytes, 0);
    return !buffer.subarray(0, bytesRead).includes(0);
  } finally {
    await handle.close();
  }
}

// Supports **, *, ?, and {a,b}. A pattern without "/" matches the file name anywhere.
export function globToRegExp(pattern: string): RegExp {
  const normalised = pattern.includes("/") ? pattern.replace(/^\.\//, "") : `**/${pattern}`;
  return new RegExp(`^${globSource(normalised)}$`, "i");
}

function globSource(normalised: string): string {
  let source = "";
  for (let index = 0; index < normalised.length; index += 1) {
    const character = normalised[index] ?? "";
    if (character === "*" && normalised[index + 1] === "*") {
      const followedBySlash = normalised[index + 2] === "/";
      source += followedBySlash ? "(?:.*/)?" : ".*";
      index += followedBySlash ? 2 : 1;
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else if (character === "{") {
      const end = normalised.indexOf("}", index);
      if (end === -1) {
        source += "\\{";
      } else {
        source += `(?:${normalised.slice(index + 1, end).split(",").map(globSource).join("|")})`;
        index = end;
      }
    } else {
      source += escapeRegExp(character);
    }
  }
  return source;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}
