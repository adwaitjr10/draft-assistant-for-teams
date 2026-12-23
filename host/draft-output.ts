// The structured results agents must return.

import { z } from "zod";
import { intentSchema, languageSchema, maximumDraftLength, maximumNoteLength, maximumSources, sourceSchema } from "../shared/message-types";

// Chats without a folder.
export const draftOutputSchema = z
  .object({
    intent: intentSchema,
    language: languageSchema,
    draft: z.string().min(1).max(maximumDraftLength),
    confidence: z.number().min(0).max(1),
  })
  .strict();
export type DraftOutput = z.infer<typeof draftOutputSchema>;

// Chats with folders: the answer, with the lines relied on.
export const codebaseOutputSchema = z
  .object({
    intent: intentSchema,
    language: languageSchema,
    draft: z.string().min(1).max(maximumDraftLength),
    confidence: z.number().min(0).max(1),
    sources: z.array(sourceSchema).max(maximumSources),
    note: z.string().max(maximumNoteLength).nullable().default(null),
  })
  .strict();
export type CodebaseOutput = z.infer<typeof codebaseOutputSchema>;

// Claude's --json-schema validator rejects the draft 2020-12 "$schema" URI, so it is dropped.
function toPortableJsonSchema(schema: z.ZodType): string {
  const { $schema: _ignored, ...portable } = z.toJSONSchema(schema) as Record<string, unknown>;
  return JSON.stringify(portable);
}

export const draftOutputJsonSchema: string = toPortableJsonSchema(draftOutputSchema);
export const codebaseOutputJsonSchema: string = toPortableJsonSchema(codebaseOutputSchema);

// Agents without schema enforcement may wrap JSON in prose or code fences.
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) {
    throw new Error("No JSON object in agent output.");
  }
  return JSON.parse(text.slice(start, end + 1)) as unknown;
}
