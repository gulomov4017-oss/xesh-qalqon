// The service worker (docs/adr/0011): after the first visit the site works
// without a network. Built by build-plugins/service-worker.ts into one classic script,
// dist/sw.js, with the list of app files and a version filled in.
//
// - App shell (the page, its scripts, styles, the .wasm, icons): stored at
//   install, served from the cache. A new build is a new version: it waits
//   until the page asks it to take over ("A new version is ready").
// - Database: one checked pair (manifest + file) in its own cache, served
//   from there; each start asks the server whether a newer one exists, and
//   tells the pages when it has been downloaded and checked.
// - Everything else (other origins, harness.html, POSTs) is not touched.

import { DbCache, sha256Hex, type RefreshResult } from './db-cache';
import { parseToServiceWorker, type FromServiceWorker } from './messages';
import { classify } from './routes';

declare const __XQ_PRECACHE__: readonly string[];
declare const __XQ_VERSION__: string;

// The DOM and WebWorker type libraries conflict, so the parts of the
// service worker global used here are declared directly.
interface ExtendableEvent extends Event {
  waitUntil(promise: Promise<unknown>): void;
}
interface FetchEvent extends ExtendableEvent {
  readonly request: Request;
  respondWith(response: Promise<Response>): void;
}
interface ExtendableMessageEvent extends ExtendableEvent {
  readonly data: unknown;
  readonly ports: readonly MessagePort[];
}
interface WindowClient {
  postMessage(message: FromServiceWorker): void;
}
interface ServiceWorkerScope {
  readonly registration: { readonly scope: string };
  readonly clients: {
    claim(): Promise<void>;
    matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<readonly WindowClient[]>;
  };
  skipWaiting(): Promise<void>;
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'fetch', listener: (event: FetchEvent) => void): void;
  addEventListener(type: 'message', listener: (event: ExtendableMessageEvent) => void): void;
}

const sw = globalThis as unknown as ServiceWorkerScope;
const VERSION = __XQ_VERSION__;
const SHELL_PREFIX = 'xq-shell-';
const SHELL_CACHE = `${SHELL_PREFIX}${VERSION}`;
const scope = sw.registration.scope;
const PAGE_URL = new URL('index.html', scope).href;
/** At most one "is there a newer database?" request per this interval. */
const DB_CHECK_INTERVAL_MS = 5 * 60 * 1000;

const db = new DbCache({
  caches,
  fetch: (url, init) => fetch(url, init),
  sha256Hex,
  scope,
});
let lastDbCheck = 0;

async function tellPages(message: FromServiceWorker): Promise<void> {
  for (const client of await sw.clients.matchAll({ type: 'window', includeUncontrolled: true })) {
    client.postMessage(message);
  }
}

async function refreshDatabase(): Promise<RefreshResult> {
  lastDbCheck = Date.now();
  const result = await db.refresh();
  if (result.kind === 'stored') {
    await tellPages({ type: result.first ? 'xq-db-stored' : 'xq-db-updated', database: result.database });
  }
  return result;
}

sw.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      // Revalidate with the server: index.html and prefs-init.js keep their
      // names between builds, so the HTTP cache may hold an older copy.
      await cache.addAll(__XQ_PRECACHE__.map((path) => new Request(new URL(path, scope).href, { cache: 'no-cache' })));
      // Best effort: without a database the site still works online.
      await refreshDatabase();
    })(),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith(SHELL_PREFIX) && name !== SHELL_CACHE) {
          await caches.delete(name);
        }
      }
      await sw.clients.claim();
    })(),
  );
});

async function fromShell(request: Request | string): Promise<Response> {
  const cache = await caches.open(SHELL_CACHE);
  // ignoreVary: servers may send "Vary: Origin", and a module script is
  // requested with an Origin header that the stored request did not have.
  // Each of these files is the same for every requester.
  return (await cache.match(request, { ignoreVary: true })) ?? fetch(request);
}

async function databaseManifest(event: FetchEvent): Promise<Response> {
  const cached = await db.manifestResponse();
  if (cached === null) {
    // Nothing stored yet: the network answers, and a copy is stored afterwards.
    event.waitUntil(refreshDatabase());
    return fetch(event.request);
  }
  if (Date.now() - lastDbCheck > DB_CHECK_INTERVAL_MS) {
    event.waitUntil(refreshDatabase());
  }
  return cached;
}

async function databaseFile(event: FetchEvent, name: string): Promise<Response> {
  return (await db.fileResponse(name)) ?? fetch(event.request);
}

sw.addEventListener('fetch', (event) => {
  const { request } = event;
  const route = classify(request.url, scope, request.method, request.mode);
  switch (route.kind) {
    case 'page':
      event.respondWith(fromShell(PAGE_URL));
      break;
    case 'shell':
      event.respondWith(fromShell(request));
      break;
    case 'db-manifest':
      event.respondWith(databaseManifest(event));
      break;
    case 'db-file':
      event.respondWith(databaseFile(event, route.name));
      break;
    case 'db-text':
      event.respondWith(db.textResponse(request));
      break;
    case 'pass':
      break;
  }
});

sw.addEventListener('message', (event) => {
  const message = parseToServiceWorker(event.data);
  if (message?.type === 'xq-skip-waiting') {
    event.waitUntil(sw.skipWaiting());
  } else if (message?.type === 'xq-status') {
    const [port] = event.ports;
    if (port !== undefined) {
      event.waitUntil(
        db.status().then((database) => {
          const status: FromServiceWorker = { type: 'xq-status', version: VERSION, database };
          port.postMessage(status);
        }),
      );
    }
  }
});
