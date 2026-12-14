// A second, independent writer of signatures.bin (docs/db-format.md), used to
// feed the WebAssembly loader in tests. It shares no code with the C++
// writer, and seals files with Web Crypto rather than our own SHA-256, so a
// misread of the specification on either side shows up as a test failure.

export const HEADER_SIZE = 96;
export const FLAG_SAMPLE = 0x0001;
export const UNKNOWN = 0xffff;

export interface DbEntrySpec {
  readonly digest: Uint8Array;
  readonly family?: string;
  readonly firstSeenDay?: number;
}

export interface DbSpec {
  readonly entries: readonly DbEntrySpec[];
  readonly generatedAt?: number;
  readonly source?: string;
  readonly flags?: number;
}

const encoder = new TextEncoder();

export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) {
      return d;
    }
  }
  return a.length - b.length;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (!/^[0-9a-fA-F]*$/.test(hex) || hex.length % 2 !== 0) {
    throw new Error(`not hex: ${hex}`);
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(hex.slice(2 * i, 2 * i + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function webCryptoSha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

export async function webCryptoSha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  return bytesToHex(await webCryptoSha256(bytes));
}

/** Recomputes the integrity field after a test has edited the bytes. */
export async function reseal(file: Uint8Array<ArrayBuffer>): Promise<void> {
  const covered = new Uint8Array(file.length - 32);
  covered.set(file.subarray(0, 64), 0);
  covered.set(file.subarray(HEADER_SIZE), 64);
  file.set(await webCryptoSha256(covered), 64);
}

/** Canonical file for the given entries (sorted, families deduplicated). */
export async function writeDb(spec: DbSpec): Promise<Uint8Array<ArrayBuffer>> {
  const entries = [...spec.entries].sort((a, b) => compareBytes(a.digest, b.digest));

  const familyBytes = new Map<string, Uint8Array>();
  for (const entry of entries) {
    if (entry.family !== undefined && entry.family !== '' && !familyBytes.has(entry.family)) {
      familyBytes.set(entry.family, encoder.encode(entry.family));
    }
  }
  const families = [...familyBytes.entries()].sort((a, b) => compareBytes(a[1], b[1]));
  const familyId = new Map(families.map(([name], index) => [name, index]));
  const stringsSize = families.reduce((sum, [, bytes]) => sum + bytes.length, 0);

  const n = entries.length;
  const f = families.length;
  const size = HEADER_SIZE + 36 * n + 4 * (f + 1) + stringsSize;
  const file = new Uint8Array(size);
  const view = new DataView(file.buffer);

  file.set(encoder.encode('XQSIGDB\0'), 0);
  view.setUint16(8, 1, true);
  view.setUint16(10, spec.flags ?? FLAG_SAMPLE, true);
  view.setUint32(12, n, true);
  view.setUint32(16, f, true);
  view.setUint32(20, stringsSize, true);
  view.setBigUint64(24, BigInt(spec.generatedAt ?? 1_700_000_000), true);
  file.set(encoder.encode(spec.source ?? 'TEST'), 32);

  let offset = HEADER_SIZE;
  for (const entry of entries) {
    if (entry.digest.length !== 32) {
      throw new Error('digest must be 32 bytes');
    }
    file.set(entry.digest, offset);
    offset += 32;
  }
  for (const entry of entries) {
    const id = entry.family === undefined || entry.family === '' ? UNKNOWN : (familyId.get(entry.family) ?? UNKNOWN);
    view.setUint16(offset, id, true);
    view.setUint16(offset + 2, entry.firstSeenDay ?? UNKNOWN, true);
    offset += 4;
  }
  let stringOffset = 0;
  view.setUint32(offset, 0, true);
  offset += 4;
  for (const [, bytes] of families) {
    stringOffset += bytes.length;
    view.setUint32(offset, stringOffset, true);
    offset += 4;
  }
  for (const [, bytes] of families) {
    file.set(bytes, offset);
    offset += bytes.length;
  }
  if (offset !== size) {
    throw new Error('writer size mismatch');
  }
  await reseal(file);
  return file;
}

/** Deterministic pseudo-random numbers (SplitMix64), as in core/tests. */
export class SplitMix64 {
  #state: bigint;

  constructor(seed: bigint) {
    this.#state = BigInt.asUintN(64, seed);
  }

  next(): bigint {
    this.#state = BigInt.asUintN(64, this.#state + 0x9e3779b97f4a7c15n);
    let z = this.#state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    return z ^ (z >> 31n);
  }

  /** Uniform integer in [0, bound). */
  below(bound: number): number {
    return Number(this.next() % BigInt(bound));
  }

  fill<T extends Uint8Array>(bytes: T): T {
    for (let i = 0; i < bytes.length; i += 8) {
      let word = this.next();
      for (let b = 0; b < 8 && i + b < bytes.length; b += 1) {
        bytes[i + b] = Number(word & 0xffn);
        word >>= 8n;
      }
    }
    return bytes;
  }

  bytes(length: number): Uint8Array<ArrayBuffer> {
    return this.fill(new Uint8Array(length));
  }
}

/** Fast non-cryptographic filler for large buffers (xorshift32). */
export function fillPattern<T extends Uint8Array>(bytes: T, seed: number): T {
  let x = seed >>> 0 || 1;
  const words = new Uint32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 4));
  for (let i = 0; i < words.length; i += 1) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    words[i] = x;
  }
  for (let i = words.length * 4; i < bytes.length; i += 1) {
    bytes[i] = i & 0xff;
  }
  return bytes;
}
