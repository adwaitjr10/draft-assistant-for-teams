import { describe, expect, it } from "vitest";
import {
  encodeNativeMessage,
  MessageTooLargeError,
  maximumOutgoingBytes,
  NativeMessageDecoder,
} from "../host/native-messaging";

describe("native messaging framing", () => {
  it("round-trips a message with non-ASCII text", () => {
    const value = { type: "echo", payload: "नमस्ते, kaise ho? ✓" };
    const decoder = new NativeMessageDecoder();
    expect(decoder.push(encodeNativeMessage(value))).toEqual([{ value }]);
  });

  it("reassembles a message split across chunks, including inside the prefix", () => {
    const encoded = encodeNativeMessage({ type: "ping" });
    const decoder = new NativeMessageDecoder();
    expect(decoder.push(encoded.subarray(0, 2))).toEqual([]);
    expect(decoder.push(encoded.subarray(2, 7))).toEqual([]);
    expect(decoder.push(encoded.subarray(7))).toEqual([{ value: { type: "ping" } }]);
  });

  it("decodes several messages from one chunk", () => {
    const chunk = Buffer.concat([encodeNativeMessage({ index: 1 }), encodeNativeMessage({ index: 2 })]);
    expect(new NativeMessageDecoder().push(chunk)).toEqual([{ value: { index: 1 } }, { value: { index: 2 } }]);
  });

  it("returns invalid JSON as an error without stopping the stream", () => {
    const body = Buffer.from("{nope", "utf8");
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32LE(body.length, 0);
    const chunk = Buffer.concat([prefix, body, encodeNativeMessage({ ok: true })]);
    const results = new NativeMessageDecoder().push(chunk);
    expect(results).toHaveLength(2);
    expect(results[0]).toHaveProperty("error");
    expect(results[1]).toEqual({ value: { ok: true } });
  });

  it("rejects an incoming length above the limit before buffering it", () => {
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32LE(100, 0);
    expect(() => new NativeMessageDecoder(50).push(prefix)).toThrow(MessageTooLargeError);
  });

  it("refuses to encode a message above the 1 MB browser limit", () => {
    expect(() => encodeNativeMessage({ payload: "x".repeat(maximumOutgoingBytes) })).toThrow(MessageTooLargeError);
  });
});
