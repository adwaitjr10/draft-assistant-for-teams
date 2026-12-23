// Masks identifiers and personal data in attribute values before they leave the page.

const maskingRules: ReadonlyArray<readonly [RegExp, string]> = [
  [/\d+:[\w.-]+@[\w.-]+/g, "[conversation-id]"],
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]"],
  [/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "[guid]"],
  [/[0-9a-f]{16,}/gi, "[hex-id]"],
  [/\d{6,}/g, "[number]"],
];

const maximumValueLength = 80;

export function maskIdentifiers(value: string): string {
  let masked = value;
  for (const [pattern, replacement] of maskingRules) {
    masked = masked.replace(pattern, replacement);
  }
  return masked.length > maximumValueLength ? `${masked.slice(0, maximumValueLength)}…` : masked;
}
