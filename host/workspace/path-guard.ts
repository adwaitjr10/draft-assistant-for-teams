// Every file access by an agent goes through here. Paths are resolved with
// symlinks followed, must stay inside the mapped folder, and secret-looking
// files are refused even when they are inside it.

import { realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve, sep } from "node:path";

export class PathGuardError extends Error {}

// Matched against every path segment, case-insensitively.
const blockedSegmentPatterns: readonly RegExp[] = [
  /^\.env($|\.)/,          // .env, .env.local, .env.production
  /\.env$/,                // production.env
  /\.(pem|key|p12|pfx|jks|keystore|crt|cer|der|kdbx|ovpn|tfstate|tfvars)$/,
  /^id_(rsa|dsa|ecdsa|ed25519)/,
  // Secret or credential stores: folders/files named like that, or data files
  // containing the word. Source files such as secret-manager.ts stay readable
  // (their inline values are still redacted).
  /^\.?(secrets?|credentials?|tokens?|passwords?)$/,
  /(secret|credential|token|passw(or)?d|apikey|api[-_]key)[^/]*\.(json|ya?ml|txt|ini|toml|properties|xml|conf|cfg|env|csv)$/,
  /^\.(ssh|aws|gnupg|docker|kube|azure|gcloud)$/,
  /^\.(npmrc|pypirc|netrc|pgpass|git-credentials|htpasswd)$/,
  /^\.git$/,               // history can hold removed secrets
  /^auth\.json$/,
  /^service-account.*\.json$/,
  // Folders that usually hold unmasked documents next to masked copies.
  /^originals?$/,
];

// Skipped while walking for grep/glob (not secret, just noise).
export const skippedDirectoryNames: ReadonlySet<string> = new Set([
  "node_modules", "dist", "build", ".next", ".nuxt", "out", "target", "coverage", ".venv", "venv", "__pycache__", ".idea", ".vscode",
  ".superpowers", ".turbo", ".cache", "site-packages",
]);

// "-", "_" and spaces count as the same, so "test-data" also covers "Test Data".
function comparableName(name: string): string {
  return name.toLowerCase().replace(/[-_ ]+/g, "-");
}

// blockedNames come from the user's own config, on top of the built-in patterns.
export function isBlockedRelativePath(relativePath: string, blockedNames: readonly string[] = []): boolean {
  const extraNames = new Set(blockedNames.map(comparableName));
  return relativePath
    .split(/[\\/]+/)
    .filter((segment) => segment !== "" && segment !== ".")
    .some((segment) => extraNames.has(comparableName(segment)) || blockedSegmentPatterns.some((pattern) => pattern.test(segment.toLowerCase())));
}

function isInside(child: string, parent: string): boolean {
  const relation = relative(parent, child);
  return relation === "" || (relation !== ".." && !relation.startsWith(`..${sep}`) && !isAbsolute(relation));
}

export interface ResolvedPath {
  absolutePath: string;
  relativePath: string;
}

export class PathGuard {
  private constructor(readonly root: string, private readonly blockedNames: readonly string[]) {}

  static async create(folder: string, blockedNames: readonly string[] = []): Promise<PathGuard> {
    const root = await realpath(folder);
    if (!(await stat(root)).isDirectory()) {
      throw new PathGuardError("Workspace root is not a folder.");
    }
    return new PathGuard(root, blockedNames);
  }

  isBlocked(relativePath: string): boolean {
    return isBlockedRelativePath(relativePath, this.blockedNames);
  }

  toRelative(absolutePath: string): string {
    return relative(this.root, absolutePath) || ".";
  }

  // Lexical check, then symlink-resolved check, then secret-name check on both forms.
  async resolve(requested: string): Promise<ResolvedPath> {
    if (requested.includes("\0") || requested.length > 1_000) {
      throw new PathGuardError("Invalid path.");
    }
    const candidate = resolve(this.root, requested === "" ? "." : requested);
    if (!isInside(candidate, this.root)) {
      throw new PathGuardError("Path is outside the project folder.");
    }
    if (this.isBlocked(relative(this.root, candidate))) {
      throw new PathGuardError("This file is blocked because it may contain secrets or customer data.");
    }
    let real: string;
    try {
      real = await realpath(candidate);
    } catch {
      throw new PathGuardError("Path does not exist.");
    }
    if (!isInside(real, this.root)) {
      throw new PathGuardError("Path points outside the project folder.");
    }
    const relativePath = this.toRelative(real);
    if (this.isBlocked(relativePath) || this.isBlocked(basename(real))) {
      throw new PathGuardError("This file is blocked because it may contain secrets or customer data.");
    }
    return { absolutePath: real, relativePath };
  }
}

// Masks obvious inline secrets in otherwise allowed files (config, scripts, manifests).
const secretWords =
  "password|passwd|pwd|[_-]pass|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|connection[_-]?string";
const secretValue = "\"(?:[^\"\\\\]|\\\\.)+\"|'(?:[^'\\\\]|\\\\.)+'|`(?:[^`\\\\]|\\\\.)+`|[^\\s\"'`]{4,}";
// const password: string = "value"
const typedSecretPattern = new RegExp(`((?:${secretWords})\\??\\s*:\\s*[\\w<>\\[\\]|. ]+?\\s*=\\s*)(${secretValue})`, "gi");
// password = "value", "password": "value", DB_PASS=value
const inlineSecretPattern = new RegExp(`((?:${secretWords})["']?\\s*[:=]\\s*)(${secretValue})`, "gi");
// Kubernetes and ECS style: name: DB_PASSWORD, then value: "..." on the same or the next line.
const secretNamePattern = new RegExp(`\\bname["']?\\s*[:=]\\s*["']?[\\w.-]*(?:${secretWords})[\\w.-]*["']?`, "i");
const namedValuePattern = new RegExp(`(\\bvalue["']?\\s*[:=]\\s*)(${secretValue}|[^\\s"',}]+)`, "i");
const privateKeyStartPattern = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
const privateKeyEndPattern = /-----END [A-Z ]*PRIVATE KEY-----/;
// Base64 body or PEM header lines, also when quoted inside source code.
const privateKeyBodyPattern = /^[\s"'`+]*(?:[A-Za-z0-9+/=]+|(?:Proc-Type|DEK-Info):.*)?(?:\\n)?[\s"'`+,;]*$/;
const knownTokenPatterns: readonly RegExp[] = [
  /AKIA[0-9A-Z]{16}/g,                       // AWS access key ID
  /gh[pousr]_[A-Za-z0-9]{30,}/g,             // GitHub tokens
  /xox[abprs]-[A-Za-z0-9-]{10,}/g,           // Slack tokens
  /sk-[A-Za-z0-9_-]{20,}/g,                  // OpenAI/Anthropic-style keys
  /-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /:\/\/[^\s/:@]+:[^\s/@]+@/g,               // user:password@ in URLs
  /bearer\s+[A-Za-z0-9._~+/-]{10,}=*/gi,      // Authorization: Bearer <token>
  /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, // JWTs
];

function maskValue(_match: string, prefix: string, value: string): string {
  const quote = /^["'`]/.exec(value)?.[0] ?? "";
  return `${prefix}${quote}[redacted]${quote}`;
}

export function redactSecrets(line: string): string {
  let redacted = line.replace(typedSecretPattern, maskValue).replace(inlineSecretPattern, maskValue);
  for (const pattern of knownTokenPatterns) {
    redacted = redacted.replace(pattern, "[redacted]");
  }
  return redacted;
}

// Redacts a whole file, because some secrets span lines (private keys, name/value
// pairs). Always pass every line, then pick the ones to show.
export function redactFileLines(lines: readonly string[]): string[] {
  let insidePrivateKey = false;
  let previousLineNamesSecret = false;
  return lines.map((line) => {
    if (insidePrivateKey) {
      insidePrivateKey = privateKeyBodyPattern.test(line);
      if (insidePrivateKey || privateKeyEndPattern.test(line)) {
        insidePrivateKey = insidePrivateKey && !privateKeyEndPattern.test(line);
        return "[redacted]";
      }
    }
    insidePrivateKey = privateKeyStartPattern.test(line) && !privateKeyEndPattern.test(line);
    const namesSecret = secretNamePattern.test(line);
    const masked = namesSecret || previousLineNamesSecret ? line.replace(namedValuePattern, maskValue) : line;
    previousLineNamesSecret = namesSecret;
    return redactSecrets(masked);
  });
}
