// Page-side client for the scan worker: turns the message protocol into
// promises and callbacks. The page never touches the engine directly.

import type { DatabaseInfo, DemoTable, HashDosResult, HashTrace, LookupResult, TableStats } from '../core/engine';
import type { DbManifest } from '../db/manifest';
import type { JobSummary, RequestErrorCode, WorkerRequest, WorkerResponse } from './protocol';
import type { FileProgress, FileResult, ReadableBlob } from './scan-engine';
import { trustedScriptUrl } from '../security/trusted-types';
import scanWorkerUrl from '../workers/scan.worker.ts?worker&url';

/** The part of Worker that the client uses (a fake can stand in for tests). */
export interface WorkerLike {
  postMessage(message: WorkerRequest, transfer: Transferable[]): void;
  addEventListener(type: 'message', listener: (event: MessageEvent<unknown>) => void): void;
  addEventListener(type: 'error', listener: (event: Event) => void): void;
  terminate(): void;
}

export function createScanWorker(): WorkerLike {
  // The URL goes through the Trusted Types policy (the CSP refuses a plain
  // string here); `?worker&url` still has Vite bundle the worker.
  return new Worker(trustedScriptUrl(scanWorkerUrl), { type: 'module', name: 'xq-scan' });
}

export class ScanClientError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.name = 'ScanClientError';
    this.code = code;
  }
}

export interface EngineReady {
  readonly abiVersion: number;
  readonly dbFormatVersion: number;
}

export interface DbLoaded {
  readonly info: DatabaseInfo;
  readonly stats: TableStats;
  readonly loadMs: number;
  /** Set when the database was loaded from a manifest URL. */
  readonly manifest: DbManifest | null;
}

export interface DbStatus {
  readonly info: DatabaseInfo | null;
  readonly stats: TableStats | null;
}

export interface TableReport {
  readonly stats: TableStats;
  readonly histogram: readonly number[];
}

export interface LookupTiming {
  readonly hitNs: number;
  readonly missNs: number;
  readonly iterations: number;
}

export interface ScanHandlers {
  readonly onProgress?: (progress: FileProgress) => void;
  readonly onResult?: (result: FileResult) => void;
  /** Only for measurements (64 KiB .. 64 MiB). */
  readonly chunkSize?: number;
}

export interface ScanJob {
  readonly jobId: number;
  readonly done: Promise<JobSummary>;
  cancel(): void;
}

interface Pending {
  resolve(message: WorkerResponse): void;
  reject(error: ScanClientError): void;
}

interface RunningJob {
  readonly handlers: ScanHandlers;
  resolve(summary: JobSummary): void;
  reject(error: ScanClientError): void;
}

function isResponse(data: unknown): data is WorkerResponse {
  return typeof data === 'object' && data !== null && typeof (data as { type?: unknown }).type === 'string';
}

export class ScanClient {
  readonly ready: Promise<EngineReady>;

  readonly #worker: WorkerLike;
  readonly #pending = new Map<number, Pending>();
  readonly #jobs = new Map<number, RunningJob>();
  #nextId = 1;
  #failure: ScanClientError | null = null;
  #resolveReady: (ready: EngineReady) => void = () => undefined;
  #rejectReady: (error: ScanClientError) => void = () => undefined;

  constructor(worker: WorkerLike = createScanWorker()) {
    this.#worker = worker;
    this.ready = new Promise<EngineReady>((resolve, reject) => {
      this.#resolveReady = resolve;
      this.#rejectReady = reject;
    });
    // A failed engine start must not become an unhandled rejection when the
    // page has not awaited `ready` yet; callers still see it when they do.
    this.ready.catch(() => undefined);
    worker.addEventListener('message', (event) => {
      this.#onMessage(event.data);
    });
    worker.addEventListener('error', () => {
      this.#fail(new ScanClientError('worker_failed'));
    });
  }

  /** Validates and loads a database file. The buffer is transferred (moved). */
  async loadDatabase(bytes: ArrayBuffer, options: { presizeTable?: boolean } = {}): Promise<DbLoaded> {
    const reply = await this.#request(
      (requestId) => ({ type: 'load-db', requestId, bytes, presizeTable: options.presizeTable ?? true }),
      [bytes],
    );
    if (reply.type === 'db-loaded') {
      return { info: reply.info, stats: reply.stats, loadMs: reply.loadMs, manifest: reply.manifest };
    }
    throw new ScanClientError(reply.type === 'db-error' ? reply.error : 'unexpected_reply');
  }

  /**
   * Has the worker download manifest.json and the database it names, from
   * this site only, check that they match, and load the database.
   */
  async loadDatabaseFromUrl(manifestUrl: string | URL, options: { presizeTable?: boolean } = {}): Promise<DbLoaded> {
    const href = typeof manifestUrl === 'string' ? manifestUrl : manifestUrl.href;
    const reply = await this.#request((requestId) => ({
      type: 'load-db-url',
      requestId,
      manifestUrl: href,
      presizeTable: options.presizeTable ?? true,
    }));
    if (reply.type === 'db-loaded') {
      return { info: reply.info, stats: reply.stats, loadMs: reply.loadMs, manifest: reply.manifest };
    }
    throw new ScanClientError(reply.type === 'db-error' ? reply.error : 'unexpected_reply');
  }

  async status(): Promise<DbStatus> {
    const reply = await this.#request((requestId) => ({ type: 'db-status', requestId }));
    if (reply.type === 'db-status') {
      return { info: reply.info, stats: reply.stats };
    }
    throw new ScanClientError('unexpected_reply');
  }

  async lookup(hashes: readonly string[]): Promise<readonly LookupResult[]> {
    const reply = await this.#request((requestId) => ({ type: 'lookup', requestId, hashes }));
    if (reply.type === 'lookup-result') {
      return reply.results;
    }
    throw new ScanClientError('unexpected_reply');
  }

  async tableReport(): Promise<TableReport> {
    const reply = await this.#request((requestId) => ({ type: 'table-report', requestId }));
    if (reply.type === 'table-report') {
      return { stats: reply.stats, histogram: reply.histogram };
    }
    throw new ScanClientError('unexpected_reply');
  }

  async timeLookups(iterations: number): Promise<LookupTiming> {
    const reply = await this.#request((requestId) => ({ type: 'time-lookups', requestId, iterations }));
    if (reply.type === 'lookup-timing') {
      return { hitNs: reply.hitNs, missNs: reply.missNs, iterations: reply.iterations };
    }
    throw new ScanClientError('unexpected_reply');
  }

  /** Null when the text is not a SHA-256. */
  async trace(hash: string): Promise<HashTrace | null> {
    const reply = await this.#request((requestId) => ({ type: 'trace', requestId, hash }));
    if (reply.type === 'trace-result') {
      return reply.trace;
    }
    throw new ScanClientError('unexpected_reply');
  }

  async hashDos(blocks: number): Promise<HashDosResult> {
    const reply = await this.#request((requestId) => ({ type: 'hash-dos', requestId, blocks }));
    if (reply.type === 'hash-dos-result') {
      return reply.result;
    }
    throw new ScanClientError('unexpected_reply');
  }

  async demoTable(words: readonly string[], initialBuckets: number): Promise<DemoTable> {
    const reply = await this.#request((requestId) => ({ type: 'demo-table', requestId, words, initialBuckets }));
    if (reply.type === 'demo-table-result') {
      return reply.demo;
    }
    throw new ScanClientError('unexpected_reply');
  }

  scan(files: readonly { id: number; file: ReadableBlob }[], handlers: ScanHandlers = {}): ScanJob {
    const jobId = this.#nextId++;
    const done = new Promise<JobSummary>((resolve, reject) => {
      if (this.#failure !== null) {
        reject(this.#failure);
        return;
      }
      this.#jobs.set(jobId, { handlers, resolve, reject });
    });
    if (this.#failure === null) {
      const request: WorkerRequest =
        handlers.chunkSize === undefined
          ? { type: 'scan', jobId, files }
          : { type: 'scan', jobId, files, chunkSize: handlers.chunkSize };
      this.#worker.postMessage(request, []);
    }
    return {
      jobId,
      done,
      cancel: () => {
        if (this.#jobs.has(jobId)) {
          this.#worker.postMessage({ type: 'cancel', jobId }, []);
        }
      },
    };
  }

  terminate(): void {
    this.#worker.terminate();
    this.#fail(new ScanClientError('terminated'));
  }

  #request(build: (requestId: number) => WorkerRequest, transfer: Transferable[] = []): Promise<WorkerResponse> {
    if (this.#failure !== null) {
      return Promise.reject(this.#failure);
    }
    const requestId = this.#nextId++;
    return new Promise<WorkerResponse>((resolve, reject) => {
      this.#pending.set(requestId, { resolve, reject });
      this.#worker.postMessage(build(requestId), transfer);
    });
  }

  #fail(error: ScanClientError): void {
    if (this.#failure !== null) {
      return;
    }
    this.#failure = error;
    this.#rejectReady(error);
    for (const pending of this.#pending.values()) {
      pending.reject(error);
    }
    this.#pending.clear();
    for (const job of this.#jobs.values()) {
      job.reject(error);
    }
    this.#jobs.clear();
  }

  #onMessage(data: unknown): void {
    if (!isResponse(data)) {
      return;
    }
    switch (data.type) {
      case 'ready':
        this.#resolveReady({ abiVersion: data.abiVersion, dbFormatVersion: data.dbFormatVersion });
        break;
      case 'fatal':
        this.#fail(new ScanClientError(data.code));
        break;
      case 'progress':
        this.#jobs.get(data.jobId)?.handlers.onProgress?.(data.progress);
        break;
      case 'file-result':
        this.#jobs.get(data.jobId)?.handlers.onResult?.(data.result);
        break;
      case 'job-done': {
        const job = this.#jobs.get(data.jobId);
        this.#jobs.delete(data.jobId);
        job?.resolve(data.summary);
        break;
      }
      case 'request-error': {
        const error = new ScanClientError(data.code satisfies RequestErrorCode);
        if (data.requestId !== null) {
          this.#settle(data.requestId, null, error);
        }
        if (data.jobId !== null) {
          const job = this.#jobs.get(data.jobId);
          this.#jobs.delete(data.jobId);
          job?.reject(error);
        }
        break;
      }
      case 'db-loaded':
      case 'db-error':
      case 'db-status':
      case 'lookup-result':
      case 'table-report':
      case 'lookup-timing':
      case 'trace-result':
      case 'hash-dos-result':
      case 'demo-table-result':
        this.#settle(data.requestId, data, null);
        break;
    }
  }

  #settle(requestId: number, reply: WorkerResponse | null, error: ScanClientError | null): void {
    const pending = this.#pending.get(requestId);
    if (pending === undefined) {
      return;
    }
    this.#pending.delete(requestId);
    if (reply !== null) {
      pending.resolve(reply);
    } else {
      pending.reject(error ?? new ScanClientError('unexpected_reply'));
    }
  }
}

