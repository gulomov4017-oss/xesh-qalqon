// A database plus its manifest.json, as tools/db publishes them, and a fake
// fetch that serves them. For the manifest / fetch / worker tests.

import golden from '../../../testdata/db-v1-golden.json';
import cases from '../../../testdata/manifest-v1-cases.json';
import { FLAG_SAMPLE, hexToBytes, writeDb } from './db-writer';

export const ORIGIN = 'https://xq.example';
export const MANIFEST_URL = `${ORIGIN}/site/db/manifest.json`;

/** The golden database (same bytes as the Python builder writes). */
export async function goldenDatabase(): Promise<Uint8Array<ArrayBuffer>> {
  return writeDb({
    entries: golden.entries.map((entry) => ({
      digest: hexToBytes(entry.digest),
      ...(entry.family === null ? {} : { family: entry.family }),
      ...(entry.first_seen_day === null ? {} : { firstSeenDay: entry.first_seen_day }),
    })),
    generatedAt: golden.generated_at,
    source: golden.source,
    flags: golden.sample ? FLAG_SAMPLE : 0,
  });
}

/** manifest.json for the golden database, written by the Python builder. */
export function goldenManifest(): Record<string, unknown> {
  return structuredClone(cases.valid);
}

export interface Served {
  readonly status?: number;
  readonly body: Uint8Array<ArrayBuffer> | string;
  readonly headers?: Record<string, string>;
}

export interface FakeFetch {
  (input: string, init: RequestInit): Promise<Response>;
  readonly calls: { url: string; init: RequestInit }[];
}

/** Serves `files` by absolute URL; anything else is a 404. */
export function fakeFetch(files: Record<string, Served | Error>): FakeFetch {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = (input: string, init: RequestInit): Promise<Response> => {
    calls.push({ url: input, init });
    const served = files[input];
    if (served instanceof Error) {
      return Promise.reject(served);
    }
    if (served === undefined) {
      return Promise.resolve(new Response('not found', { status: 404 }));
    }
    return Promise.resolve(new Response(served.body, { status: served.status ?? 200, headers: served.headers ?? {} }));
  };
  return Object.assign(fn, { calls });
}

export async function servedGolden(
  manifest: Record<string, unknown> = goldenManifest(),
  bytes?: Uint8Array<ArrayBuffer>,
): Promise<Record<string, Served>> {
  return {
    [MANIFEST_URL]: { body: JSON.stringify(manifest) },
    [`${ORIGIN}/site/db/golden-v1.bin`]: { body: bytes ?? (await goldenDatabase()) },
  };
}
