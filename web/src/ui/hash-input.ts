// Turns pasted text (an IOC list) into SHA-256 hashes for the lookup page.
//
// Accepted per line: a bare hash, `sha256sum` output ("<hash>  <name>"),
// comma/semicolon/tab separated values, an optional "sha256:" prefix.
// Empty lines and lines starting with '#' or '//' are ignored. A line with
// no SHA-256 in it is reported with its number, so the user can fix it.
// The text is never interpreted beyond this: it is untrusted input.

/** Pasted text larger than this is refused (100 000 lines of 64 hex ≈ 6.5 MB). */
export const MAX_INPUT_CHARS = 8_000_000;
/** Most hashes looked up at once (the worker accepts up to 100 000). */
export const MAX_HASHES = 100_000;
/** How much of a bad line is shown back. */
export const PREVIEW_CHARS = 48;

export type InvalidReason = 'not-sha256' | 'looks-md5' | 'looks-sha1' | 'looks-sha512';

export interface InvalidLine {
  /** 1-based line number. */
  readonly line: number;
  readonly preview: string;
  readonly reason: InvalidReason;
}

export interface ParsedHashes {
  /** Lowercase, unique, in first-seen order. */
  readonly hashes: readonly string[];
  readonly invalid: readonly InvalidLine[];
  /** Hashes that appeared more than once (counted once in `hashes`). */
  readonly duplicates: number;
  /** True when more than MAX_HASHES were given; the rest were dropped. */
  readonly truncated: boolean;
}

export class HashInputError extends Error {
  readonly code: 'too-large';

  constructor(code: 'too-large') {
    super(code);
    this.name = 'HashInputError';
    this.code = code;
  }
}

const SHA256 = /^[0-9a-f]{64}$/i;
const HEX = /^[0-9a-f]+$/i;
const SEPARATORS = /[\s,;|]+/;

function tokenHash(token: string): string | null {
  let value = token.trim();
  // "sha256:abc…", quoted CSV fields.
  value = value.replace(/^["']+|["']+$/g, '');
  const prefix = /^sha-?256[:=]/i.exec(value);
  if (prefix !== null) {
    value = value.slice(prefix[0].length);
  }
  return SHA256.test(value) ? value.toLowerCase() : null;
}

function reasonFor(tokens: readonly string[]): InvalidReason {
  for (const token of tokens) {
    if (!HEX.test(token)) {
      continue;
    }
    if (token.length === 32) {
      return 'looks-md5';
    }
    if (token.length === 40) {
      return 'looks-sha1';
    }
    if (token.length === 128) {
      return 'looks-sha512';
    }
  }
  return 'not-sha256';
}

function preview(line: string): string {
  const clean = line.trim().replace(/\s+/g, ' ');
  return clean.length > PREVIEW_CHARS ? `${clean.slice(0, PREVIEW_CHARS - 1)}…` : clean;
}

export function parseHashInput(text: string): ParsedHashes {
  if (text.length > MAX_INPUT_CHARS) {
    throw new HashInputError('too-large');
  }
  const seen = new Set<string>();
  const hashes: string[] = [];
  const invalid: InvalidLine[] = [];
  let duplicates = 0;
  let truncated = false;
  const lines = text.split(/\r\n|\r|\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? '';
    const line = raw.trim();
    if (line === '' || line.startsWith('#') || line.startsWith('//')) {
      continue;
    }
    const tokens = line.split(SEPARATORS).filter((token) => token !== '');
    let found = false;
    for (const token of tokens) {
      const hash = tokenHash(token);
      if (hash === null) {
        continue;
      }
      found = true;
      if (seen.has(hash)) {
        duplicates += 1;
      } else if (hashes.length >= MAX_HASHES) {
        truncated = true;
      } else {
        seen.add(hash);
        hashes.push(hash);
      }
    }
    if (!found) {
      invalid.push({ line: index + 1, preview: preview(raw), reason: reasonFor(tokens) });
    }
  }
  return { hashes, invalid, duplicates, truncated };
}
