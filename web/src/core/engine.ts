// Typed wrapper around the C++ engine compiled to WebAssembly.
//
// All hashing and lookups happen in C++ (core/). This file only moves bytes
// into WASM memory, checks what comes back, and frees C++ objects.

import createXqCore from './generated/xq-core.mjs';
import type {
  Database as WasmDatabase,
  Hasher as WasmHasher,
  MainModule,
  TableStats as WasmTableStats,
} from './generated/xq-core.mjs';

/** Must equal kEngineAbiVersion in core/bindings/xq_bindings.cpp. */
export const ENGINE_ABI_VERSION = 1;

/** Largest database file accepted (a 1.2M-entry database is ~43 MB). */
export const MAX_DB_BYTES = 256 * 1024 * 1024;

export class EngineError extends Error {
  readonly code: string;

  constructor(code: string, message?: string) {
    super(message ?? code);
    this.name = 'EngineError';
    this.code = code;
  }
}

export type TableStats = Readonly<WasmTableStats>;

export interface DatabaseInfo {
  readonly formatVersion: number;
  readonly flags: number;
  /** Synthetic test data, not real malware hashes. */
  readonly sample: boolean;
  readonly entryCount: number;
  readonly familyCount: number;
  /** Unix seconds, UTC. */
  readonly generatedAt: number;
  readonly source: string;
  /** SHA-256 seal stored in the file header, hex. */
  readonly integrity: string;
}

export type LookupResult =
  | { readonly valid: false }
  | { readonly valid: true; readonly found: false }
  | {
      readonly valid: true;
      readonly found: true;
      readonly family: string | null;
      /** YYYY-MM-DD (UTC) or null when unknown. */
      readonly firstSeen: string | null;
    };

/** Error codes from DbError in core/include/xq/signature_db.h, plus too_large. */
export type DbLoadError =
  | 'too_small'
  | 'bad_magic'
  | 'unsupported_version'
  | 'unknown_flags'
  | 'bad_source'
  | 'too_many_entries'
  | 'too_many_families'
  | 'size_mismatch'
  | 'integrity_mismatch'
  | 'not_sorted'
  | 'bad_record'
  | 'bad_string_table'
  | 'bad_family_name'
  | 'internal'
  | 'too_large';

const DB_LOAD_ERRORS: ReadonlySet<string> = new Set<DbLoadError>([
  'too_small',
  'bad_magic',
  'unsupported_version',
  'unknown_flags',
  'bad_source',
  'too_many_entries',
  'too_many_families',
  'size_mismatch',
  'integrity_mismatch',
  'not_sorted',
  'bad_record',
  'bad_string_table',
  'bad_family_name',
  'internal',
  'too_large',
]);

export type DbLoadOutcome = { readonly ok: true } | { readonly ok: false; readonly error: DbLoadError };

const UNKNOWN_DAY = 0xffff;
const MS_PER_DAY = 86_400_000;
const NO_BUCKET = 0xffffffff;

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function asByteView(value: unknown, minLength: number): Uint8Array {
  if (!(value instanceof Uint8Array) || value.length < minLength) {
    throw new EngineError('bad_view', 'the engine returned an unusable memory view');
  }
  return value;
}

export function dayToIsoDate(day: number): string | null {
  if (!Number.isInteger(day) || day < 0 || day >= UNKNOWN_DAY) {
    return null;
  }
  return new Date(day * MS_PER_DAY).toISOString().slice(0, 10);
}

/** Streaming SHA-256 running in C++. Call dispose() when done. */
export class Sha256Hasher {
  readonly #hasher: WasmHasher;
  readonly #maxChunk: number;

  /** @internal Use Engine.createHasher(). */
  constructor(hasher: WasmHasher, maxChunk: number) {
    this.#hasher = hasher;
    this.#maxChunk = maxChunk;
  }

  update(bytes: Uint8Array): void {
    for (let offset = 0; offset < bytes.length; offset += this.#maxChunk) {
      const piece = bytes.subarray(offset, Math.min(offset + this.#maxChunk, bytes.length));
      // A fresh view every time: growing WASM memory detaches old views.
      const view = asByteView(this.#hasher.inputView(piece.length), piece.length);
      view.set(piece);
      if (!this.#hasher.update(piece.length)) {
        throw new EngineError('update_rejected');
      }
    }
  }

  /** Finishes the digest (64 lowercase hex characters) and resets the hasher. */
  digestHex(): string {
    return this.#hasher.finishHex();
  }

  /** Bytes hashed since the last reset; exact up to 2^53. */
  get bytesProcessed(): number {
    return this.#hasher.bytesProcessed();
  }

  reset(): void {
    this.#hasher.reset();
  }

  /** Frees the chunk buffer inside WASM memory (it is re-created on demand). */
  releaseBuffer(): void {
    this.#hasher.releaseBuffer();
  }

  dispose(): void {
    if (!this.#hasher.isDeleted()) {
      this.#hasher.delete();
    }
  }
}

/** A loaded signature database (C++ SignatureDb). Call dispose() when done. */
export class SignatureDatabase {
  readonly #db: WasmDatabase;

  /** @internal Use Engine.createDatabase(). */
  constructor(db: WasmDatabase) {
    this.#db = db;
  }

  /**
   * Validates and loads a database file. On failure the previously loaded
   * database (if any) stays in use.
   */
  load(bytes: Uint8Array, options: { presizeTable?: boolean } = {}): DbLoadOutcome {
    if (bytes.length > MAX_DB_BYTES) {
      return { ok: false, error: 'too_large' };
    }
    const view = asByteView(this.#db.stagingView(bytes.length), bytes.length);
    view.set(bytes);
    const result = this.#db.load(options.presizeTable ?? true);
    if (result === 'ok') {
      return { ok: true };
    }
    return { ok: false, error: DB_LOAD_ERRORS.has(result) ? (result as DbLoadError) : 'internal' };
  }

  get loaded(): boolean {
    return this.#db.loaded();
  }

  info(): DatabaseInfo | null {
    const info = this.#db.info();
    if (!info.loaded) {
      return null;
    }
    return {
      formatVersion: info.formatVersion,
      flags: info.flags,
      sample: info.sample,
      entryCount: info.entryCount,
      familyCount: info.familyCount,
      generatedAt: info.generatedAt,
      source: asString(info.source),
      integrity: asString(info.integrity),
    };
  }

  stats(): TableStats {
    return this.#db.stats();
  }

  /**
   * Looks up one SHA-256 given as 64 hex characters (either case). Throws
   * when no database is loaded: "not found in nothing" is not an answer.
   */
  lookup(hex: string): LookupResult {
    if (!this.#db.loaded()) {
      throw new EngineError('no_database');
    }
    const match = this.#db.lookupHex(hex);
    if (!match.valid) {
      return { valid: false };
    }
    if (!match.found) {
      return { valid: true, found: false };
    }
    const family = asString(match.family);
    return {
      valid: true,
      found: true,
      family: family === '' ? null : family,
      firstSeen: dayToIsoDate(match.firstSeenDay),
    };
  }

  /** Bucket index of a digest in the hash table, or null. */
  bucketOf(hex: string): number | null {
    const bucket = this.#db.bucketOfHex(hex);
    return bucket === NO_BUCKET ? null : bucket;
  }

  /** Digests stored in one bucket, newest first. */
  chain(bucket: number, limit = 64): string[] {
    if (!Number.isInteger(bucket) || bucket < 0 || bucket >= NO_BUCKET) {
      return [];
    }
    const capped = Number.isFinite(limit) ? Math.max(0, Math.min(Math.trunc(limit), 1024)) : 0;
    const raw: unknown = this.#db.chainHex(bucket, capped);
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === 'string') : [];
  }

  /** Average lookup time measured inside WASM (no JS call overhead). */
  timeLookups(iterations: number): { hitNs: number; missNs: number } {
    const timing = this.#db.timeLookups(Math.max(1, Math.min(Math.trunc(iterations), 50_000_000)));
    return { hitNs: timing.hitNs, missNs: timing.missNs };
  }

  dispose(): void {
    if (!this.#db.isDeleted()) {
      this.#db.delete();
    }
  }
}

export interface Engine {
  readonly abiVersion: number;
  readonly dbFormatVersion: number;
  createHasher(): Sha256Hasher;
  createDatabase(): SignatureDatabase;
}

/** Instantiates the WebAssembly module. */
export async function loadEngine(): Promise<Engine> {
  let wasm: MainModule;
  try {
    wasm = await createXqCore();
  } catch (error: unknown) {
    throw new EngineError('wasm_load_failed', error instanceof Error ? error.message : String(error));
  }
  const abiVersion = wasm.engineAbiVersion();
  if (abiVersion !== ENGINE_ABI_VERSION) {
    // A stale cached .wasm next to newer JavaScript (or the reverse).
    throw new EngineError('abi_mismatch', `engine ABI ${abiVersion}, expected ${ENGINE_ABI_VERSION}`);
  }
  const maxChunk = wasm.maxChunkBytes();
  return {
    abiVersion,
    dbFormatVersion: wasm.dbFormatVersion(),
    createHasher: () => new Sha256Hasher(new wasm.Hasher(), maxChunk),
    createDatabase: () => new SignatureDatabase(new wasm.Database()),
  };
}
