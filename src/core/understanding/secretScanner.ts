// Secret scanner for Project Understanding artifacts & summaries.
// Detects key-like patterns, redacts them to '[REDACTED]', and NEVER returns or logs raw secret values.

export interface SecretScanResult {
  sanitised: string;
  redactionCount: number;
  categories: string[];
}

const SECRET_PATTERNS: ReadonlyArray<{ category: string; regex: RegExp }> = [
  { category: 'PRIVATE_KEY_BLOCK', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g },
  { category: 'AWS_ACCESS_KEY', regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { category: 'OPENAI_STYLE_KEY', regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { category: 'GOOGLE_API_KEY', regex: /\bAIza[0-9A-Za-z\-_]{35}\b/g },
  { category: 'GITHUB_TOKEN', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { category: 'GITHUB_FINE_GRAINED_TOKEN', regex: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/g },
  { category: 'SLACK_TOKEN', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g },
  { category: 'BEARER_TOKEN', regex: /\bBearer\s+[A-Za-z0-9._\-+/=]{20,}\b/gi },
  {
    category: 'DB_CONNECTION_STRING',
    regex: /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^:\s/]+:[^@\s]+@[^\s"']+/gi,
  },
  {
    category: 'GENERIC_SECRET_ASSIGNMENT',
    regex: /\b(?:api[_-]?key|secret|token|password|passwd|private[_-]?key)\s*[:=]\s*["']?[A-Za-z0-9._\-+/=]{16,}["']?/gi,
  },
];

export function redactSecretsInText(input: string): SecretScanResult {
  if (!input) return { sanitised: input, redactionCount: 0, categories: [] };
  let sanitised = input;
  let redactionCount = 0;
  const hitCategories = new Set<string>();

  for (const { category, regex } of SECRET_PATTERNS) {
    regex.lastIndex = 0;
    sanitised = sanitised.replace(regex, (match) => {
      redactionCount += 1;
      hitCategories.add(category);
      if (category === 'GENERIC_SECRET_ASSIGNMENT') {
        const sepIdx = match.search(/[:=]/);
        return sepIdx > -1 ? `${match.slice(0, sepIdx + 1)} [REDACTED]` : '[REDACTED]';
      }
      if (category === 'BEARER_TOKEN') {
        return 'Bearer [REDACTED]';
      }
      return '[REDACTED]';
    });
  }

  return {
    sanitised,
    redactionCount,
    categories: Array.from(hitCategories),
  };
}

// Recursively scan strings inside a JSON-like object, redacting secrets in place on a copy.
// NEVER captures or returns raw matched values.
export function redactSecretsInObject<T>(value: T): {
  value: T;
  redactionCount: number;
  categories: string[];
} {
  let total = 0;
  const cats = new Set<string>();

  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const r = redactSecretsInText(node);
      if (r.redactionCount > 0) {
        total += r.redactionCount;
        r.categories.forEach((c) => cats.add(c));
      }
      return r.sanitised;
    }
    if (Array.isArray(node)) {
      return node.map(walk);
    }
    if (node && typeof node === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        out[k] = walk(v);
      }
      return out;
    }
    return node;
  };

  return {
    value: walk(value) as T,
    redactionCount: total,
    categories: Array.from(cats),
  };
}

// Strip unsafe HTML/script tags to ensure all stored summaries and explanations are inert plain text.
export function toSafePlainText(input: string | undefined, maxLength = 1200): string | undefined {
  if (typeof input !== 'string') return undefined;
  const noTags = input
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return noTags.slice(0, maxLength);
}
