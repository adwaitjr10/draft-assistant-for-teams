// Native messaging framing: 4-byte little-endian length prefix + UTF-8 JSON.
// Only protocol data may be written to stdout; logs go elsewhere.

import type { Writable } from "node:stream";

// Attached files (10 MB) and quoted images as base64, plus the messages.
export const maximumIncomingBytes = 20 * 1024 * 1024;
// Browser limit for host -> extension messages.
export const maximumOutgoingBytes = 1024 * 1024;

const lengthPrefixBytes = 4;

export class MessageTooLargeError extends Error {
  constructor(readonly byteLength: number, readonly limit: number) {
    super(`Message of ${byteLength} bytes exceeds the limit of ${limit} bytes.`);
  }
}

export class NativeMessageDecoder {
  private buffered: Buffer = Buffer.alloc(0);

  constructor(private readonly limit: number = maximumIncomingBytes) {}

  // Returns every complete message in the buffered data. Parsing errors are
  // returned as values so one bad message does not stop the stream.
  push(chunk: Buffer): Array<{ value: unknown } | { error: Error }> {
    this.buffered = Buffer.concat([this.buffered, chunk]);
    const results: Array<{ value: unknown } | { error: Error }> = [];
    while (this.buffered.length >= lengthPrefixBytes) {
      const messageLength = this.buffered.readUInt32LE(0);
      if (messageLength > this.limit) {
        throw new MessageTooLargeError(messageLength, this.limit);
      }
      if (this.buffered.length < lengthPrefixBytes + messageLength) {
        break;
      }
      const body = this.buffered.subarray(lengthPrefixBytes, lengthPrefixBytes + messageLength);
      this.buffered = this.buffered.subarray(lengthPrefixBytes + messageLength);
      results.push(parseBody(body));
    }
    return results;
  }
}

function parseBody(body: Buffer): { value: unknown } | { error: Error } {
  try {
    return { value: JSON.parse(body.toString("utf8")) as unknown };
  } catch (error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
}

export function encodeNativeMessage(value: unknown, limit: number = maximumOutgoingBytes): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  if (body.length > limit) {
    throw new MessageTooLargeError(body.length, limit);
  }
  const prefix = Buffer.alloc(lengthPrefixBytes);
  prefix.writeUInt32LE(body.length, 0);
  return Buffer.concat([prefix, body]);
}

export function writeNativeMessage(stream: Writable, value: unknown): void {
  stream.write(encodeNativeMessage(value));
}
