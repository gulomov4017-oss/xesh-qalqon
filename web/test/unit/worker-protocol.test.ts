// The worker's message handler and the page-side client, connected through
// an in-process stand-in for a Worker. The engine is the real WebAssembly one.

import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { loadEngine, type Engine } from '../../src/core/engine';
import {
  MAX_CHUNK_SIZE,
  MAX_HASH_STRING,
  MAX_LOOKUP_HASHES,
  MAX_URL_LENGTH,
  MIN_CHUNK_SIZE,
  parseRequest,
  type WorkerResponse,
} from '../../src/scan/protocol';
import { ScanClient, ScanClientError, type WorkerLike } from '../../src/scan/scan-client';
import type { FileResult } from '../../src/scan/scan-engine';
import { createHandler } from '../../src/workers/handler';
import golden from '../../../testdata/db-v1-golden.json';
import { bytesToHex, fillPattern, webCryptoSha256, webCryptoSha256Hex, writeDb } from '../support/db-writer';
import { fakeFetch, goldenManifest, MANIFEST_URL, ORIGIN, servedGolden, type FakeFetch } from '../support/published-db';

const encoder = new TextEncoder();
const KNOWN = encoder.encode('xesh-qalqon synthetic sample 2');

let engine: Engine;
let knownHex: string;
let dbFile: Uint8Array;

beforeAll(async () => {
  engine = await loadEngine();
  knownHex = await webCryptoSha256Hex(KNOWN);
  dbFile = await writeDb({ entries: [{ digest: await webCryptoSha256(KNOWN), family: 'Synthetic.TestOnly' }] });
});

/** Runs the real handler behind the WorkerLike interface, asynchronously
 * like a real worker. */
class InProcessWorker implements WorkerLike {
  readonly sent: { message: unknown; transfer: Transferable[] }[] = [];
  readonly #messageListeners: ((event: MessageEvent<unknown>) => void)[] = [];
  readonly #handle: (data: unknown) => void;
  terminated = false;

  constructor(
    options: { chunkSize?: number; yieldIntervalMs?: number; failStart?: boolean; fetch?: FakeFetch } = {},
  ) {
    const deliver = (message: WorkerResponse): void => {
      setTimeout(() => {
        if (!this.terminated) {
          for (const listener of this.#messageListeners) {
            listener({ data: message } as MessageEvent<unknown>);
          }
        }
      }, 0);
    };
    this.#handle = createHandler(engine, deliver, {
      progressIntervalMs: 0,
      origin: ORIGIN,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.chunkSize === undefined ? {} : { chunkSize: options.chunkSize }),
      ...(options.yieldIntervalMs === undefined ? {} : { yieldIntervalMs: options.yieldIntervalMs }),
    });
    deliver(
      options.failStart === true
        ? { type: 'fatal', code: 'wasm_load_failed' }
        : { type: 'ready', abiVersion: engine.abiVersion, dbFormatVersion: engine.dbFormatVersion },
    );
  }

  postMessage(message: unknown, transfer: Transferable[]): void {
    this.sent.push({ message, transfer });
    setTimeout(() => {
      this.#handle(message);
    }, 0);
  }

  addEventListener(type: 'message' | 'error', listener: (event: never) => void): void {
    if (type === 'message') {
      this.#messageListeners.push(listener as (event: MessageEvent<unknown>) => void);
    }
  }

  terminate(): void {
    this.terminated = true;
  }
}

const clients: ScanClient[] = [];
function newClient(worker = new InProcessWorker()): { client: ScanClient; worker: InProcessWorker } {
  const client = new ScanClient(worker);
  clients.push(client);
  return { client, worker };
}

afterEach(() => {
  for (const client of clients.splice(0)) {
    client.terminate();
  }
});

describe('request validation', () => {
  it('accepts well-formed requests', () => {
    expect(parseRequest({ type: 'cancel', jobId: 3 })).toEqual({ type: 'cancel', jobId: 3 });
    expect(parseRequest({ type: 'lookup', requestId: 1, hashes: ['ab'] })).toEqual({
      type: 'lookup',
      requestId: 1,
      hashes: ['ab'],
    });
    const blob = new Blob(['x']);
    expect(parseRequest({ type: 'scan', jobId: 1, files: [{ id: 0, file: blob }] })).toEqual({
      type: 'scan',
      jobId: 1,
      files: [{ id: 0, file: blob }],
    });
    expect(parseRequest({ type: 'load-db', requestId: 2, bytes: new ArrayBuffer(4) })).toMatchObject({
      presizeTable: true,
    });
    expect(parseRequest({ type: 'load-db-url', requestId: 3, manifestUrl: MANIFEST_URL })).toEqual({
      type: 'load-db-url',
      requestId: 3,
      manifestUrl: MANIFEST_URL,
      presizeTable: true,
    });
    expect(parseRequest({ type: 'scan', jobId: 1, files: [], chunkSize: MIN_CHUNK_SIZE })).toMatchObject({
      chunkSize: MIN_CHUNK_SIZE,
    });
    expect(parseRequest({ type: 'scan', jobId: 1, files: [], chunkSize: MAX_CHUNK_SIZE })).toMatchObject({
      chunkSize: MAX_CHUNK_SIZE,
    });
  });

  it.each([
    ['null', null],
    ['a string', 'scan'],
    ['no type', {}],
    ['unknown type', { type: 'exec', code: 'alert(1)' }],
    ['negative id', { type: 'cancel', jobId: -1 }],
    ['fractional id', { type: 'cancel', jobId: 1.5 }],
    ['files not an array', { type: 'scan', jobId: 1, files: 'x' }],
    ['file without slice', { type: 'scan', jobId: 1, files: [{ id: 1, file: { size: 3 } }] }],
    ['file with negative size', { type: 'scan', jobId: 1, files: [{ id: 1, file: { size: -1, slice: () => null } }] }],
    ['hash not a string', { type: 'lookup', requestId: 1, hashes: [1] }],
    ['hash too long', { type: 'lookup', requestId: 1, hashes: ['a'.repeat(MAX_HASH_STRING + 1)] }],
    ['too many hashes', { type: 'lookup', requestId: 1, hashes: new Array<string>(MAX_LOOKUP_HASHES + 1).fill('') }],
    ['bytes not an ArrayBuffer', { type: 'load-db', requestId: 1, bytes: [1, 2, 3] }],
    ['chunk size too small', { type: 'scan', jobId: 1, files: [], chunkSize: MIN_CHUNK_SIZE - 1 }],
    ['chunk size too large', { type: 'scan', jobId: 1, files: [], chunkSize: MAX_CHUNK_SIZE + 1 }],
    ['chunk size not an integer', { type: 'scan', jobId: 1, files: [], chunkSize: MIN_CHUNK_SIZE + 0.5 }],
    ['chunk size as text', { type: 'scan', jobId: 1, files: [], chunkSize: '4194304' }],
    ['manifest URL not a string', { type: 'load-db-url', requestId: 1, manifestUrl: new URL(MANIFEST_URL) }],
    ['manifest URL too long', { type: 'load-db-url', requestId: 1, manifestUrl: `${MANIFEST_URL}?${'a'.repeat(MAX_URL_LENGTH)}` }],
  ])('rejects %s', (_name, message) => {
    expect(parseRequest(message)).toBeNull();
  });

  it('answers a malformed request with bad-request instead of crashing', () => {
    const replies: WorkerResponse[] = [];
    const handle = createHandler(engine, (message) => replies.push(message));
    handle({ type: 'lookup', requestId: 7, hashes: [42] });
    handle('garbage');
    expect(replies).toEqual([
      { type: 'request-error', requestId: 7, jobId: null, code: 'bad-request' },
      { type: 'request-error', requestId: null, jobId: null, code: 'bad-request' },
    ]);
  });
});

describe('ScanClient with the worker handler', () => {
  it('starts, loads a database and reports it', async () => {
    const { client, worker } = newClient();
    await expect(client.ready).resolves.toEqual({ abiVersion: 1, dbFormatVersion: 1 });
    expect(await client.status()).toEqual({ info: null, stats: null });

    const bytes = dbFile.slice().buffer;
    const loaded = await client.loadDatabase(bytes);
    expect(loaded.info).toMatchObject({ entryCount: 1, sample: true });
    expect(loaded.stats.entries).toBe(1);
    expect(loaded.loadMs).toBeGreaterThanOrEqual(0);
    // The database buffer is transferred, not copied.
    expect(worker.sent.find((s) => (s.message as { type: string }).type === 'load-db')?.transfer).toEqual([bytes]);

    expect((await client.status()).info?.entryCount).toBe(1);
  });

  it('loads a published database from its manifest URL', async () => {
    const fetch = fakeFetch(await servedGolden());
    const { client } = newClient(new InProcessWorker({ fetch }));
    const loaded = await client.loadDatabaseFromUrl(new URL(MANIFEST_URL));
    expect(loaded.info).toMatchObject({ entryCount: 12, source: 'Golden v1', integrity: golden.expected.integrity });
    expect(loaded.manifest).toMatchObject({ file: 'golden-v1.bin', windowDays: 365, generatedAt: '2026-12-14T00:00:00Z' });
    const first = golden.entries[2];
    expect(first?.family).toBe('Троян.Тест');
    expect(await client.lookup([first?.digest ?? ''])).toEqual([
      { valid: true, found: true, family: 'Троян.Тест', firstSeen: '2024-01-01' },
    ]);
  });

  it('a published database that fails a check leaves the loaded one in place', async () => {
    const fetch = fakeFetch(await servedGolden({ ...goldenManifest(), entries: 13 }));
    const { client } = newClient(new InProcessWorker({ fetch }));
    await client.loadDatabase(dbFile.slice().buffer);
    await expect(client.loadDatabaseFromUrl(MANIFEST_URL)).rejects.toMatchObject({ code: 'database_mismatch' });
    expect((await client.status()).info).toMatchObject({ entryCount: 1 });
    expect(await client.lookup([knownHex])).toMatchObject([{ found: true, family: 'Synthetic.TestOnly' }]);
  });

  it('only fetches from its own origin', async () => {
    const fetch = fakeFetch(await servedGolden());
    const { client } = newClient(new InProcessWorker({ fetch }));
    for (const url of ['https://evil.example/db/manifest.json', 'not a url']) {
      await expect(client.loadDatabaseFromUrl(url)).rejects.toMatchObject({ code: 'bad_url' });
    }
    expect(fetch.calls).toEqual([]);
  });

  it('rejects a broken database with the loader\'s code', async () => {
    const { client } = newClient();
    await expect(client.loadDatabase(new ArrayBuffer(10))).rejects.toMatchObject({ code: 'too_small' });
  });

  it('scans files with progress and results, in order', async () => {
    const { client } = newClient(new InProcessWorker({ chunkSize: 1000 }));
    await client.loadDatabase(dbFile.slice().buffer);
    const big = fillPattern(new Uint8Array(5500), 8);
    const results: FileResult[] = [];
    const progress: number[] = [];
    const job = client.scan(
      [
        { id: 1, file: new Blob([KNOWN]) },
        { id: 2, file: new Blob([big]) },
      ],
      { onResult: (r) => results.push(r), onProgress: (p) => progress.push(p.bytesDone) },
    );
    const summary = await job.done;
    expect(summary).toMatchObject({ cancelled: false, files: 2, bytes: KNOWN.length + big.length });
    expect(results.map((r) => [r.id, r.verdict])).toEqual([
      [1, 'known-malicious'],
      [2, 'not-in-list'],
    ]);
    expect(results[0]?.sha256).toBe(knownHex);
    expect(results[1]?.sha256).toBe(await webCryptoSha256Hex(big));
    expect(progress).toContain(5500);
  });

  it('without a database, files are hashed but reported as errors', async () => {
    const { client } = newClient();
    const results: FileResult[] = [];
    await client.scan([{ id: 1, file: new Blob([KNOWN]) }], { onResult: (r) => results.push(r) }).done;
    expect(results[0]).toMatchObject({ verdict: 'error', errorCode: 'no-database', sha256: knownHex });
  });

  it('cancel stops the running job; the rest of its files are reported cancelled', async () => {
    const { client } = newClient(new InProcessWorker({ chunkSize: 64 * 1024, yieldIntervalMs: 0 }));
    await client.loadDatabase(dbFile.slice().buffer);
    const big = fillPattern(new Uint8Array(8 * 1024 * 1024), 9);
    const results: FileResult[] = [];
    let cancelled = false;
    const job = client.scan(
      [
        { id: 1, file: new Blob([big]) },
        { id: 2, file: new Blob([KNOWN]) },
      ],
      {
        onResult: (r) => results.push(r),
        onProgress: () => {
          if (!cancelled) {
            cancelled = true;
            job.cancel();
          }
        },
      },
    );
    const summary = await job.done;
    expect(summary.cancelled).toBe(true);
    expect(results.map((r) => r.errorCode)).toEqual(['cancelled', 'cancelled']);

    // The worker is still usable afterwards.
    const after: FileResult[] = [];
    await client.scan([{ id: 3, file: new Blob([KNOWN]) }], { onResult: (r) => after.push(r) }).done;
    expect(after[0]?.verdict).toBe('known-malicious');
  });

  it('cancel also stops a job of many small files', async () => {
    const { client } = newClient(new InProcessWorker({ yieldIntervalMs: 0 }));
    await client.loadDatabase(dbFile.slice().buffer);
    const files = Array.from({ length: 3000 }, (_, i) => ({ id: i, file: new Blob([`small file ${i}`]) }));
    const verdicts: (string | null)[] = [];
    let cancelled = false;
    const job = client.scan(files, {
      onResult: (r) => {
        verdicts.push(r.errorCode);
        if (!cancelled) {
          cancelled = true;
          job.cancel();
        }
      },
    });
    const summary = await job.done;
    expect(summary.cancelled).toBe(true);
    expect(verdicts).toHaveLength(3000);
    // Most files were never hashed: the cancel arrived long before the end.
    expect(verdicts.filter((code) => code === 'cancelled').length).toBeGreaterThan(2500);
  });

  it('jobs run one after another', async () => {
    const { client } = newClient(new InProcessWorker({ chunkSize: 1000 }));
    await client.loadDatabase(dbFile.slice().buffer);
    const order: string[] = [];
    const a = client.scan([{ id: 1, file: new Blob([fillPattern(new Uint8Array(50_000), 1)]) }], {
      onResult: () => order.push('a'),
    });
    const b = client.scan([{ id: 2, file: new Blob([KNOWN]) }], { onResult: () => order.push('b') });
    await Promise.all([a.done, b.done]);
    expect(order).toEqual(['a', 'b']);
  });

  it('looks up pasted hashes, trimming whitespace', async () => {
    const { client } = newClient();
    await expect(client.lookup([knownHex])).rejects.toMatchObject({ code: 'no-database' });
    await client.loadDatabase(dbFile.slice().buffer);
    const other = bytesToHex(new Uint8Array(32));
    const results = await client.lookup([`  ${knownHex.toUpperCase()}\r`, other, 'not a hash']);
    expect(results).toEqual([
      { valid: true, found: true, family: 'Synthetic.TestOnly', firstSeen: null },
      { valid: true, found: false },
      { valid: false },
    ]);
  });

  it('a worker that fails to start rejects everything with a clear code', async () => {
    const { client } = newClient(new InProcessWorker({ failStart: true }));
    await expect(client.ready).rejects.toBeInstanceOf(ScanClientError);
    await expect(client.ready).rejects.toMatchObject({ code: 'wasm_load_failed' });
    await expect(client.status()).rejects.toMatchObject({ code: 'wasm_load_failed' });
    await expect(client.scan([]).done).rejects.toMatchObject({ code: 'wasm_load_failed' });
  });

  it('terminate() rejects pending work', async () => {
    const { client } = newClient();
    const pending = client.status();
    client.terminate();
    await expect(pending).rejects.toMatchObject({ code: 'terminated' });
  });
});
