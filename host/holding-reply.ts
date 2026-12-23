// Detects drafts that promise to answer later instead of answering
// ("I'll get back to you", "check karke batata hoon"). Those are not allowed:
// the host retries with the project folder or a stricter instruction.

const holdingPatterns: readonly RegExp[] = [
  // English
  /\b(get|come) back to you\b/i,
  /\blet you know\b/i,
  // First person only: "the scheduler will check the server" is a real answer.
  /\b(i['’]?ll|i will|we['’]?ll|we will|let me)\s+(check|confirm|verify|look into|find out|update you|revert|circle back)\b/i,
  /(^|[.!?,:\n]\s*)will\s+(check|confirm|verify|look into|find out|update you|revert|circle back)\b/i,
  /\b(circle|revert) back\b/i,
  /\bget back\b.*\b(on|with)\b/i,
  // Hinglish (Roman script)
  /\b(check|confirm|verify|dekh|pata)\s*(kar(ke|kar|ta|unga)?|ke)?\s*(batata|bataunga|bataungi|bolta|bolunga|update karta)\b(?!\s+hai\b)/i,
  /\bbata(ta|unga|ungi|ti)\s+(hoon|hu|hun)\b/i,
  /\b(thodi der|baad) mein\s+(batata|bataunga|bolta|update)\b/i,
  // Hindi (Devanagari)
  /(देखकर|देख कर|चेक करके|पता करके|कन्फर्म करके).{0,25}(बताता|बताऊँगा|बताऊंगा|बताती)/,
  /बताता\s*(हूँ|हूं|हु)/,
  /बाद में बता/,
];

export function isHoldingReply(draft: string): boolean {
  return holdingPatterns.some((pattern) => pattern.test(draft));
}

export const noHoldingRetryInstruction =
  "Your previous draft only promised to answer later. That is not allowed. Give the actual answer now. " +
  "If you have project tools, search and read the files first. If the answer truly is not available, ask one specific question that would let you answer.";
