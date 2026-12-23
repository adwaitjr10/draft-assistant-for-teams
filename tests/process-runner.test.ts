import { describe, expect, it } from "vitest";
import { minimalEnvironment, runProcess } from "../host/agents/process-runner";

const shell = "/bin/sh";

describe("process runner", () => {
  it("passes stdin through and returns stdout", async () => {
    const result = await runProcess(
      { binary: "/bin/cat", args: [], stdin: "नमस्ते $(whoami) `id`", cwd: "/tmp", environment: minimalEnvironment() },
      { timeoutMilliseconds: 5_000, signal: new AbortController().signal },
    );
    // Shell syntax arrives as plain text: no shell is involved.
    expect(result.stdout).toBe("नमस्ते $(whoami) `id`");
    expect(result.exitCode).toBe(0);
  });

  it("kills the whole process group on timeout", async () => {
    const startedAt = Date.now();
    const result = await runProcess(
      { binary: shell, args: ["-c", "sleep 30 & sleep 30; wait"], stdin: "", cwd: "/tmp", environment: minimalEnvironment() },
      { timeoutMilliseconds: 300, signal: new AbortController().signal },
    );
    expect(result.timedOut).toBe(true);
    expect(Date.now() - startedAt).toBeLessThan(5_000);
  });

  it("stops on cancel", async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const result = await runProcess(
      { binary: "/bin/sleep", args: ["30"], stdin: "", cwd: "/tmp", environment: minimalEnvironment() },
      { timeoutMilliseconds: 10_000, signal: controller.signal },
    );
    expect(result.cancelled).toBe(true);
  });

  it("does not hand the host environment to agents", () => {
    process.env["SECRET_TOKEN_FOR_TEST"] = "x";
    expect(minimalEnvironment()).not.toHaveProperty("SECRET_TOKEN_FOR_TEST");
    expect(minimalEnvironment().PATH).toBe("/usr/bin:/bin:/usr/sbin:/sbin");
  });
});
