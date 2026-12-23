// End-to-end: spawns the built host the way Brave does and talks the protocol.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { encodeNativeMessage, NativeMessageDecoder } from "../host/native-messaging";

const hostScript = join(import.meta.dirname, "..", "dist", "host", "index.mjs");
const requestId = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";

function exchange(request: unknown): Promise<{ responses: unknown[]; stdoutBytes: number; exitCode: number | null }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [hostScript], { stdio: ["pipe", "pipe", "pipe"] });
    const decoder = new NativeMessageDecoder();
    const responses: unknown[] = [];
    let stdoutBytes = 0;
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.length;
      for (const result of decoder.push(chunk)) {
        responses.push("value" in result ? result.value : result.error);
      }
      child.stdin.end();
    });
    child.on("error", reject);
    child.on("exit", (exitCode) => resolve({ responses, stdoutBytes, exitCode }));
    child.stdin.write(encodeNativeMessage(request));
  });
}

describe.runIf(existsSync(hostScript))("built host process", () => {
  it("echoes over stdio, writes only one framed message to stdout and exits on stdin close", async () => {
    const payload = "नमस्ते";
    const { responses, stdoutBytes, exitCode } = await exchange({ type: "echo", requestId, payload });
    expect(responses).toEqual([{ type: "echo", requestId, payload }]);
    expect(stdoutBytes).toBe(encodeNativeMessage({ type: "echo", requestId, payload }).length);
    expect(exitCode).toBe(0);
  });
});
