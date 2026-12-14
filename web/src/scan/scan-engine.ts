// Scanning one file: read it in chunks, hash it in C++, look the digest up.
//
// Pure logic with injected dependencies, so it runs the same in the worker
// and in Node unit tests. Memory stays bounded for any file size: at most two
// chunks (the one being hashed and the one being read ahead) are alive.

import { EngineError, type LookupResult } from '../core/engine';

/** 4 MiB: large enough that per-chunk overhead is noise, small enough for
 * smooth progress and quick cancel. Measured in docs/adr/0005-chunk-size.md. */
export const DEFAULT_CHUNK_SIZE = 4 * 1024 * 1024;
export const DEFAULT_PROGRESS_INTERVAL_MS = 100;
/** How often a long hash pauses so the worker can receive "cancel". */
export const DEFAULT_YIELD_INTERVAL_MS = 10;

/** The only three outcomes the site ever reports. There is no "safe". */
export type Verdict = 'known-malicious' | 'not-in-list' | 'error';

export type ScanErrorCode =
  | 'read-failed' // the browser could not read the file, or it changed while reading
  | 'cancelled'
  | 'no-database' // hashed, but there is no database to compare against
  | 'engine-failed';

export interface FileResult {
  readonly id: number;
  readonly verdict: Verdict;
  readonly sha256: string | null;
  readonly family: string | null;
  readonly firstSeen: string | null;
  readonly errorCode: ScanErrorCode | null;
  readonly size: number;
  readonly elapsedMs: number;
  /** Hashing throughput in MB/s (10^6 bytes), null when not meaningful. */
  readonly mbPerSecond: number | null;
}

export interface FileProgress {
  readonly id: number;
  readonly bytesDone: number;
  readonly bytesTotal: number;
  readonly mbPerSecond: number | null;
}

/** What scanning needs from the hasher (Sha256Hasher implements it). */
export interface ChunkHasher {
  update(bytes: Uint8Array): void;
  digestHex(): string;
  reset(): void;
}

/** Looks a digest up, or is null when no database is loaded. */
export type LookupFn = ((hex: string) => LookupResult) | null;

/** The parts of Blob that scanning uses. */
export interface ReadableBlob {
  readonly size: number;
  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

export interface ScanContext {
  readonly hasher: ChunkHasher;
  readonly lookup: LookupFn;
  readonly isCancelled: () => boolean;
  readonly onProgress?: (progress: FileProgress) => void;
  readonly chunkSize?: number;
  readonly progressIntervalMs?: number;
  readonly yieldIntervalMs?: number;
  readonly now?: () => number;
}

class ReadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReadError';
  }
}

export function throughputMBps(bytes: number, elapsedMs: number): number | null {
  if (bytes <= 0 || elapsedMs <= 0) {
    return null;
  }
  return bytes / 1e6 / (elapsedMs / 1000);
}

/**
 * Lets queued events (such as a "cancel" message) run. Reads of in-memory
 * blobs can complete as microtasks, and a loop of microtasks never gives
 * the event loop a turn. A MessageChannel round trip is a real task, and
 * unlike setTimeout(0) it is not clamped to 4 ms.
 */
export function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      channel.port2.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

function readChunk(blob: ReadableBlob, start: number, end: number): Promise<ArrayBuffer> {
  return blob
    .slice(start, end)
    .arrayBuffer()
    .then(
      (buffer) => {
        if (buffer.byteLength !== end - start) {
          // The file shrank or grew after it was selected.
          throw new ReadError('file changed while it was being read');
        }
        return buffer;
      },
      (error: unknown) => {
        throw new ReadError(error instanceof Error ? error.message : 'read failed');
      },
    );
}

/**
 * Hashes a blob chunk by chunk. Returns the hex digest, or null if cancelled.
 * Throws ReadError or EngineError.
 */
export async function hashBlob(
  blob: ReadableBlob,
  hasher: ChunkHasher,
  options: {
    chunkSize: number;
    isCancelled: () => boolean;
    onChunk?: (bytesDone: number) => void;
    yieldIntervalMs?: number;
    now?: () => number;
  },
): Promise<string | null> {
  const { chunkSize, isCancelled, onChunk } = options;
  const yieldInterval = options.yieldIntervalMs ?? DEFAULT_YIELD_INTERVAL_MS;
  const now = options.now ?? (() => performance.now());
  let lastYield = now();
  if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
    throw new RangeError('chunkSize must be a positive integer');
  }
  const size = blob.size;
  hasher.reset();

  let offset = 0;
  let next: Promise<ArrayBuffer> | null = size > 0 ? readChunk(blob, 0, Math.min(chunkSize, size)) : null;
  try {
    while (next !== null) {
      const buffer = await next;
      offset += buffer.byteLength;
      // Read ahead: the browser fetches the next chunk while C++ hashes this one.
      next = offset < size ? readChunk(blob, offset, Math.min(offset + chunkSize, size)) : null;
      if (isCancelled()) {
        hasher.reset();
        return null;
      }
      hasher.update(new Uint8Array(buffer));
      onChunk?.(offset);
      if (next !== null && now() - lastYield >= yieldInterval) {
        await yieldToEventLoop();
        lastYield = now();
      }
    }
  } finally {
    // If we leave early, a read-ahead may still fail later; nobody awaits it.
    next?.catch(() => undefined);
  }
  if (isCancelled()) {
    hasher.reset();
    return null;
  }
  return hasher.digestHex();
}

/** Scans one file and returns its result. Never throws. */
export async function scanFile(id: number, blob: ReadableBlob, context: ScanContext): Promise<FileResult> {
  const now = context.now ?? (() => performance.now());
  const chunkSize = context.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const interval = context.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS;
  const size = blob.size;
  const start = now();
  let lastProgress = -Infinity;

  const result = (
    verdict: Verdict,
    fields: Partial<Pick<FileResult, 'sha256' | 'family' | 'firstSeen' | 'errorCode'>> = {},
  ): FileResult => {
    const elapsedMs = now() - start;
    const hashed = fields.sha256 !== undefined && fields.sha256 !== null;
    return {
      id,
      verdict,
      sha256: fields.sha256 ?? null,
      family: fields.family ?? null,
      firstSeen: fields.firstSeen ?? null,
      errorCode: fields.errorCode ?? null,
      size,
      elapsedMs,
      mbPerSecond: hashed ? throughputMBps(size, elapsedMs) : null,
    };
  };

  let digest: string | null;
  try {
    digest = await hashBlob(blob, context.hasher, {
      chunkSize,
      isCancelled: context.isCancelled,
      now,
      ...(context.yieldIntervalMs === undefined ? {} : { yieldIntervalMs: context.yieldIntervalMs }),
      onChunk: (bytesDone) => {
        const t = now();
        if (context.onProgress && (t - lastProgress >= interval || bytesDone === size)) {
          lastProgress = t;
          context.onProgress({
            id,
            bytesDone,
            bytesTotal: size,
            mbPerSecond: throughputMBps(bytesDone, t - start),
          });
        }
      },
    });
  } catch (error: unknown) {
    context.hasher.reset();
    if (error instanceof EngineError) {
      return result('error', { errorCode: 'engine-failed' });
    }
    if (error instanceof ReadError) {
      return result('error', { errorCode: 'read-failed' });
    }
    return result('error', { errorCode: 'engine-failed' });
  }

  if (digest === null) {
    return result('error', { errorCode: 'cancelled' });
  }
  if (context.lookup === null) {
    // We know the hash but have nothing to compare it with: not a verdict.
    return result('error', { sha256: digest, errorCode: 'no-database' });
  }

  let match: LookupResult;
  try {
    match = context.lookup(digest);
  } catch {
    return result('error', { sha256: digest, errorCode: 'engine-failed' });
  }
  if (!match.valid) {
    return result('error', { sha256: digest, errorCode: 'engine-failed' });
  }
  if (match.found) {
    return result('known-malicious', { sha256: digest, family: match.family, firstSeen: match.firstSeen });
  }
  return result('not-in-list', { sha256: digest });
}
