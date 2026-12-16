# Performance and quality measurements

Measured in phase 6 (2026-12-16), against the targets in the brief.

## Setup

- **Machine:** laptop, Intel Core i5-13420H (12 threads), Linux.
- **Browser:** Google Chrome 159, headless, driven by Playwright.
- **Site:** the production build (`vite build`), served on localhost. There
  is no network delay here: a real connection adds download time on the
  first visit.
- **Database:** the published EMBER2024 database from the pinned release
  (`make release-db`): 309 316 entries, 4 315 families, 11.2 MB.

## Results

| Target (brief) | Result | Met |
|---|---|---|
| Database load < 2 s on a mid laptop | 0.47–1.06 s from opening the page to "database loaded" (first visit, 5 runs); 0.38–0.40 s on later visits (from the service worker's copy) | yes |
| Average lookup < 1 µs | in the browser: 193–234 ns found, 77–90 ns not found | yes |
| Hashing throughput (report) | 88–95 MB/s on the first pass, 106–112 MB/s on later passes | — |
| Initial JS < 150 KB gzip | 35.9 KB gzip | yes |
| Lighthouse Accessibility ≥ 95 | 100 on every page, mobile and desktop | yes |
| Lighthouse Best Practices ≥ 95 | 100 on every page | yes |
| Lighthouse Performance ≥ 90 | 97–100 | yes |

### Database load

| Run | Page open → database loaded | Engine time (shown on the card) |
|---:|---:|---:|
| 1 | 1064 ms | 162 ms |
| 2 | 524 ms | 128 ms |
| 3 | 995 ms | 178 ms |
| 4 | 470 ms | 127 ms |
| 5 | 1018 ms | 146 ms |

- **Engine time** covers the work inside the scan worker: reading the
  header, checking the seal (SHA-256 of the whole 11.2 MB file) and
  building the hash table.
- **Page open → database loaded** also includes:
  - starting the page, the worker and the WebAssembly module;
  - downloading the manifest and the file;
  - checking them against each other.
- The two groups of results (about 0.5 s and about 1.0 s) follow the
  CPU's power state. Both are well under the target.

### Lookups

- **Where:** the Database page, "Measure lookup speed", 1 000 000 lookups
  in the engine, 3 runs.
- **In the browser:** 193 / 234 / 213 ns when found, 77 / 90 / 80 ns when
  not found.
- **Native build** (`make bench`, -O3): 128 ns found, 83 ns not found.
- **Why "found" is slower:** a found digest is compared in full (32
  bytes) at the end of its chain. Most misses end at an empty bucket or
  after one short comparison.
- **Table state with EMBER2024:**
  - 309 317 buckets for 309 316 entries, load factor 1.000;
  - longest chain 9;
  - no rehash, because the loader sizes the table from the header.

### Hashing

- **What:** a 256 MiB benchmark in the harness page. It is hashed in the
  scan worker, in 4 MiB chunks, through our C++ `Sha256` in WebAssembly.
- **Results, two separate runs:**
  - first pass: 88 and 95 MB/s;
  - later pass: 106 and 112 MB/s.
- **Native, for comparison:** 175 MB/s on one core. WebAssembly runs at
  about 60 % of native speed.

### Bundle

`npm run size`, after `vite build`:

| What | Size (gzip) | When it loads |
|---|---:|---|
| Initial JS (page + shared chunk) | 35.9 KB | with the page |
| CSS | 5.1 KB | with the page |
| Scan worker | 14.4 KB | after the page |
| `xq-core.wasm` | 26.2 KB | after the page, in the worker |
| `sw.js` | 9.3 KB (not compressed) | service worker only |

The size check also fails the build if the WebAssembly engine leaks into
the initial JS (ADR 0010).

### Lighthouse

Lighthouse 13.8.0 was run on all six pages, with the mobile and desktop
presets. It is a measuring tool and was not added to the project.

| Page | Mobile P / A / BP | Desktop P / A / BP |
|---|---|---|
| Scanner | 99 / 100 / 100 | 100 / 100 / 100 |
| Hash lookup | 99 / 100 / 100 | 100 / 100 / 100 |
| Database | 100 / 100 / 100 | 99 / 100 / 100 |
| How it works | 99 / 100 / 100 | 100 / 100 / 100 |
| Lab | 97 / 100 / 100 | 100 / 100 / 100 |
| About & limitations | 99 / 100 / 100 | 100 / 100 / 100 |

P = Performance, A = Accessibility, BP = Best Practices.

Notes:

- **SEO** scored 91 everywhere, and only because of `robots.txt`:
  - the local preview server answers `/robots.txt` with the app page;
  - on GitHub Pages a project site cannot have its own `robots.txt`
    either, because crawlers read it from the domain root.
- **Layout shift (CLS):** the largest is 0.083, on the Lab page (mobile).
  The first hash comparison appears once the engine has loaded and
  pushes the text below it down. It is within the "good" range (< 0.1).

## First visit: the database is downloaded once

The service worker stores its own copy of the database (ADR 0011). It is
registered only after the page has loaded the database, and its request is
then answered from the browser's HTTP cache:

| Request | Result |
|---|---|
| page: `manifest.json`, `signatures.bin` | 200, full download |
| service worker: `manifest.json`, `signatures.bin` | 304, 0 bytes |

This was measured with a normal browser profile. A private window keeps
the HTTP cache in memory, and the 11.2 MB file may not fit, so there it
can be downloaded twice.
