import { describe, expect, it } from 'vitest';

import { parseFromServiceWorker, parseToServiceWorker, type CachedDatabase } from '../../src/sw/messages';
import { classify } from '../../src/sw/routes';
import { createOfflineStore, reduceOffline } from '../../src/ui/offline';

const SCOPE = 'https://xq.example/xesh-qalqon/';

function route(path: string, mode = 'cors', method = 'GET'): ReturnType<typeof classify> {
  return classify(new URL(path, SCOPE).href, SCOPE, method, mode);
}

describe('classify', () => {
  it('serves the page for navigations to the site root only', () => {
    expect(route('', 'navigate')).toEqual({ kind: 'page' });
    expect(route('index.html', 'navigate')).toEqual({ kind: 'page' });
    expect(route('index.html?x=1#/lab', 'navigate')).toEqual({ kind: 'page' });
    // The engine harness and unknown pages go to the network.
    expect(route('harness.html', 'navigate')).toEqual({ kind: 'pass' });
    expect(route('db/manifest.json', 'navigate')).toEqual({ kind: 'pass' });
  });

  it('sorts the database files', () => {
    expect(route('db/manifest.json')).toEqual({ kind: 'db-manifest' });
    expect(route('db/signatures.bin')).toEqual({ kind: 'db-file', name: 'signatures.bin' });
    expect(route('db/LICENSE-data.txt')).toEqual({ kind: 'db-text', name: 'LICENSE-data.txt' });
    expect(route('db/LICENSE-data.txt', 'navigate')).toEqual({ kind: 'db-text', name: 'LICENSE-data.txt' });
    // Names outside the manifest's file rule are not ours.
    for (const path of ['db/', 'db/x/y.bin', 'db/.hidden.bin', 'db/Upper.bin', 'db/a.json']) {
      expect(route(path), path).toEqual({ kind: 'pass' });
    }
  });

  it('treats other files under the scope as the app shell', () => {
    for (const path of ['assets/main-abc.js', 'assets/xq-core-abc.wasm', 'favicon.svg', 'icons/icon-192.png', 'manifest.webmanifest']) {
      expect(route(path), path).toEqual({ kind: 'shell' });
    }
  });

  it('leaves other origins, paths and methods alone', () => {
    expect(classify('https://evil.example/xesh-qalqon/assets/a.js', SCOPE, 'GET', 'cors')).toEqual({ kind: 'pass' });
    expect(classify('http://xq.example/xesh-qalqon/assets/a.js', SCOPE, 'GET', 'cors')).toEqual({ kind: 'pass' });
    expect(classify('https://xq.example/other/a.js', SCOPE, 'GET', 'cors')).toEqual({ kind: 'pass' });
    expect(classify('https://xq.example/xesh-qalqonX/a.js', SCOPE, 'GET', 'cors')).toEqual({ kind: 'pass' });
    expect(route('assets/a.js', 'cors', 'POST')).toEqual({ kind: 'pass' });
    expect(route('db/manifest.json', 'cors', 'HEAD')).toEqual({ kind: 'pass' });
  });
});

const DB: CachedDatabase = { sha256: 'a'.repeat(64), generatedAt: '2026-12-14T00:00:00Z', entries: 12, source: 'Golden v1' };
const NEWER: CachedDatabase = { ...DB, sha256: 'b'.repeat(64), entries: 13 };

describe('messages', () => {
  it('accepts well-formed messages from the service worker', () => {
    expect(parseFromServiceWorker({ type: 'xq-status', version: 'v1', database: null })).toEqual({
      type: 'xq-status',
      version: 'v1',
      database: null,
    });
    expect(parseFromServiceWorker({ type: 'xq-db-stored', database: DB })).toEqual({ type: 'xq-db-stored', database: DB });
    expect(parseFromServiceWorker({ type: 'xq-db-updated', database: NEWER })).toEqual({ type: 'xq-db-updated', database: NEWER });
  });

  it('drops anything else', () => {
    for (const bad of [
      null,
      'xq-status',
      {},
      { type: 'xq-status', database: null },
      { type: 'xq-status', version: 1, database: null },
      { type: 'xq-db-updated' },
      { type: 'xq-db-updated', database: { ...DB, sha256: 'A'.repeat(64) } },
      { type: 'xq-db-updated', database: { ...DB, entries: '12' } },
      { type: 'xq-db-updated', database: { ...DB, source: undefined } },
      { type: 'xq-unknown', database: DB },
    ]) {
      expect(parseFromServiceWorker(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('accepts only the two page requests', () => {
    expect(parseToServiceWorker({ type: 'xq-skip-waiting' })).toEqual({ type: 'xq-skip-waiting' });
    expect(parseToServiceWorker({ type: 'xq-status', extra: true })).toEqual({ type: 'xq-status' });
    for (const bad of [null, 'xq-skip-waiting', {}, { type: 'skipWaiting' }]) {
      expect(parseToServiceWorker(bad)).toBeNull();
    }
  });
});

describe('reduceOffline', () => {
  const start = createOfflineStore(true).value;

  it('records the stored copy', () => {
    expect(reduceOffline(start, { type: 'xq-status', version: 'v1', database: DB }, DB.sha256).stored).toEqual(DB);
    expect(reduceOffline(start, { type: 'xq-db-stored', database: DB }, null).stored).toEqual(DB);
    expect(reduceOffline(start, { type: 'xq-db-stored', database: DB }, null).dbUpdate).toBeNull();
  });

  it('offers a newer database only if the page does not use it already', () => {
    const offered = reduceOffline(start, { type: 'xq-db-updated', database: NEWER }, DB.sha256);
    expect(offered).toMatchObject({ stored: NEWER, dbUpdate: NEWER });
    const same = reduceOffline(start, { type: 'xq-db-updated', database: NEWER }, NEWER.sha256);
    expect(same).toMatchObject({ stored: NEWER, dbUpdate: null });
  });
});
