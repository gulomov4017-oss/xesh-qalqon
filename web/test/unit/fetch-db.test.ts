import { describe, expect, it } from 'vitest';

import { DbFetchFailure, fetchDatabase, resolveManifestUrl, type DbFetchError } from '../../src/db/fetch-db';
import { MAX_MANIFEST_BYTES } from '../../src/db/manifest';
import {
  fakeFetch,
  goldenDatabase,
  goldenManifest,
  MANIFEST_URL,
  ORIGIN,
  servedGolden,
  type Served,
} from '../support/published-db';

async function failure(files: Record<string, Served | Error>): Promise<DbFetchError> {
  try {
    await fetchDatabase(new URL(MANIFEST_URL), fakeFetch(files));
  } catch (error: unknown) {
    if (error instanceof DbFetchFailure) {
      return error.code;
    }
    throw error;
  }
  throw new Error('expected a failure');
}

describe('resolveManifestUrl', () => {
  it('accepts same-origin http(s) URLs only', () => {
    expect(resolveManifestUrl(MANIFEST_URL, ORIGIN).href).toBe(MANIFEST_URL);
    for (const bad of [
      'https://evil.example/db/manifest.json',
      'http://xq.example/db/manifest.json', // other scheme = other origin
      'https://xq.example:444/db/manifest.json',
      'https://user:pw@xq.example/db/manifest.json',
      'data:application/json,{}',
      // eslint-disable-next-line no-script-url -- an input that must be refused
      'javascript:alert(1)',
      'db/manifest.json', // relative: the page resolves it first
      '',
    ]) {
      expect(() => resolveManifestUrl(bad, ORIGIN), bad).toThrow(DbFetchFailure);
    }
  });
});

describe('fetchDatabase', () => {
  it('downloads the manifest, then the file it names, without cookies or redirects', async () => {
    const fetch = fakeFetch(await servedGolden());
    const { manifest, bytes } = await fetchDatabase(new URL(MANIFEST_URL), fetch);
    expect(manifest.file).toBe('golden-v1.bin');
    expect(bytes).toEqual(await goldenDatabase());
    expect(fetch.calls.map((c) => c.url)).toEqual([MANIFEST_URL, `${ORIGIN}/site/db/golden-v1.bin`]);
    for (const { init } of fetch.calls) {
      expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-cache' });
    }
  });

  it('reports a missing or unreachable manifest', async () => {
    expect(await failure({})).toBe('manifest_unavailable');
    expect(await failure({ [MANIFEST_URL]: new TypeError('Failed to fetch') })).toBe('manifest_unavailable');
    expect(await failure({ [MANIFEST_URL]: { status: 500, body: 'oops' } })).toBe('manifest_unavailable');
    expect(await failure({ [MANIFEST_URL]: { status: 204, body: '' } })).toBe('manifest_unavailable');
  });

  it('rejects manifests that are not valid', async () => {
    expect(await failure({ [MANIFEST_URL]: { body: '<html>' } })).toBe('manifest_invalid');
    expect(await failure({ [MANIFEST_URL]: { body: '{"schema":1}' } })).toBe('manifest_invalid');
    expect(await failure({ [MANIFEST_URL]: { body: new Uint8Array([0x7b, 0xff, 0x7d]) } })).toBe('manifest_invalid');
    const huge = JSON.stringify({ ...goldenManifest(), padding: 'x'.repeat(MAX_MANIFEST_BYTES) });
    expect(await failure({ [MANIFEST_URL]: { body: huge } })).toBe('manifest_invalid');
    expect(
      await failure({ [MANIFEST_URL]: { body: '{}', headers: { 'content-length': String(MAX_MANIFEST_BYTES + 1) } } }),
    ).toBe('manifest_invalid');
  });

  it('refuses a database larger than the engine accepts before downloading it', async () => {
    const files = await servedGolden({ ...goldenManifest(), bytes: 256 * 1024 * 1024 + 1 });
    const fetch = fakeFetch(files);
    await expect(fetchDatabase(new URL(MANIFEST_URL), fetch)).rejects.toMatchObject({ code: 'too_large' });
    expect(fetch.calls).toHaveLength(1);
  });

  it('reports a missing database file', async () => {
    const manifestOnly = (await servedGolden())[MANIFEST_URL];
    expect(manifestOnly).toBeDefined();
    expect(await failure(manifestOnly === undefined ? {} : { [MANIFEST_URL]: manifestOnly })).toBe('database_unavailable');
  });

  it('rejects a file that is not the one the manifest describes', async () => {
    const bytes = await goldenDatabase();
    const longer = new Uint8Array(bytes.length + 1);
    longer.set(bytes);
    expect(await failure(await servedGolden(undefined, longer))).toBe('database_mismatch');
    expect(await failure(await servedGolden(undefined, bytes.slice(0, -1)))).toBe('database_mismatch');
    const otherSeal = bytes.slice();
    otherSeal[70] = (otherSeal[70] ?? 0) ^ 1;
    expect(await failure(await servedGolden(undefined, otherSeal))).toBe('database_mismatch');
    expect(await failure(await servedGolden({ ...goldenManifest(), entries: 11 }))).toBe('database_mismatch');
    expect(await failure(await servedGolden({ ...goldenManifest(), sample: false }))).toBe('database_mismatch');
  });
});
