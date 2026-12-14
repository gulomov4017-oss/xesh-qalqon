// Scanning files: chunked reading, read-ahead, progress, cancel, errors and
// the three verdicts, with the real WebAssembly engine.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadEngine, type Engine, type LookupResult, type SignatureDatabase, type Sha256Hasher } from '../../src/core/engine';
import {
  hashBlob,
  scanFile,
  throughputMBps,
  type FileProgress,
  type ReadableBlob,
  type ScanContext,
} from '../../src/scan/scan-engine';
import { fillPattern, webCryptoSha256, webCryptoSha256Hex, writeDb } from '../support/db-writer';

const encoder = new TextEncoder();
const KNOWN_CONTENT = encoder.encode('xesh-qalqon synthetic sample 1');
const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

let engine: Engine;
let hasher: Sha256Hasher;
let db: SignatureDatabase;
let lookup: (hex: string) => LookupResult;

beforeAll(async () => {
  engine = await loadEngine();
  hasher = engine.createHasher();
  db = engine.createDatabase();
  const file = await writeDb({
    entries: [{ digest: await webCryptoSha256(KNOWN_CONTENT), family: 'Synthetic.TestOnly', firstSeenDay: 20_000 }],
  });
  expect(db.load(file).ok).toBe(true);
  lookup = (hex) => db.lookup(hex);
});

afterAll(() => {
  hasher.dispose();
  db.dispose();
});

function context(overrides: Partial<ScanContext> = {}): ScanContext {
  return { hasher, lookup, isCancelled: () => false, ...overrides };
}

/** A blob that records how its chunks are read. */
class InstrumentedBlob implements ReadableBlob {
  readonly size: number;
  reads: [number, number][] = [];
  outstanding = 0;
  maxOutstanding = 0;
  readonly #data: Uint8Array;

  constructor(data: Uint8Array) {
    this.#data = data;
    this.size = data.length;
  }

  slice(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> } {
    return {
      arrayBuffer: async () => {
        this.reads.push([start, end]);
        this.outstanding += 1;
        this.maxOutstanding = Math.max(this.maxOutstanding, this.outstanding);
        await new Promise((resolve) => setTimeout(resolve, 1));
        this.outstanding -= 1;
        return this.#data.slice(start, end).buffer;
      },
    };
  }
}

describe('verdicts', () => {
  it('a file whose hash is in the database is "known malicious"', async () => {
    const result = await scanFile(1, new Blob([KNOWN_CONTENT]), context());
    expect(result).toMatchObject({
      id: 1,
      verdict: 'known-malicious',
      sha256: await webCryptoSha256Hex(KNOWN_CONTENT),
      family: 'Synthetic.TestOnly',
      firstSeen: '2024-10-04',
      errorCode: null,
      size: KNOWN_CONTENT.length,
    });
  });

  it('a file not in the database is only "not in known-malware list"', async () => {
    const data = encoder.encode('an ordinary document');
    const result = await scanFile(2, new Blob([data]), context());
    expect(result).toMatchObject({
      verdict: 'not-in-list',
      sha256: await webCryptoSha256Hex(data),
      family: null,
      errorCode: null,
    });
  });

  it('an empty file is hashed like any other', async () => {
    const result = await scanFile(3, new Blob([]), context());
    expect(result).toMatchObject({ verdict: 'not-in-list', sha256: EMPTY_SHA256, size: 0, mbPerSecond: null });
  });

  it('without a database the result is an error, not "not in list"', async () => {
    const result = await scanFile(4, new Blob([KNOWN_CONTENT]), context({ lookup: null }));
    expect(result).toMatchObject({
      verdict: 'error',
      errorCode: 'no-database',
      sha256: await webCryptoSha256Hex(KNOWN_CONTENT),
    });
  });
});

describe('chunked reading', () => {
  it('hashes a 10 MiB + 3 file in 4 MiB chunks, reading at most one chunk ahead', async () => {
    const data = fillPattern(new Uint8Array(10 * 1024 * 1024 + 3), 1);
    const blob = new InstrumentedBlob(data);
    const progress: FileProgress[] = [];
    const result = await scanFile(5, blob, context({ onProgress: (p) => progress.push(p), progressIntervalMs: 0 }));

    expect(result.sha256).toBe(await webCryptoSha256Hex(data));
    const MiB = 1024 * 1024;
    expect(blob.reads).toEqual([
      [0, 4 * MiB],
      [4 * MiB, 8 * MiB],
      [8 * MiB, 10 * MiB + 3],
    ]);
    expect(blob.maxOutstanding).toBeLessThanOrEqual(2);
    expect(progress.map((p) => p.bytesDone)).toEqual([4 * MiB, 8 * MiB, 10 * MiB + 3]);
    expect(progress.every((p) => p.bytesTotal === data.length && p.id === 5)).toBe(true);
    expect(result.mbPerSecond).toBeGreaterThan(0);
  });

  it('gives the same digest for any chunk size', async () => {
    const data = fillPattern(new Uint8Array(100_003), 2);
    const expected = await webCryptoSha256Hex(data);
    for (const chunkSize of [63, 64, 65, 1000, 65_536, 100_003, 1_000_000]) {
      const digest = await hashBlob(new Blob([data]), hasher, { chunkSize, isCancelled: () => false });
      expect(digest, `chunk ${chunkSize}`).toBe(expected);
    }
    const small = data.subarray(0, 300);
    const oneByteChunks = await hashBlob(new Blob([small]), hasher, { chunkSize: 1, isCancelled: () => false });
    expect(oneByteChunks).toBe(await webCryptoSha256Hex(small));
  });

  it('throttles progress messages', async () => {
    let clock = 0;
    const progress: FileProgress[] = [];
    const data = new Uint8Array(1000);
    await scanFile(6, new Blob([data]), context({
      chunkSize: 10,
      progressIntervalMs: 100,
      yieldIntervalMs: Number.POSITIVE_INFINITY,
      now: () => (clock += 7), // every call advances the clock by 7 ms
      onProgress: (p) => progress.push(p),
    }));
    // 100 chunks, but only about one message per 100 ms of clock plus the last.
    expect(progress.length).toBeGreaterThan(3);
    expect(progress.length).toBeLessThan(20);
    expect(progress.at(-1)?.bytesDone).toBe(1000);
  });

  it('rejects an invalid chunk size', async () => {
    await expect(hashBlob(new Blob([]), hasher, { chunkSize: 0, isCancelled: () => false })).rejects.toThrow(RangeError);
  });
});

describe('cancel and failures', () => {
  it('cancel stops between chunks, returns "cancelled", and leaves the hasher clean', async () => {
    const data = fillPattern(new Uint8Array(1_000_000), 4);
    const blob = new InstrumentedBlob(data);
    let chunks = 0;
    const result = await scanFile(7, blob, context({
      chunkSize: 100_000,
      progressIntervalMs: 0,
      isCancelled: () => chunks >= 2,
      onProgress: () => {
        chunks += 1;
      },
    }));
    expect(result).toMatchObject({ verdict: 'error', errorCode: 'cancelled', sha256: null, mbPerSecond: null });
    expect(blob.reads.length).toBeLessThanOrEqual(4);

    const next = await scanFile(8, new Blob([KNOWN_CONTENT]), context());
    expect(next.verdict).toBe('known-malicious');
  });

  it('a read error becomes "read-failed" and does not affect the next file', async () => {
    const broken: ReadableBlob = {
      size: 300,
      slice: (start) => ({
        arrayBuffer: () => (start === 0 ? Promise.resolve(new ArrayBuffer(100)) : Promise.reject(new Error('NotReadableError'))),
      }),
    };
    const result = await scanFile(9, broken, context({ chunkSize: 100 }));
    expect(result).toMatchObject({ verdict: 'error', errorCode: 'read-failed', sha256: null });

    const next = await scanFile(10, new Blob([KNOWN_CONTENT]), context());
    expect(next.verdict).toBe('known-malicious');
  });

  it('a file that changes size while being read is "read-failed"', async () => {
    const shrinking: ReadableBlob = {
      size: 300,
      slice: (start, end) => ({
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(start === 200 ? end - start - 1 : end - start)),
      }),
    };
    const result = await scanFile(11, shrinking, context({ chunkSize: 100 }));
    expect(result).toMatchObject({ verdict: 'error', errorCode: 'read-failed' });
  });

  it('a failing lookup becomes "engine-failed" but keeps the hash', async () => {
    const result = await scanFile(12, new Blob([KNOWN_CONTENT]), context({
      lookup: () => {
        throw new Error('boom');
      },
    }));
    expect(result).toMatchObject({ verdict: 'error', errorCode: 'engine-failed' });
    expect(result.sha256).toHaveLength(64);
  });
});

describe('throughput', () => {
  it('is MB (10^6 bytes) per second, null when not measurable', () => {
    expect(throughputMBps(200_000_000, 1000)).toBe(200);
    expect(throughputMBps(0, 1000)).toBeNull();
    expect(throughputMBps(100, 0)).toBeNull();
  });
});
