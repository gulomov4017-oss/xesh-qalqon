// Messages between the page and the scan worker.
//
// The worker checks every request with parseRequest() before acting on it.
// Messages only come from our own page, but a check costs nothing and turns
// a future bug into a clear 'bad-request' instead of a crash.

import type {
  DatabaseInfo,
  DbLoadError,
  DemoTable,
  HashDosResult,
  HashTrace,
  LookupResult,
  TableStats,
} from '../core/engine';
import { MAX_COLLISION_BLOCKS, MAX_DEMO_WORDS } from '../core/limits';
import type { DbFetchError } from '../db/fetch-db';
import type { DbManifest } from '../db/manifest';
import type { FileProgress, FileResult, ReadableBlob } from './scan-engine';

/** Most hashes accepted in one lookup request (IOC paste). */
export const MAX_LOOKUP_HASHES = 100_000;
/** Longest string accepted as one hash (a SHA-256 is 64 hex characters). */
export const MAX_HASH_STRING = 128;
/** Most files accepted in one scan job. */
export const MAX_SCAN_FILES = 100_000;
/** Allowed range for a scan job's chunk size (measurements, ADR 0005). */
export const MIN_CHUNK_SIZE = 64 * 1024;
export const MAX_CHUNK_SIZE = 64 * 1024 * 1024;
/** Longest manifest URL accepted. */
export const MAX_URL_LENGTH = 2048;
/** Lookups per timing run (Database page). */
export const MIN_TIMING_ITERATIONS = 1000;
export const MAX_TIMING_ITERATIONS = 5_000_000;
/** Longest demonstration word accepted (the engine uses its first 64 bytes). */
export const MAX_DEMO_WORD_LENGTH = 256;
/** Bucket count a demonstration table may start with. */
export const MIN_DEMO_BUCKETS = 2;
export const MAX_DEMO_BUCKETS = 1009;

export interface ScanFileRequest {
  readonly id: number;
  readonly file: ReadableBlob;
}

export type WorkerRequest =
  | { readonly type: 'load-db'; readonly requestId: number; readonly bytes: ArrayBuffer; readonly presizeTable: boolean }
  | {
      /** Fetch manifest.json (same origin only) and the .bin file it names, then load it. */
      readonly type: 'load-db-url';
      readonly requestId: number;
      readonly manifestUrl: string;
      readonly presizeTable: boolean;
    }
  | { readonly type: 'db-status'; readonly requestId: number }
  | { readonly type: 'lookup'; readonly requestId: number; readonly hashes: readonly string[] }
  | {
      readonly type: 'scan';
      readonly jobId: number;
      readonly files: readonly ScanFileRequest[];
      /** Only for measurements; the worker's default is DEFAULT_CHUNK_SIZE. */
      readonly chunkSize?: number;
    }
  | { readonly type: 'cancel'; readonly jobId: number }
  /** Database page: table statistics and the chain-length histogram. */
  | { readonly type: 'table-report'; readonly requestId: number }
  | { readonly type: 'time-lookups'; readonly requestId: number; readonly iterations: number }
  /** How it works: the way of one digest through the loaded table. */
  | { readonly type: 'trace'; readonly requestId: number; readonly hash: string }
  /** Lab: polynomial hash vs digest bucket for colliding strings. */
  | { readonly type: 'hash-dos'; readonly requestId: number; readonly blocks: number }
  /** How it works: a small table built from words. */
  | {
      readonly type: 'demo-table';
      readonly requestId: number;
      readonly words: readonly string[];
      readonly initialBuckets: number;
    };

export interface JobSummary {
  readonly cancelled: boolean;
  readonly files: number;
  readonly bytes: number;
  readonly elapsedMs: number;
}

export type RequestErrorCode = 'bad-request' | 'no-database' | 'engine-failed';

export type WorkerResponse =
  | { readonly type: 'ready'; readonly abiVersion: number; readonly dbFormatVersion: number }
  | { readonly type: 'fatal'; readonly code: string }
  | {
      readonly type: 'db-loaded';
      readonly requestId: number;
      readonly info: DatabaseInfo;
      readonly stats: TableStats;
      readonly loadMs: number;
      /** Set when the database came from a manifest (load-db-url). */
      readonly manifest: DbManifest | null;
    }
  | { readonly type: 'db-error'; readonly requestId: number; readonly error: DbLoadError | DbFetchError }
  | {
      readonly type: 'db-status';
      readonly requestId: number;
      readonly info: DatabaseInfo | null;
      readonly stats: TableStats | null;
    }
  | { readonly type: 'lookup-result'; readonly requestId: number; readonly results: readonly LookupResult[] }
  | {
      readonly type: 'table-report';
      readonly requestId: number;
      readonly stats: TableStats;
      /** Buckets per chain length 0..7, the last slot "8 or more". */
      readonly histogram: readonly number[];
    }
  | {
      readonly type: 'lookup-timing';
      readonly requestId: number;
      readonly hitNs: number;
      readonly missNs: number;
      readonly iterations: number;
    }
  | { readonly type: 'trace-result'; readonly requestId: number; readonly trace: HashTrace | null }
  | { readonly type: 'hash-dos-result'; readonly requestId: number; readonly result: HashDosResult }
  | { readonly type: 'demo-table-result'; readonly requestId: number; readonly demo: DemoTable }
  | { readonly type: 'progress'; readonly jobId: number; readonly progress: FileProgress }
  | { readonly type: 'file-result'; readonly jobId: number; readonly result: FileResult }
  | { readonly type: 'job-done'; readonly jobId: number; readonly summary: JobSummary }
  | {
      readonly type: 'request-error';
      readonly requestId: number | null;
      readonly jobId: number | null;
      readonly code: RequestErrorCode;
    };

type Fields = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null;
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function inRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function isReadableBlob(value: unknown): value is ReadableBlob {
  if (typeof Blob !== 'undefined' && value instanceof Blob) {
    return true;
  }
  return (
    isRecord(value) &&
    typeof value['size'] === 'number' &&
    Number.isSafeInteger(value['size']) &&
    value['size'] >= 0 &&
    typeof value['slice'] === 'function'
  );
}

/** The request, or null if the message is not a well-formed request. */
export function parseRequest(data: unknown): WorkerRequest | null {
  if (!isRecord(data)) {
    return null;
  }
  switch (data['type']) {
    case 'load-db': {
      const { requestId, bytes, presizeTable } = data;
      if (!isId(requestId) || !(bytes instanceof ArrayBuffer)) {
        return null;
      }
      return { type: 'load-db', requestId, bytes, presizeTable: presizeTable !== false };
    }
    case 'load-db-url': {
      const { requestId, manifestUrl, presizeTable } = data;
      if (!isId(requestId) || typeof manifestUrl !== 'string' || manifestUrl.length > MAX_URL_LENGTH) {
        return null;
      }
      return { type: 'load-db-url', requestId, manifestUrl, presizeTable: presizeTable !== false };
    }
    case 'db-status': {
      const { requestId } = data;
      return isId(requestId) ? { type: 'db-status', requestId } : null;
    }
    case 'lookup': {
      const { requestId, hashes } = data;
      if (!isId(requestId) || !Array.isArray(hashes) || hashes.length > MAX_LOOKUP_HASHES) {
        return null;
      }
      const list: unknown[] = hashes;
      if (!list.every((h): h is string => typeof h === 'string' && h.length <= MAX_HASH_STRING)) {
        return null;
      }
      return { type: 'lookup', requestId, hashes: list };
    }
    case 'scan': {
      const { jobId, files, chunkSize } = data;
      if (!isId(jobId) || !Array.isArray(files) || files.length > MAX_SCAN_FILES) {
        return null;
      }
      const chunkOk =
        chunkSize === undefined ||
        (isId(chunkSize) && chunkSize >= MIN_CHUNK_SIZE && chunkSize <= MAX_CHUNK_SIZE);
      if (!chunkOk) {
        return null;
      }
      const list: unknown[] = files;
      const parsed: ScanFileRequest[] = [];
      for (const item of list) {
        if (!isRecord(item) || !isId(item['id']) || !isReadableBlob(item['file'])) {
          return null;
        }
        parsed.push({ id: item['id'], file: item['file'] });
      }
      return chunkSize === undefined ? { type: 'scan', jobId, files: parsed } : { type: 'scan', jobId, files: parsed, chunkSize };
    }
    case 'cancel': {
      const { jobId } = data;
      return isId(jobId) ? { type: 'cancel', jobId } : null;
    }
    case 'table-report': {
      const { requestId } = data;
      return isId(requestId) ? { type: 'table-report', requestId } : null;
    }
    case 'time-lookups': {
      const { requestId, iterations } = data;
      return isId(requestId) && inRange(iterations, MIN_TIMING_ITERATIONS, MAX_TIMING_ITERATIONS)
        ? { type: 'time-lookups', requestId, iterations }
        : null;
    }
    case 'trace': {
      const { requestId, hash } = data;
      return isId(requestId) && typeof hash === 'string' && hash.length <= MAX_HASH_STRING
        ? { type: 'trace', requestId, hash }
        : null;
    }
    case 'hash-dos': {
      const { requestId, blocks } = data;
      return isId(requestId) && inRange(blocks, 1, MAX_COLLISION_BLOCKS) ? { type: 'hash-dos', requestId, blocks } : null;
    }
    case 'demo-table': {
      const { requestId, words, initialBuckets } = data;
      if (!isId(requestId) || !Array.isArray(words) || words.length > MAX_DEMO_WORDS) {
        return null;
      }
      const list: unknown[] = words;
      if (!list.every((w): w is string => typeof w === 'string' && w.length <= MAX_DEMO_WORD_LENGTH)) {
        return null;
      }
      return inRange(initialBuckets, MIN_DEMO_BUCKETS, MAX_DEMO_BUCKETS)
        ? { type: 'demo-table', requestId, words: list, initialBuckets }
        : null;
    }
    default:
      return null;
  }
}

/** Fields of a malformed request that can still route an error reply. */
export function routingIds(data: unknown): { requestId: number | null; jobId: number | null } {
  if (!isRecord(data)) {
    return { requestId: null, jobId: null };
  }
  return {
    requestId: isId(data['requestId']) ? data['requestId'] : null,
    jobId: isId(data['jobId']) ? data['jobId'] : null,
  };
}
