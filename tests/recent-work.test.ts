import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { PathGuard } from "../host/workspace/path-guard";
import { isSameAuthor, readRecentWork } from "../host/workspace/recent-work";
import { WorkspaceTools } from "../host/workspace/workspace-tools";

let base = "";
let auditLog = "";
let tools: WorkspaceTools;

function git(repository: string, args: string[], author = "Asha Rao", date = new Date()): void {
  const stamp = date.toISOString();
  execFileSync("/usr/bin/git", ["-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main", "-C", repository, ...args], {
    stdio: "ignore",
    env: { PATH: "/usr/bin:/bin", HOME: "/var/empty", GIT_AUTHOR_NAME: author, GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: author, GIT_COMMITTER_EMAIL: "a@example.com", GIT_AUTHOR_DATE: stamp, GIT_COMMITTER_DATE: stamp },
  });
}

const commit = (repository: string, subject: string, author?: string, date?: Date): void => git(repository, ["commit", "--allow-empty", "-m", subject], author, date);

beforeAll(async () => {
  base = await realpath(await mkdtemp(join(tmpdir(), "tda-git-")));
  const billing = join(base, "work", "billing");
  await mkdir(billing, { recursive: true });
  git(billing, ["init"]);
  commit(billing, "feat: old invoice", "Asha Rao", new Date(Date.now() - 20 * 86_400_000));
  commit(billing, "feat: invoice export");
  commit(billing, "fix: someone else's work", "Ravi Rao");
  git(billing, ["checkout", "-b", "feat/refund"]);
  commit(billing, "feat: refund password = \"SuperSecretValue\"", "ACC_Asha_Rao");
  // A fsmonitor or signature helper in the repository must never run.
  await writeFile(join(base, "helper.sh"), `#!/bin/sh\ntouch "${join(base, "helper-ran")}"\n`, { mode: 0o755 });
  git(billing, ["config", "core.fsmonitor", join(base, "helper.sh")]);
  git(billing, ["config", "log.showSignature", "true"]);
  git(billing, ["config", "gpg.program", join(base, "helper.sh")]);
  await cp(billing, join(base, "copy", "billing"), { recursive: true });
  await mkdir(join(base, "work", "broken", ".git"), { recursive: true });
  auditLog = join(base, "reads.jsonl");
  tools = new WorkspaceTools(await Promise.all(["work", "copy"].map(async (name) => ({ name, guard: await PathGuard.create(join(base, name)) }))), auditLog);
});

describe("recent work", () => {
  it("matches the user's name in other spellings, never another person", () => {
    expect(isSameAuthor("ACC_Asha_Rao", "Asha Rao")).toBe(true);
    expect(isSameAuthor("asha rao", "Asha Rao")).toBe(true);
    expect(isSameAuthor("Ravi Rao", "Asha Rao")).toBe(false);
    expect(isSameAuthor("anyone", " ")).toBe(false);
  });

  it("lists only the user's commits once, with their merge state, and reports unreadable repositories", async () => {
    const { commits, unreadableRepositories } = await readRecentWork([join(base, "work"), join(base, "copy")], "Asha Rao", 7);
    expect(commits.map(({ subject, isInMain }) => [subject.slice(0, 20), isInMain])).toEqual(
      expect.arrayContaining([["feat: invoice export", true], ["feat: refund passwor", false]]),
    );
    expect(commits).toHaveLength(2);
    expect(unreadableRepositories).toEqual(["broken"]);
    expect((await readRecentWork([join(base, "work")], "Asha Rao", 30)).commits).toHaveLength(3);
  });

  it("filters by topic, redacts secrets, records sources and runs no repository helper", async () => {
    const text = await tools.recentWork("Asha Rao", 7, "refund");
    expect(text).toContain("== recent-commits/billing\n1: ");
    expect(text).toContain("[not seen in main] feat: refund");
    expect(text).not.toContain("SuperSecretValue");
    expect(text).not.toContain("invoice export");
    expect(await readFile(auditLog, "utf8")).toContain("{\"path\":\"recent-commits/billing\",\"startLine\":1,\"endLine\":1}");
    await expect(readFile(join(base, "helper-ran"))).rejects.toThrow();
  });
});
