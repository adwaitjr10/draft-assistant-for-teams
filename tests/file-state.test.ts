import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { verifiedSources } from "../host/draft-service";
import { FileStates, isPlanningDocument } from "../host/workspace/file-state";
import { PathGuard } from "../host/workspace/path-guard";
import { WorkspaceTools, type ReadRecord } from "../host/workspace/workspace-tools";

let root = "";
let repository = "";
let auditLog = "";
let tools: WorkspaceTools;

function git(...args: string[]): void {
  execFileSync("/usr/bin/git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", "-c", "user.name=Asha", "-c", "user.email=a@example.com", "-C", repository, ...args], {
    stdio: "ignore", env: { PATH: "/usr/bin:/bin", HOME: "/var/empty" },
  });
}

async function commit(file: string, text: string): Promise<void> {
  await writeFile(join(repository, file), text);
  git("add", file);
  git("commit", "-m", file);
}

beforeAll(async () => {
  const base = await realpath(await mkdtemp(join(tmpdir(), "tda-state-")));
  root = join(base, "project");
  repository = join(root, "service");
  auditLog = join(base, "reads.jsonl");
  await mkdir(repository, { recursive: true });
  git("init");
  await commit("live.ts", "export const booking = \"live\";\n");
  git("checkout", "-b", "feature");
  await commit("squashed.ts", "export const booking = \"squashed\";\n");
  await commit("new.ts", "export const booking = \"new\";\n");
  // The same content reaches main in another commit; main also moves on alone.
  git("checkout", "main");
  await commit("squashed.ts", "export const booking = \"squashed\";\n");
  await commit("only-on-main.ts", "export const other = 1;\n");
  git("checkout", "feature");
  await writeFile(join(repository, "untracked.ts"), "export const booking = \"untracked\";\n");
  await writeFile(join(root, "booking-approach.md"), "booking plan\n");
  tools = new WorkspaceTools([{ name: "project", guard: await PathGuard.create(root) }], auditLog);
});

describe("file state", () => {
  it.each([
    ["live.ts", null], ["squashed.ts", null], ["new.ts", "unmerged"], ["untracked.ts", "unmerged"],
  ])("%s -> %s", async (file, state) => {
    expect(await new FileStates().read(join(repository, file), root)).toBe(state);
  });

  it("recognises planning documents, not code or similar words", () => {
    expect(isPlanningDocument("docs/plans/booking.md")).toBe(true);
    expect(isPlanningDocument("rollout-3e-approach.md")).toBe(true);
    expect(isPlanningDocument("release-planner.md")).toBe(false);
    expect(isPlanningDocument("src/plan.ts")).toBe(false);
  });

  it("marks files in read_file and grep, and carries the state to the cited source", async () => {
    expect(await tools.readFile("service/new.ts")).toContain("Not in the main branch yet");
    expect(await tools.readFile("service/live.ts")).not.toContain("Not in the main branch yet");
    const result = await tools.grep("booking");
    expect(result).toMatch(/\[!\] Not in the main branch yet[^\n]*service\/new\.ts/);
    expect(result).toMatch(/\[!\] Planning document[^\n]*booking-approach\.md/);
    const reads = (await readFile(auditLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line) as ReadRecord);
    expect(verifiedSources([{ path: "service/new.ts", startLine: 1, endLine: 1 }, { path: "service/live.ts", startLine: 1, endLine: 1 }], reads)).toEqual([
      { path: "service/new.ts", startLine: 1, endLine: 1, state: "unmerged" },
      { path: "service/live.ts", startLine: 1, endLine: 1 },
    ]);
  });
});
