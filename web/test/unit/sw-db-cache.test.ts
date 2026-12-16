import { describe, expect, it } from 'vitest';

import { DB_CACHE_NAME, DbCache, sha256Hex, type CacheLike, type CacheStorageLike } from '../../src/sw/db-cache';
import { bytesToHex, hexToBytes, webCryptoSha256Hex, writeDb } from '../support/db-writer';
import golden from '../../../testdata/db-v1-golden.json';
import { fakeFetch, goldenDatabase, goldenManifest, MANIFEST_URL, ORIGIN, servedGolden, type Served } from '../support/published-db';

const SCOPE = `${ORIGIN}/site/`;
const GOLDEN_FILE_URL = `${ORIGIN}/site/db/golden-v1.bin`;

/** CacheStorage in memory, with the same "last put wins" behaviour. */
class MemoryCache implements CacheLike {
  readonly entries = new Map<string, { body: ArrayBuffer; headers: Headers; status: number }>();
  failPuts = false;

  match(request: string): Promise<Response | undefined> {
    const entry = this.entries.get(request);
    return Promise.resolve(
      entry === undefined ? undefined : new Response(entry.body.slice(0), { status: entry.status, headers: entry.headers }),
    );
  }

  async put(request: string, response: Response): Promise<void> {
    if (this.failPuts) {
      throw new Error('QuotaExceededError');
    }
    this.entries.set(request, { body: await response.arrayBuffer(), headers: response.headers, status: response.status });
  }

  delete(request: string): Promise<boolean> {
    return Promise.resolve(this.entries.delete(request));
  }

  keys(): Promise<readonly { readonly url: string }[]> {
    return Promise.resolve([...this.entries.keys()].map((url) => ({ url })));
  }
}

class MemoryCaches implements CacheStorageLike {
  readonly caches = new Map<string, MemoryCache>();

  open(name: string): Promise<MemoryCache> {
    let cache = this.caches.get(name);
    if (cache === undefined) {
      cache = new MemoryCache();
      this.caches.set(name, cache);
    }
    return Promise.resolve(cache);
  }
}

function makeCache(files: Record<string, Served | Error>): { db: DbCache; storage: MemoryCaches; fetch: ReturnType<typeof fakeFetch> } {
  const storage = new MemoryCaches();
  const fetch = fakeFetch(files);
  return { db: new DbCache({ caches: storage, fetch, sha256Hex, scope: SCOPE }), storage, fetch };
}

/** A second, newer database: the golden one plus one entry, with its manifest. */
async function newerDatabase(): Promise<{ manifest: Record<string, unknown>; bytes: Uint8Array<ArrayBuffer> }> {
  const bytes = await writeDb({
    entries: [
      ...golden.entries.map((entry) => ({
        digest: hexToBytes(entry.digest),
        ...(entry.family === null ? {} : { family: entry.family }),
        ...(entry.first_seen_day === null ? {} : { firstSeenDay: entry.first_seen_day }),
      })),
      { digest: new Uint8Array(32).fill(0x5a), family: 'Newer' },
    ],
    generatedAt: golden.generated_at + 86_400,
    source: golden.source,
    flags: 1,
  });
  const view = new DataView(bytes.buffer);
  return {
    bytes,
    manifest: {
      ...goldenManifest(),
      file: 'golden-v2.bin',
      bytes: bytes.byteLength,
      sha256: await webCryptoSha256Hex(bytes),
      integrity: bytesToHex(bytes.subarray(64, 96)),
      entries: view.getUint32(12, true),
      families: view.getUint32(16, true),
      generated_at: '2026-12-15T00:00:00Z',
    },
  };
}

describe('DbCache', () => {
  it('stores the checked pair and serves it back', async () => {
    const { db, storage } = makeCache(await servedGolden());
    expect(await db.status()).toBeNull();
    expect(await db.manifestResponse()).toBeNull();

    const result = await db.refresh();
    expect(result).toMatchObject({ kind: 'stored', first: true, database: { entries: 12, source: 'Golden v1' } });

    const manifest = goldenManifest();
    const cache = storage.caches.get(DB_CACHE_NAME);
    expect([...(cache?.entries.keys() ?? [])].sort()).toEqual([`${GOLDEN_FILE_URL}?xq-sha256=${String(manifest['sha256'])}`, MANIFEST_URL]);

    expect(await db.status()).toEqual({
      sha256: manifest['sha256'],
      generatedAt: manifest['generated_at'],
      entries: 12,
      source: 'Golden v1',
    });
    expect(await (await db.manifestResponse())?.text()).toBe(JSON.stringify(manifest));
    const file = await db.fileResponse('golden-v1.bin');
    expect(new Uint8Array(await (file?.arrayBuffer() ?? new ArrayBuffer(0)))).toEqual(await goldenDatabase());
    // Only the file the stored manifest names.
    expect(await db.fileResponse('other.bin')).toBeNull();
  });

  it('downloads nothing more when the server has the same database', async () => {
    const { db, fetch } = makeCache(await servedGolden());
    await db.refresh();
    const before = fetch.calls.length;
    expect(await db.refresh()).toMatchObject({ kind: 'unchanged' });
    expect(fetch.calls.slice(before).map((c) => c.url)).toEqual([MANIFEST_URL]);
  });

  it('switches to a newer database and drops the old file', async () => {
    const files: Record<string, Served> = await servedGolden();
    const { db, storage } = makeCache(files);
    await db.refresh();

    const newer = await newerDatabase();
    files[MANIFEST_URL] = { body: JSON.stringify(newer.manifest) };
    files[`${ORIGIN}/site/db/golden-v2.bin`] = { body: newer.bytes };
    expect(await db.refresh()).toMatchObject({ kind: 'stored', first: false, database: { sha256: newer.manifest['sha256'] } });

    const keys = [...(storage.caches.get(DB_CACHE_NAME)?.entries.keys() ?? [])].sort();
    expect(keys).toEqual([`${ORIGIN}/site/db/golden-v2.bin?xq-sha256=${String(newer.manifest['sha256'])}`, MANIFEST_URL]);
    expect(await db.fileResponse('golden-v1.bin')).toBeNull();
    expect(await db.fileResponse('golden-v2.bin')).not.toBeNull();
  });

  it('keeps the stored copy when the new file does not match its manifest', async () => {
    const files: Record<string, Served> = await servedGolden();
    const { db } = makeCache(files);
    await db.refresh();
    const stored = await db.status();

    const newer = await newerDatabase();
    const tampered = newer.bytes.slice();
    tampered[200] = (tampered[200] ?? 0) ^ 0xff; // a body byte: the header still matches
    files[MANIFEST_URL] = { body: JSON.stringify(newer.manifest) };
    files[`${ORIGIN}/site/db/golden-v2.bin`] = { body: tampered };
    expect(await db.refresh()).toEqual({ kind: 'failed', reason: 'database_mismatch' });
    expect(await db.status()).toEqual(stored);
    expect(await db.fileResponse('golden-v1.bin')).not.toBeNull();
  });

  it('keeps the stored copy when the network is gone', async () => {
    const files: Record<string, Served | Error> = await servedGolden();
    const { db } = makeCache(files);
    await db.refresh();
    files[MANIFEST_URL] = new TypeError('Failed to fetch');
    expect(await db.refresh()).toEqual({ kind: 'failed', reason: 'manifest_unavailable' });
    expect(await db.manifestResponse()).not.toBeNull();
  });

  it('serves no manifest whose file is missing', async () => {
    const { db, storage } = makeCache(await servedGolden());
    await db.refresh();
    const cache = storage.caches.get(DB_CACHE_NAME);
    for (const key of [...(cache?.entries.keys() ?? [])]) {
      if (key !== MANIFEST_URL) {
        cache?.entries.delete(key);
      }
    }
    expect(await db.manifestResponse()).toBeNull();
    expect(await db.status()).toBeNull();
  });

  it('reports a cache that refuses to store', async () => {
    const { db, storage } = makeCache(await servedGolden());
    (await storage.open(DB_CACHE_NAME)).failPuts = true;
    expect(await db.refresh()).toEqual({ kind: 'failed', reason: 'cache_failed' });
  });

  it('runs one refresh at a time', async () => {
    const { db, fetch } = makeCache(await servedGolden());
    const [a, b] = await Promise.all([db.refresh(), db.refresh()]);
    expect(a).toBe(b);
    expect(fetch.calls.map((c) => c.url)).toEqual([MANIFEST_URL, GOLDEN_FILE_URL]);
  });

  it('serves licence texts from the network, then from the stored copy offline', async () => {
    const textUrl = `${ORIGIN}/site/db/LICENSE-data.txt`;
    const files: Record<string, Served | Error> = { [textUrl]: { body: 'CC0' } };
    const { db } = makeCache(files);
    expect(await (await db.textResponse(new Request(textUrl))).text()).toBe('CC0');
    files[textUrl] = new TypeError('Failed to fetch');
    expect(await (await db.textResponse(new Request(textUrl))).text()).toBe('CC0');
    // A 404 is passed on and not stored; offline, an unknown text is an error.
    const otherUrl = `${ORIGIN}/site/db/OTHER.txt`;
    expect((await db.textResponse(new Request(otherUrl))).status).toBe(404);
    files[otherUrl] = new TypeError('Failed to fetch');
    expect((await db.textResponse(new Request(otherUrl))).type).toBe('error');
  });

  it('computes SHA-256 the way the manifest writes it', async () => {
    const bytes = await goldenDatabase();
    expect(await sha256Hex(bytes)).toBe(goldenManifest()['sha256']);
  });
});
