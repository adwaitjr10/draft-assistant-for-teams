import { realpath, stat } from "node:fs/promises";
import type { AgentConfig, AgentName, BinaryFingerprint } from "../config";
import type { AgentAdapter } from "./agent-adapter";
import { claudeAdapter } from "./claude-adapter";
import { kiroAdapter } from "./kiro-adapter";

// Antigravity (agy) is not listed: on this Mac it always loads ~60 built-in tools
// (shell, file writes, web, browser control) with no flag to remove them.
export const agentAdapters: Readonly<Record<AgentName, AgentAdapter>> = {
  claude: claudeAdapter,
  kiro: kiroAdapter,
};

export async function fingerprintBinary(binary: string): Promise<Omit<BinaryFingerprint, "verifiedAt">> {
  const resolved = await realpath(binary);
  const details = await stat(resolved);
  return { realPath: resolved, size: details.size, modifiedMilliseconds: Math.round(details.mtimeMs) };
}

// An agent update can silently change flags, so the host only runs the exact
// binary that passed `--verify-agents`.
export async function isVerifiedBinary(config: AgentConfig): Promise<boolean> {
  if (config.verified === null) {
    return false;
  }
  try {
    const current = await fingerprintBinary(config.binary);
    return (
      current.realPath === config.verified.realPath &&
      current.size === config.verified.size &&
      current.modifiedMilliseconds === config.verified.modifiedMilliseconds
    );
  } catch {
    return false;
  }
}
