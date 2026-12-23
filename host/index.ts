// Native messaging host. Brave starts one process per connection; it exits when
// the extension disconnects (stdin closes), which also cancels running agents.
// `node index.mjs --verify-agents` runs the agent isolation checks instead.

import { log } from "./logger";
import { MessageTooLargeError, NativeMessageDecoder, writeNativeMessage } from "./native-messaging";
import { describeResponse, handleMessage } from "./request-handler";
import { runVerification } from "./agents/verify-agents";
import { waitForCleanups } from "./draft-service";

const shutdownGraceMilliseconds = 20_000;

const cancellation = new AbortController();
const inFlight = new Set<Promise<void>>();

async function handleOne(value: unknown): Promise<void> {
  const startedAt = performance.now();
  try {
    const { response, requestType } = await handleMessage(value, { signal: cancellation.signal });
    if (!cancellation.signal.aborted) {
      writeNativeMessage(process.stdout, response);
    }
    log("info", "request.handled", {
      requestType,
      ...describeResponse(response),
      durationMilliseconds: Math.round(performance.now() - startedAt),
    });
  } catch (error: unknown) {
    log("error", "request.failed", { errorName: error instanceof Error ? error.name : "unknown" });
    writeNativeMessage(process.stdout, { type: "error", requestId: null, code: "internal-error", message: "Host error." });
  }
}

function track(task: Promise<void>): void {
  inFlight.add(task);
  task.finally(() => inFlight.delete(task)).catch(() => undefined);
}

function processChunk(decoder: NativeMessageDecoder, chunk: Buffer): void {
  for (const result of decoder.push(chunk)) {
    if ("error" in result) {
      log("warn", "request.unparseable");
      writeNativeMessage(process.stdout, { type: "error", requestId: null, code: "invalid-request", message: "Invalid JSON." });
      continue;
    }
    track(handleOne(result.value));
  }
}

async function shutDown(reason: string): Promise<void> {
  cancellation.abort();
  const grace = new Promise<void>((resolve) => setTimeout(resolve, shutdownGraceMilliseconds).unref());
  await Promise.race([Promise.allSettled([...inFlight]).then(waitForCleanups), grace]);
  log("info", "host.stopped", { reason, cancelledRequests: inFlight.size });
  process.exit(0);
}

function serve(): void {
  const decoder = new NativeMessageDecoder();
  log("info", "host.started", { pid: process.pid });
  process.stdin.on("data", (chunk: Buffer) => {
    try {
      processChunk(decoder, chunk);
    } catch (error: unknown) {
      const code = error instanceof MessageTooLargeError ? "message-too-large" : "internal-error";
      log("error", "host.failed", { code });
      writeNativeMessage(process.stdout, { type: "error", requestId: null, code, message: "Host error." });
      process.exit(1);
    }
  });
  process.stdin.on("end", () => {
    shutDown("stdin-closed").catch(() => process.exit(1));
  });
}

if (process.argv.includes("--verify-agents")) {
  runVerification().then(
    (passed) => process.exit(passed ? 0 : 1),
    (error: unknown) => {
      process.stderr.write(`Verification failed: ${String(error)}\n`);
      process.exit(1);
    },
  );
} else {
  serve();
}
