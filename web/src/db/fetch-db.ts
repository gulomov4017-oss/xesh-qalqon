// Downloads a signature database published next to the site: first
// manifest.json, then the .bin file it names. Runs in the scan worker.
//
// Same-origin only (the site's CSP says connect-src 'self' as well), no
// cookies, no redirects. Sizes are enforced while reading, so a wrong or
// hostile response cannot make the worker buffer more than the manifest
// announced.

import { MAX_DB_BYTES } from '../core/limits';
import { MAX_MANIFEST_BYTES, ManifestError, headerMismatch, parseManifest, type DbManifest } from './manifest';

export type DbFetchError =
  | 'bad_url' // not a same-origin http(s) URL
  | 'manifest_unavailable' // network error or HTTP status other than 200
  | 'manifest_invalid' // not JSON, or breaks a manifest rule
  | 'database_unavailable'
  | 'database_mismatch' // the file is not the one the manifest describes
  | 'too_large';

export class DbFetchFailure extends Error {
  readonly code: DbFetchError;

  constructor(code: DbFetchError, detail = '') {
    super(detail === '' ? code : `${code}: ${detail}`);
    this.name = 'DbFetchFailure';
    this.code = code;
  }
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

const REQUEST: RequestInit = {
  method: 'GET',
  credentials: 'omit',
  redirect: 'error',
  referrerPolicy: 'no-referrer',
  // Revalidate with the server each time: a cached old .bin next to a new
  // manifest would be rejected as a mismatch.
  cache: 'no-cache',
};

/** Resolves `manifestUrl` and checks it may be fetched from `origin`. */
export function resolveManifestUrl(manifestUrl: string, origin: string): URL {
  let url: URL;
  try {
    url = new URL(manifestUrl);
  } catch {
    throw new DbFetchFailure('bad_url');
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.origin !== origin) {
    throw new DbFetchFailure('bad_url');
  }
  if (url.username !== '' || url.password !== '') {
    throw new DbFetchFailure('bad_url');
  }
  return url;
}

/** Reads at most `limit` bytes of the body; a longer body is an error. */
async function readBody(response: Response, limit: number, onOverflow: DbFetchError): Promise<Uint8Array<ArrayBuffer>> {
  const declared = response.headers.get('content-length');
  // Content-Length can be the compressed size, so it only rules out bodies
  // that are too large even compressed.
  if (declared !== null && /^\d+$/.test(declared) && Number(declared) > limit) {
    throw new DbFetchFailure(onOverflow, 'declared size over the limit');
  }
  if (response.body === null) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      throw new DbFetchFailure(onOverflow, 'body over the limit');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function get(fetchFn: FetchLike, url: URL, unavailable: DbFetchError): Promise<Response> {
  let response: Response;
  try {
    response = await fetchFn(url.href, REQUEST);
  } catch {
    throw new DbFetchFailure(unavailable, 'network error');
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new DbFetchFailure(unavailable, `HTTP ${String(response.status)}`);
  }
  return response;
}

export interface FetchedDatabase {
  readonly manifest: DbManifest;
  readonly bytes: Uint8Array<ArrayBuffer>;
}

export interface FetchedManifest {
  readonly manifest: DbManifest;
  /** The manifest exactly as served (the service worker stores this text). */
  readonly text: string;
}

/** Downloads and checks manifest.json. */
export async function fetchManifest(manifestUrl: URL, fetchFn: FetchLike): Promise<FetchedManifest> {
  const manifestResponse = await get(fetchFn, manifestUrl, 'manifest_unavailable');
  const manifestBytes = await readBody(manifestResponse, MAX_MANIFEST_BYTES, 'manifest_invalid');
  let manifest: DbManifest;
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes);
    const json: unknown = JSON.parse(text);
    manifest = parseManifest(json);
  } catch (error: unknown) {
    throw new DbFetchFailure('manifest_invalid', error instanceof ManifestError ? error.message : 'not JSON');
  }
  if (manifest.bytes > MAX_DB_BYTES) {
    throw new DbFetchFailure('too_large');
  }
  return { manifest, text };
}

/** Downloads the file a checked manifest names, and checks its header against it. */
export async function fetchDatabaseFile(manifestUrl: URL, manifest: DbManifest, fetchFn: FetchLike): Promise<Uint8Array<ArrayBuffer>> {
  // The file name passed FILE_NAME (no '/', no '..'), so this stays in the
  // manifest's directory.
  const fileUrl = new URL(manifest.file, manifestUrl);
  if (fileUrl.origin !== manifestUrl.origin) {
    throw new DbFetchFailure('bad_url');
  }
  const fileResponse = await get(fetchFn, fileUrl, 'database_unavailable');
  const bytes = await readBody(fileResponse, manifest.bytes, 'database_mismatch');
  const mismatch = headerMismatch(bytes, manifest);
  if (mismatch !== null) {
    throw new DbFetchFailure('database_mismatch', mismatch);
  }
  return bytes;
}

export async function fetchDatabase(manifestUrl: URL, fetchFn: FetchLike): Promise<FetchedDatabase> {
  const { manifest } = await fetchManifest(manifestUrl, fetchFn);
  const bytes = await fetchDatabaseFile(manifestUrl, manifest, fetchFn);
  return { manifest, bytes };
}
