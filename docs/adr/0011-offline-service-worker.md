# ADR 0011: Offline support with our own service worker

- Status: accepted (phase 6, 2026-12-16)

## Context

The brief asks for offline use:

- a service worker caches the app shell, the WebAssembly engine and the
  current database;
- the site shows the database date and an "update available" notice;
- an offline reload works (tested end to end).

Constraints:

- No third-party code. Workbox and vite-plugin-pwa would be new
  dependencies; we avoid them.
- The database is the largest file: 11.2 MB for EMBER2024. It must never
  be served together with a manifest it does not match. The worker
  rejects such a pair, so a mismatch would leave the site without a
  database.
- An update must not change a page under the user's hands. For example, a
  scan in progress must not lose its results to an automatic reload.

## Decision

**A small hand-written service worker, `src/sw/sw.ts`, built into
`dist/sw.js` by a Vite plugin in this repository
(`build-plugins/service-worker.ts`).**

### Build

The plugin runs after Vite has written the bundle. It does three things:

1. Lists every file the site needs: the hashed assets, `index.html`, the
   icons, the web app manifest and `prefs-init.js`.
   - Left out: `harness.html` and its chunk (a developer page) and `db/`,
     which the service worker stores separately.
2. Builds `sw.ts` as one classic script with Vite's own `build()` API.
   That is the same toolchain, not a new dependency.
3. Fills in the file list and a version. The version is the first 16 hex
   digits of the SHA-256 of the service worker code and every listed file.
   A change to any file is therefore a new version.

The first line of `sw.js` names the version, for people reading it.

### Two caches

**`xq-shell-<version>`, the app shell.**

- It is filled at install time. Each file is requested with
  `cache: 'no-cache'`, so no stale HTTP-cache copy of `index.html` gets in.
- It is served cache-first.
- It is matched with `ignoreVary`. Servers may send `Vary: Origin` (Vite's
  preview server does), and a module script request carries an `Origin`
  header that the stored request did not have. Without `ignoreVary`,
  every script would miss the cache. The offline e2e test found this.
- When a new version activates, older `xq-shell-*` caches are deleted.

**`xq-db`, one checked database pair** (`src/sw/db-cache.ts`):

- The file is stored under a key that contains its SHA-256:
  `db/signatures.bin?xq-sha256=…`. An old file can therefore never be
  served with a new manifest.
- To store a new database:
  1. Download the manifest, then the file it names. This uses the same
     code as the scan worker (`fetchManifest`, `fetchDatabaseFile`):
     same-origin only, no redirects, no cookies, size limits enforced
     while reading.
  2. Check the size, the header and the SHA-256 of the whole file.
  3. Store the file first, then the manifest, in one `put()`. That
     `put()` is the switch.
  4. Delete older file keys.
- The stored manifest is served only if its file is stored too.
- A download that fails, or does not match, changes nothing: the old
  pair stays.

### Requests

`src/sw/routes.ts` is a pure function and has its own unit tests:

| Request | Answer |
|---|---|
| Navigation to the site root or `index.html` | the stored page |
| Other file in the scope | cache first, then network |
| `db/manifest.json` | the stored copy, plus a background check for a newer one (at most every 5 minutes); before the first copy exists, the network |
| `db/<file>.bin` named by the stored manifest | the stored copy |
| `db/*.txt` (licence texts) | network first, stored copy offline |
| Anything else (other origins, `harness.html`, non-GET) | not touched |

### Updates: offered, never forced

**A new database.**

1. A new manifest reaches the service worker. It downloads and checks
   the new file.
2. It tells every open page: `xq-db-updated`.
3. A page that is not already using that file shows: "Bazaning yangi
   versiyasi yuklab olindi va tekshirildi: <date>, <N> ta xesh"
   (A new version of the database was downloaded and checked), with a
   button.
4. The button reloads the database in the worker, from the stored copy.

**A new version of the site.**

1. It installs and then waits: no `skipWaiting()` at install time.
2. The page shows "Saytning yangi versiyasi tayyor" (A new version of the
   site is ready) and an "Update" button.
3. The button sends `xq-skip-waiting`.
4. Every page reloads when one controller replaces another. A page that
   had no controller and is merely claimed on the first install does not
   reload.
   - An earlier rule, "reload only if the page had a controller when it
     loaded", never reloaded a first-visit page. The e2e test found this.

**Messages.** Messages in both directions are checked by validators
(`src/sw/messages.ts`), like every other input.

### The first visit

The page registers the service worker **after** its own first database
load has finished.

- If both ran at once, the browser would download the 11.2 MB file
  twice.
- Measured: the service worker's request then gets `304 Not Modified`
  from the browser's HTTP cache, so 0 bytes are downloaded again.
- In a private window, the HTTP cache lives in memory and may be too
  small to hold the file. There the file can still be downloaded twice.

### Development

Registration happens only in production builds (`import.meta.env.PROD`).
`npm run dev` serves source files, not `dist/`.

## Consequences

- After one visit, every page works offline. This includes scanning
  against the stored database, in new tabs too.
- The database card says "Internetsiz ham ishlaydi" (Works offline) once a
  copy is stored. Offline it says "Internet yoʻq: saqlangan nusxa
  ishlayapti" (No internet: the saved copy is working).
- Storage cost: about 0.3 MB for the shell plus about 11 MB for the
  database. Only one database pair is kept.
- A database that is published but broken never replaces a working one.
- Tests:
  - Unit tests: `test/unit/sw-db-cache.test.ts` (in-memory CacheStorage:
    first store, unchanged, update with old-key cleanup, mismatch,
    network loss, refusal to store, concurrent refresh) and
    `test/unit/sw-routes.test.ts`.
  - End to end, `e2e/offline.spec.ts`, in a real browser:
    - offline reload, all pages, a new tab;
    - a background database update, then the switch, then offline;
    - a new site version: waits, then the user switches, then the page
      reloads and the old cache is deleted.
  - The site-update test needs a server whose `sw.js` really changes,
    because Playwright cannot intercept the browser's own update check.
    `scripts/e2e-update-server.mjs` is that test-only server.
- Playwright blocks service workers by default (`serviceWorkers: 'block'`),
  so tests that fake the network with `page.route` still see every
  request. Only `e2e/offline.spec.ts` allows them.
