// Runs an agent CLI: argument array (never a shell string), prompt on stdin,
// own process group so timeout and cancel kill the whole tree.

import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

export interface ProcessInvocation {
  binary: string;
  args: readonly string[];
  stdin: string;
  cwd: string;
  environment: Readonly<Record<string, string>>;
}

export interface ProcessResult {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  stderrLength: number;
  timedOut: boolean;
  cancelled: boolean;
  outputTruncated: boolean;
}

export interface RunOptions {
  timeoutMilliseconds: number;
  signal: AbortSignal;
  maximumStdoutBytes?: number;
}

const killGraceMilliseconds = 2_000;
// Agents may echo tool results, including images, in their event stream.
const defaultMaximumStdoutBytes = 32 * 1024 * 1024;

function killGroup(processId: number | undefined, signal: NodeJS.Signals): void {
  if (processId === undefined) {
    return;
  }
  try {
    process.kill(-processId, signal);
  } catch {
    // Already exited.
  }
}

// Environment for agents: only what they need to find their own login.
export function minimalEnvironment(extra: Readonly<Record<string, string>> = {}): Record<string, string> {
  const environment: Record<string, string> = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "en_US.UTF-8" };
  for (const name of ["HOME", "USER", "LOGNAME", "TMPDIR"]) {
    const value = process.env[name];
    if (value !== undefined) {
      environment[name] = value;
    }
  }
  return { ...environment, ...extra };
}

interface RunState {
  stdoutChunks: Buffer[];
  stdoutBytes: number;
  stderrLength: number;
  timedOut: boolean;
  cancelled: boolean;
  outputTruncated: boolean;
}

function startProcess(invocation: ProcessInvocation): ChildProcessWithoutNullStreams {
  return spawn(invocation.binary, [...invocation.args], {
    cwd: invocation.cwd,
    env: invocation.environment,
    stdio: ["pipe", "pipe", "pipe"],
    detached: true,
    shell: false,
  });
}

function collectOutput(child: ChildProcessWithoutNullStreams, state: RunState, maximumStdoutBytes: number, terminate: () => void): void {
  child.stdout.on("data", (chunk: Buffer) => {
    if (state.stdoutBytes + chunk.length > maximumStdoutBytes) {
      state.outputTruncated = true;
      terminate();
      return;
    }
    state.stdoutBytes += chunk.length;
    state.stdoutChunks.push(chunk);
  });
  // Agent stderr can echo prompt content, so only its size is kept.
  child.stderr.on("data", (chunk: Buffer) => {
    state.stderrLength += chunk.length;
  });
}

// Ends the process on timeout or cancel. Returns a function that stops watching.
function watchForStop(options: RunOptions, state: RunState, terminate: () => void): () => void {
  const timer = setTimeout(() => {
    state.timedOut = true;
    terminate();
  }, options.timeoutMilliseconds);
  const onAbort = (): void => {
    state.cancelled = true;
    terminate();
  };
  if (options.signal.aborted) {
    onAbort();
  }
  options.signal.addEventListener("abort", onAbort, { once: true });
  return () => {
    clearTimeout(timer);
    options.signal.removeEventListener("abort", onAbort);
  };
}

export function runProcess(invocation: ProcessInvocation, options: RunOptions): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = startProcess(invocation);
    const state: RunState = { stdoutChunks: [], stdoutBytes: 0, stderrLength: 0, timedOut: false, cancelled: false, outputTruncated: false };
    const terminate = (): void => {
      killGroup(child.pid, "SIGTERM");
      setTimeout(() => killGroup(child.pid, "SIGKILL"), killGraceMilliseconds).unref();
    };
    const stopWatching = watchForStop(options, state, terminate);
    collectOutput(child, state, options.maximumStdoutBytes ?? defaultMaximumStdoutBytes, terminate);
    child.stdin.on("error", () => undefined);
    child.on("error", (error) => {
      stopWatching();
      reject(error);
    });
    child.on("close", (exitCode, signal) => {
      stopWatching();
      const { stdoutChunks, stderrLength, timedOut, cancelled, outputTruncated } = state;
      resolve({ exitCode, signal, stdout: Buffer.concat(stdoutChunks).toString("utf8"), stderrLength, timedOut, cancelled, outputTruncated });
    });
    child.stdin.end(invocation.stdin, "utf8");
  });
}
