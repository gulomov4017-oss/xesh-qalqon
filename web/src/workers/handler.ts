// The scan worker's logic, separate from the Worker global so it can be
// unit-tested in Node with the real WebAssembly engine.
//
// Ordering: database loads and scan jobs run one at a time, in arrival order
// (they share one hasher and one database). Cancel, status and lookups are
// answered immediately; lookups only read the database.

import { EngineError, HISTOGRAM_SLOTS, type Engine, type LookupResult } from '../core/engine';
import { DbFetchFailure, fetchDatabase, resolveManifestUrl, type FetchLike } from '../db/fetch-db';
import type { DbManifest } from '../db/manifest';
import { parseRequest, routingIds, type WorkerRequest, type WorkerResponse } from '../scan/protocol';
import { DEFAULT_YIELD_INTERVAL_MS, scanFile, yieldToEventLoop } from '../scan/scan-engine';

export interface HandlerOptions {
  readonly chunkSize?: number;
  readonly progressIntervalMs?: number;
  readonly yieldIntervalMs?: number;
  readonly now?: () => number;
  /** For load-db-url. Default: the global fetch. */
  readonly fetch?: FetchLike;
  /** The only origin load-db-url may fetch from. Default: the worker's own. */
  readonly origin?: string;
}

function defaultOrigin(): string {
  const location = (globalThis as { location?: { origin?: unknown } }).location;
  return typeof location?.origin === 'string' ? location.origin : 'null';
}

export type Post = (message: WorkerResponse, transfer?: Transferable[]) => void;

export function createHandler(engine: Engine, post: Post, options: HandlerOptions = {}): (data: unknown) => void {
  const hasher = engine.createHasher();
  const database = engine.createDatabase();
  const now = options.now ?? (() => performance.now());

  const queuedJobs = new Set<number>();
  const cancelledJobs = new Set<number>();
  let queue: Promise<void> = Promise.resolve();

  const enqueue = (task: () => Promise<void> | void): void => {
    queue = queue.then(task).catch(() => {
      // A task reports its own errors; this only keeps the chain alive.
    });
  };

  const fetchFn: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
  const origin = options.origin ?? defaultOrigin();

  const loadBytes = (requestId: number, bytes: Uint8Array, presizeTable: boolean, manifest: DbManifest | null): void => {
    const start = now();
    const outcome = database.load(bytes, { presizeTable });
    const loadMs = now() - start;
    const info = database.info();
    if (!outcome.ok || info === null) {
      post({ type: 'db-error', requestId, error: outcome.ok ? 'internal' : outcome.error });
      return;
    }
    post({ type: 'db-loaded', requestId, info, stats: database.stats(), loadMs, manifest });
  };

  const loadFromUrl = async (request: Extract<WorkerRequest, { type: 'load-db-url' }>): Promise<void> => {
    let fetched;
    try {
      fetched = await fetchDatabase(resolveManifestUrl(request.manifestUrl, origin), fetchFn);
    } catch (error: unknown) {
      post({
        type: 'db-error',
        requestId: request.requestId,
        error: error instanceof DbFetchFailure ? error.code : 'database_unavailable',
      });
      return;
    }
    // The header already matched the manifest (entries, families, sample
    // flag, integrity seal); the loader now verifies the seal over every
    // byte, so a database that loads is exactly the one described.
    loadBytes(request.requestId, fetched.bytes, request.presizeTable, fetched.manifest);
  };

  const runScan = async (request: Extract<WorkerRequest, { type: 'scan' }>): Promise<void> => {
    const { jobId } = request;
    const chunkSize = request.chunkSize ?? options.chunkSize;
    const start = now();
    const isCancelled = (): boolean => cancelledJobs.has(jobId);
    const lookup = database.loaded ? (hex: string): LookupResult => database.lookup(hex) : null;
    const yieldInterval = options.yieldIntervalMs ?? DEFAULT_YIELD_INTERVAL_MS;
    let lastYield = now();
    let bytes = 0;
    let files = 0;
    try {
      for (const item of request.files) {
        // Many small files can each finish without the event loop getting a
        // turn; yield between files too, so "cancel" is seen promptly.
        if (now() - lastYield >= yieldInterval) {
          await yieldToEventLoop();
          lastYield = now();
        }
        const result = await scanFile(item.id, item.file, {
          hasher,
          lookup,
          isCancelled,
          onProgress: (progress) => {
            post({ type: 'progress', jobId, progress });
          },
          ...(chunkSize === undefined ? {} : { chunkSize }),
          ...(options.progressIntervalMs === undefined ? {} : { progressIntervalMs: options.progressIntervalMs }),
          ...(options.yieldIntervalMs === undefined ? {} : { yieldIntervalMs: options.yieldIntervalMs }),
          now,
        });
        if (result.sha256 !== null) {
          bytes += result.size;
        }
        files += 1;
        post({ type: 'file-result', jobId, result });
      }
    } finally {
      post({
        type: 'job-done',
        jobId,
        summary: { cancelled: isCancelled(), files, bytes, elapsedMs: now() - start },
      });
      queuedJobs.delete(jobId);
      cancelledJobs.delete(jobId);
    }
  };

  const lookupAll = (request: Extract<WorkerRequest, { type: 'lookup' }>): void => {
    if (!database.loaded) {
      post({ type: 'request-error', requestId: request.requestId, jobId: null, code: 'no-database' });
      return;
    }
    let results: LookupResult[];
    try {
      results = request.hashes.map((hex) => database.lookup(hex.trim()));
    } catch (error: unknown) {
      const code = error instanceof EngineError && error.code === 'no_database' ? 'no-database' : 'engine-failed';
      post({ type: 'request-error', requestId: request.requestId, jobId: null, code });
      return;
    }
    post({ type: 'lookup-result', requestId: request.requestId, results });
  };

  /** Runs a read-only request now; engine errors become request-error. */
  const answer = (requestId: number, needsDatabase: boolean, reply: () => WorkerResponse): void => {
    if (needsDatabase && !database.loaded) {
      post({ type: 'request-error', requestId, jobId: null, code: 'no-database' });
      return;
    }
    let message: WorkerResponse;
    try {
      message = reply();
    } catch (error: unknown) {
      const code = error instanceof EngineError && error.code === 'no_database' ? 'no-database' : 'engine-failed';
      post({ type: 'request-error', requestId, jobId: null, code });
      return;
    }
    post(message);
  };

  return (data: unknown): void => {
    const request = parseRequest(data);
    if (request === null) {
      const { requestId, jobId } = routingIds(data);
      post({ type: 'request-error', requestId, jobId, code: 'bad-request' });
      return;
    }
    switch (request.type) {
      case 'load-db':
        enqueue(() => {
          loadBytes(request.requestId, new Uint8Array(request.bytes), request.presizeTable, null);
        });
        break;
      case 'load-db-url':
        enqueue(() => loadFromUrl(request));
        break;
      case 'scan':
        queuedJobs.add(request.jobId);
        enqueue(() => runScan(request));
        break;
      case 'cancel':
        // Only remember jobs that exist, so the set cannot grow without bound.
        if (queuedJobs.has(request.jobId)) {
          cancelledJobs.add(request.jobId);
        }
        break;
      case 'lookup':
        lookupAll(request);
        break;
      case 'table-report':
        answer(request.requestId, true, () => ({
          type: 'table-report',
          requestId: request.requestId,
          stats: database.stats(),
          histogram: database.chainHistogram(HISTOGRAM_SLOTS),
        }));
        break;
      case 'time-lookups':
        answer(request.requestId, true, () => ({
          type: 'lookup-timing',
          requestId: request.requestId,
          ...database.timeLookups(request.iterations),
          iterations: request.iterations,
        }));
        break;
      case 'trace':
        answer(request.requestId, true, () => ({
          type: 'trace-result',
          requestId: request.requestId,
          trace: database.trace(request.hash, (hex) => engine.lab.bucketKeyDecimal(hex)),
        }));
        break;
      case 'hash-dos':
        answer(request.requestId, false, () => ({
          type: 'hash-dos-result',
          requestId: request.requestId,
          result: engine.lab.hashDos(request.blocks),
        }));
        break;
      case 'demo-table':
        answer(request.requestId, false, () => ({
          type: 'demo-table-result',
          requestId: request.requestId,
          demo: engine.lab.demoTable(request.words, request.initialBuckets),
        }));
        break;
      case 'db-status':
        post({
          type: 'db-status',
          requestId: request.requestId,
          info: database.info(),
          stats: database.loaded ? database.stats() : null,
        });
        break;
    }
  };
}
