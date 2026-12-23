// The user's own recent commits in the mapped folders, for task updates.
// Runs only fixed, read-only git commands; the agent chooses the period and a topic, nothing else.

import { access, readdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { redactFileLines, skippedDirectoryNames } from "./path-guard";
import { git, readMainReference } from "./read-only-git";

export const recentWorkLimits = {
  maximumDays: 30,
  maximumCommits: 150,
  maximumRepositories: 150,
  // The folder itself, its subfolders and theirs.
  repositoryDepth: 2,
  parallelRepositories: 8,
};

export interface Commit {
  hash: string;
  date: string;
  subject: string;
  repository: string;
  isInMain: boolean;
}

async function findRepositories(folder: string, depth: number = recentWorkLimits.repositoryDepth): Promise<string[]> {
  const isRepository = await access(join(folder, ".git")).then(() => true, () => false);
  if (isRepository) {
    return [folder];
  }
  if (depth === 0) {
    return [];
  }
  const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
  const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !skippedDirectoryNames.has(entry.name));
  return (await Promise.all(folders.map((entry) => findRepositories(join(folder, entry.name), depth - 1)))).flat();
}

function nameWords(name: string): string[] {
  return name.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "");
}

// "Asha Rao" also matches "ACC_Asha_Rao", but never another person's name.
export function isSameAuthor(gitName: string, userName: string): boolean {
  const wanted = nameWords(userName);
  const found = nameWords(gitName);
  return wanted.length > 0 && wanted.every((word) => found.includes(word));
}

async function readCommits(repository: string, author: string, since: string): Promise<Commit[]> {
  const log = ["log", "--branches", "--remotes", "--no-merges", `--since=${since}`, "--date=format-local:%Y-%m-%d %H:%M"];
  const main = await readMainReference(repository);
  const [all, outsideMain] = await Promise.all([
    git(repository, [...log, "--format=%H%x1f%an%x1f%cd%x1f%s"]),
    main === null ? null : git(repository, [...log, "--format=%H", "--not", main]),
  ]);
  const outside = outsideMain === null ? null : new Set(outsideMain.split("\n"));
  return all.split("\n").flatMap((line) => {
    const [hash = "", name = "", date = "", subject = ""] = line.split("\x1f");
    return hash !== "" && isSameAuthor(name, author)
      ? [{ hash, date, subject, repository: basename(repository), isInMain: outside !== null && !outside.has(hash) }]
      : [];
  });
}

// Copies of a repository hold the same commits; one copy may know about a merge that another does not.
function mergeCopies(commits: readonly Commit[]): Commit[] {
  const byHash = new Map<string, Commit>();
  for (const commit of commits) {
    const known = byHash.get(commit.hash);
    byHash.set(commit.hash, known === undefined ? commit : { ...known, isInMain: known.isInMain || commit.isInMain });
  }
  return [...byHash.values()].sort((left, right) => right.date.localeCompare(left.date));
}

export interface RecentWork {
  commits: Commit[];
  unreadableRepositories: string[];
}

export async function readRecentWork(folders: readonly string[], author: string, days: number, now: Date = new Date()): Promise<RecentWork> {
  const repositories = (await Promise.all(folders.map((folder) => findRepositories(folder)))).flat().slice(0, recentWorkLimits.maximumRepositories);
  // From midnight, so "1 day" is today.
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).toISOString();
  const commits: Commit[] = [];
  const unreadableRepositories: string[] = [];
  const queue = [...repositories];
  await Promise.all(Array.from({ length: recentWorkLimits.parallelRepositories }, async () => {
    for (let repository = queue.shift(); repository !== undefined; repository = queue.shift()) {
      try {
        commits.push(...await readCommits(repository, author, since));
      } catch {
        unreadableRepositories.push(basename(repository));
      }
    }
  }));
  return { commits: mergeCopies(commits), unreadableRepositories };
}

export function matchesTopic(commit: Commit, topic: string): boolean {
  const text = `${commit.repository} ${commit.subject}`.toLowerCase();
  return nameWords(topic).every((word) => text.includes(word));
}

// One block per repository. The path and line numbers can be cited as a source.
export function formatCommits(commits: readonly Commit[]): { path: string; lines: string[] }[] {
  const byRepository = new Map<string, string[]>();
  for (const commit of commits) {
    const lines = byRepository.get(commit.repository) ?? [];
    lines.push(`${commit.date} [${commit.isInMain ? "in main" : "not seen in main"}] ${commit.subject}`);
    byRepository.set(commit.repository, lines);
  }
  return [...byRepository].map(([repository, lines]) => ({ path: `recent-commits/${repository}`, lines: redactFileLines(lines) }));
}
