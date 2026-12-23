// Decides which folders may be mapped to a chat. Applied when a mapping is
// saved and again before every codebase run.

import { realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";

export class FolderPolicyError extends Error {}

const home = homedir();

// Folders that are too broad or hold credentials and personal data.
const forbiddenExact = ["/", home, "/Users", "/Volumes", join(home, "Documents"), join(home, "Desktop"), join(home, "Downloads")];
const forbiddenTrees = [
  "/System", "/Library", "/private", "/etc", "/var", "/usr", "/bin", "/sbin", "/opt", "/Applications", "/cores",
  join(home, "Library"), join(home, ".ssh"), join(home, ".aws"), join(home, ".gnupg"), join(home, ".config"),
  join(home, ".claude"), join(home, ".kiro"), join(home, ".gemini"), join(home, ".docker"), join(home, ".kube"),
  join(home, ".nvm"), join(home, ".npm"), join(home, ".local"), join(home, ".Trash"),
];

function isInside(child: string, parent: string): boolean {
  const relation = relative(parent, child);
  return relation === "" || (!relation.startsWith(`..${sep}`) && relation !== ".." && !isAbsolute(relation));
}

async function realOrSelf(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return path;
  }
}

export async function validateMappedFolder(folder: string): Promise<string> {
  const trimmed = folder.trim();
  if (!isAbsolute(trimmed) || trimmed.includes("\0")) {
    throw new FolderPolicyError("Folder must be an absolute path, for example /Users/you/Projects/app.");
  }
  let resolved: string;
  try {
    resolved = await realpath(trimmed);
  } catch {
    throw new FolderPolicyError("Folder does not exist.");
  }
  if (!(await stat(resolved)).isDirectory()) {
    throw new FolderPolicyError("Path is not a folder.");
  }
  const exact = await Promise.all(forbiddenExact.map(realOrSelf));
  if (exact.includes(resolved)) {
    throw new FolderPolicyError("Folder is too broad. Map a single project folder.");
  }
  const trees = await Promise.all(forbiddenTrees.map(realOrSelf));
  if (trees.some((tree) => isInside(resolved, tree))) {
    throw new FolderPolicyError("Folder is in a system or credentials location.");
  }
  return resolved;
}
