// Tells whether a file describes something that may not exist for users yet:
// code that is not in the main branch, or a planning document.

import { access } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { FileState } from "../../shared/message-types";
import { git, readMainReference } from "./read-only-git";

const planningPattern = /(?:^|[-_. /])(?:approach|plan|design|proposal|rfc|roadmap|todo|spec)(?:e?s)?(?=[-_. /]|$)/i;

export function isPlanningDocument(relativePath: string): boolean {
  return /\.(?:md|docx|txt)$/i.test(relativePath) && planningPattern.test(relativePath);
}

function toPaths(output: string): string[] {
  return output.split("\0").filter((path) => path !== "");
}

// Changed on this branch and still different from main, or never committed. A
// squash-merged file is equal to main again, so it does not count.
async function readUnmergedPaths(repository: string): Promise<ReadonlySet<string>> {
  const main = await readMainReference(repository);
  if (main === null) {
    return new Set();
  }
  const diff = ["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--no-textconv"];
  const [changedHere, differsFromMain, untracked] = await Promise.all([
    git(repository, [...diff, `${main}...HEAD`]),
    git(repository, [...diff, main, "HEAD"]),
    git(repository, ["ls-files", "--others", "--exclude-standard", "-z"]),
  ]);
  const different = new Set(toPaths(differsFromMain));
  return new Set([...toPaths(changedHere).filter((path) => different.has(path)), ...toPaths(untracked)]);
}

export class FileStates {
  private readonly repositories = new Map<string, Promise<string | null>>();
  private readonly unmergedPaths = new Map<string, Promise<ReadonlySet<string>>>();

  // The nearest repository at or above the folder, never above the mapped folder.
  private findRepository(folder: string, root: string): Promise<string | null> {
    const known = this.repositories.get(folder);
    if (known !== undefined) {
      return known;
    }
    const found = access(join(folder, ".git")).then(
      () => folder,
      () => (folder === root || dirname(folder) === folder ? null : this.findRepository(dirname(folder), root)),
    );
    this.repositories.set(folder, found);
    return found;
  }

  private async isUnmerged(absolutePath: string, root: string): Promise<boolean> {
    const repository = await this.findRepository(dirname(absolutePath), root);
    if (repository === null) {
      return false;
    }
    let paths = this.unmergedPaths.get(repository);
    if (paths === undefined) {
      paths = readUnmergedPaths(repository).catch(() => new Set<string>());
      this.unmergedPaths.set(repository, paths);
    }
    return (await paths).has(relative(repository, absolutePath));
  }

  async read(absolutePath: string, root: string): Promise<FileState | null> {
    if (await this.isUnmerged(absolutePath, root)) {
      return "unmerged";
    }
    return isPlanningDocument(relative(root, absolutePath)) ? "plan" : null;
  }
}
