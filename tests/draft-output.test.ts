import { describe, expect, it } from "vitest";
import { draftOutputJsonSchema, extractJsonObject } from "../host/draft-output";

describe("draft output", () => {
  it("produces a JSON schema without the $schema URI Claude rejects", () => {
    const schema = JSON.parse(draftOutputJsonSchema) as Record<string, unknown>;
    expect(schema).not.toHaveProperty("$schema");
    expect(schema).toMatchObject({ type: "object", additionalProperties: false, required: ["intent", "language", "draft", "confidence"] });
  });

  it("extracts JSON wrapped in prose or code fences", () => {
    expect(extractJsonObject("Here:\n```json\n{\"a\":1}\n```")).toEqual({ a: 1 });
    expect(() => extractJsonObject("no json")).toThrow();
  });
});
