// Runs fixed, read-only git commands in a mapped repository.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const runFile = promisify(execFile);
const gitBinary = "/usr/bin/git";
const timeoutMilliseconds = 10_000;
// Repository settings must not start helpers, ask for a password or reach the network.
const safeArguments = ["--no-pager", "-c", "core.fsmonitor=false", "-c", "log.showSignature=false", "-c", "core.hooksPath=/dev/null"];
const gitEnvironment = { PATH: "/usr/bin:/bin", HOME: "/var/empty", GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_NO_LAZY_FETCH: "1" };
const mainReferences = ["refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"];

export async function git(repository: string, commandArguments: readonly string[]): Promise<string> {
  const { stdout } = await runFile(gitBinary, [...safeArguments, "-C", repository, ...commandArguments], {
    env: gitEnvironment,
    maxBuffer: 16 * 1024 * 1024,
    timeout: timeoutMilliseconds,
  });
  return stdout;
}

export async function readMainReference(repository: string): Promise<string | null> {
  const existing = (await git(repository, ["for-each-ref", "--format=%(refname)", ...mainReferences])).split("\n");
  return mainReferences.find((reference) => existing.includes(reference)) ?? null;
}
