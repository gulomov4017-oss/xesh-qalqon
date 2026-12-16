// The database copy kept for offline use (docs/adr/0011).
//
// The cache holds one pair: manifest.json and the file it names. The file
// is stored under a key that carries its SHA-256 ("db/signatures.bin?
// xq-sha256=…"), so an old file can never be served with a new manifest:
// a new file is stored first, then the manifest is swapped in one put().
// Before anything is stored, the whole file must match the manifest's size
// and SHA-256. The worker that loads it checks the header and the seal
// again; this only decides what is kept.

import { fetchDatabaseFile, fetchManifest, DbFetchFailure, type FetchLike } from '../db/fetch-db';
import type { DbManifest } from '../db/manifest';
import { parseManifest } from '../db/manifest';
import type { CachedDatabase } from './messages';

export const DB_CACHE_NAME = 'xq-db';
const FILE_KEY_PARAM = 'xq-sha256';

/** The parts of Cache and CacheStorage used here (the DOM types fit). */
export interface CacheLike {
  match(request: string): Promise<Response | undefined>;
  put(request: string, response: Response): Promise<void>;
  delete(request: string): Promise<boolean>;
  keys(): Promise<readonly { readonly url: string }[]>;
}

export interface CacheStorageLike {
  open(name: string): Promise<CacheLike>;
}

export interface DbCacheDeps {
  readonly caches: CacheStorageLike;
  readonly fetch: FetchLike;
  readonly sha256Hex: (bytes: Uint8Array<ArrayBuffer>) => Promise<string>;
  /** The service worker's scope (the site's root URL, ending in '/'). */
  readonly scope: string;
}

export type RefreshResult =
  | { readonly kind: 'unchanged'; readonly database: CachedDatabase }
  | { readonly kind: 'stored'; readonly database: CachedDatabase; readonly first: boolean }
  | { readonly kind: 'failed'; readonly reason: string };

export function describe(manifest: DbManifest): CachedDatabase {
  return { sha256: manifest.sha256, generatedAt: manifest.generatedAt, entries: manifest.entries, source: manifest.source };
}

export async function sha256Hex(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

interface Stored {
  readonly manifest: DbManifest;
  readonly text: string;
}

export class DbCache {
  readonly #deps: DbCacheDeps;
  readonly #manifestUrl: URL;
  #refreshing: Promise<RefreshResult> | null = null;

  constructor(deps: DbCacheDeps) {
    this.#deps = deps;
    this.#manifestUrl = new URL('db/manifest.json', deps.scope);
  }

  /** The cache key of a manifest's file. */
  fileKey(manifest: DbManifest): string {
    const url = new URL(manifest.file, this.#manifestUrl);
    url.searchParams.set(FILE_KEY_PARAM, manifest.sha256);
    return url.href;
  }

  async status(): Promise<CachedDatabase | null> {
    const stored = await this.#complete();
    return stored === null ? null : describe(stored.manifest);
  }

  /** The stored manifest.json, or null when there is no complete pair. */
  async manifestResponse(): Promise<Response | null> {
    const stored = await this.#complete();
    return stored === null ? null : jsonResponse(stored.text);
  }

  /** The stored file, if `name` is the file the stored manifest names. */
  async fileResponse(name: string): Promise<Response | null> {
    const stored = await this.#stored();
    if (stored?.manifest.file !== name) {
      return null;
    }
    const cache = await this.#deps.caches.open(DB_CACHE_NAME);
    return (await cache.match(this.fileKey(stored.manifest))) ?? null;
  }

  /**
   * Asks the server for manifest.json. If it names a database other than
   * the stored one, downloads that file, checks it and stores the pair.
   * Concurrent calls share one run.
   */
  refresh(): Promise<RefreshResult> {
    this.#refreshing ??= this.#refresh().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  async #refresh(): Promise<RefreshResult> {
    const fetchFn = this.#deps.fetch;
    try {
      const { manifest, text } = await fetchManifest(this.#manifestUrl, fetchFn);
      const before = await this.#complete();
      if (before?.manifest.sha256 === manifest.sha256) {
        return { kind: 'unchanged', database: describe(before.manifest) };
      }
      const bytes = await fetchDatabaseFile(this.#manifestUrl, manifest, fetchFn);
      if (bytes.byteLength !== manifest.bytes || (await this.#deps.sha256Hex(bytes)) !== manifest.sha256) {
        return { kind: 'failed', reason: 'database_mismatch' };
      }
      const cache = await this.#deps.caches.open(DB_CACHE_NAME);
      const key = this.fileKey(manifest);
      await cache.put(
        key,
        new Response(bytes, {
          headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(bytes.byteLength) },
        }),
      );
      // The switch: from this put on, the new pair is what pages get.
      await cache.put(this.#manifestUrl.href, jsonResponse(text));
      for (const request of await cache.keys()) {
        if (request.url !== key && new URL(request.url).searchParams.has(FILE_KEY_PARAM)) {
          await cache.delete(request.url);
        }
      }
      return { kind: 'stored', database: describe(manifest), first: before === null };
    } catch (error: unknown) {
      return { kind: 'failed', reason: error instanceof DbFetchFailure ? error.code : 'cache_failed' };
    }
  }

  /** Licence texts next to the database: the network first, the stored copy offline. */
  async textResponse(request: Request): Promise<Response> {
    const cache = await this.#deps.caches.open(DB_CACHE_NAME);
    try {
      const response = await this.#deps.fetch(request.url, { credentials: 'omit', redirect: 'error', cache: 'no-cache' });
      if (response.status === 200) {
        await cache.put(request.url, response.clone());
      }
      return response;
    } catch {
      return (await cache.match(request.url)) ?? Response.error();
    }
  }

  async #stored(): Promise<Stored | null> {
    const cache = await this.#deps.caches.open(DB_CACHE_NAME);
    const response = await cache.match(this.#manifestUrl.href);
    if (response === undefined) {
      return null;
    }
    try {
      const text = await response.text();
      return { manifest: parseManifest(JSON.parse(text)), text };
    } catch {
      return null;
    }
  }

  /** The stored manifest, only if its file is stored too. */
  async #complete(): Promise<Stored | null> {
    const stored = await this.#stored();
    if (stored === null) {
      return null;
    }
    const cache = await this.#deps.caches.open(DB_CACHE_NAME);
    return (await cache.match(this.fileKey(stored.manifest))) === undefined ? null : stored;
  }
}

function jsonResponse(text: string): Response {
  return new Response(text, { headers: { 'Content-Type': 'application/json' } });
}
