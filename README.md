# XeshQalqon

**Privacy-first malware hash scanner for the browser.** Drop files or folders;
the site computes each file's SHA-256 locally and looks it up in a database of
known-malicious hashes. Files never leave your computer: hashing and lookup run
entirely in your browser, in our own C++ engine compiled to WebAssembly.

> Status: **work in progress — phase 6 of 7 (hardening)**. All six pages
> work, in Uzbek and English: Scanner, Hash lookup, Database, How it works,
> Lab, and About & limitations. After one visit the site works offline,
> database included. Full documentation, screenshots and an Uzbek README
> come in phase 7.

## What exists now

`core/` — the C++17 engine, no dependencies:

- `Sha256` — streaming SHA-256 written from FIPS 180-4.
- `SignatureTable` — separate-chaining hash table keyed by 32-byte digests,
  index-pool storage, automatic rehash at load factor > 1.0, statistics and
  a chain-length histogram.
- `xq::lab` — what the explanatory pages show, computed in C++: the
  polynomial hash `h*31 + c`, strings that all collide under it ("Aa"/"BB"),
  the HashDoS comparison, and a small table that starts with 7 buckets
  ([ADR 0010](docs/adr/0010-explanatory-pages-run-in-the-engine.md)).
- `SignatureDb` — validating loader for the binary database format
  ([docs/db-format.md](docs/db-format.md)).
- `tools/xqdbcheck` — loads a database with that loader and prints JSON; the
  C++ half of the publishing gate.

`core/bindings/` — JavaScript bindings (Emscripten embind). The same engine
is built to WebAssembly and runs only inside a Web Worker.

`web/` — TypeScript (strict), Vite, no UI framework:

- `src/core/engine.ts` — typed wrapper around the WebAssembly engine.
- `src/scan/` — chunked file reading (4 MiB, one chunk read ahead), progress,
  cancel, the worker message protocol and its client, folder walking for
  drag-and-drop and `<input webkitdirectory>`.
- `src/workers/` — the scan worker.
- `src/db/` — downloads `manifest.json` and the database it names (same
  origin only) and checks that they match before loading.
- `src/sw/` — the service worker, built by our own Vite plugin
  (`build-plugins/service-worker.ts`) into `dist/sw.js`. After one visit
  the site works offline, with the last checked database. A new database
  or a new version of the site is offered, never forced
  ([ADR 0011](docs/adr/0011-offline-service-worker.md)).
- `src/security/` — the one Trusted Types policy. The page's CSP requires
  Trusted Types, so the browser itself refuses HTML strings and any
  script URL that is not this site's
  ([ADR 0012](docs/adr/0012-trusted-types.md)).
- `src/ui/` — the interface (no framework), in Uzbek and English, with
  dark and light themes. Every untrusted name reaches the page as text
  only, through one DOM helper
  ([ADR 0009](docs/adr/0009-ui-design-direction.md)). The pages:
  - Scanner and Hash lookup, with JSON/CSV reports.
  - Database: source, seal, licences, and the live table statistics,
    compared with the Poisson model.
  - How it works: the path file → SHA-256 → bucket → match, with real
    values and a small table you fill yourself.
  - Lab: one changed byte, HashDoS, and the EICAR self-test.
  - About & limitations.
- `index.html` — the site. `harness.html` + `src/harness/` — the phase 2
  developer page, kept for engine tests and benchmarks (not linked).

`tools/db/` — the database builder (Python, standard library only): sample
data, MalwareBazaar export, EMBER2024 files → `signatures.bin` +
`manifest.json`, size budget, publishing gate, and the release pin. See
[docs/db-pipeline.md](docs/db-pipeline.md).

`deploy/db-release.json` — size and SHA-256 of every database file the
deploy downloads from the `db-ember2024` release.

Design decisions: [docs/adr/](docs/adr/). Measurements (database load,
lookup time, hashing speed, bundle size, Lighthouse):
[docs/performance.md](docs/performance.md).

## Build and test

Requirements: `g++` (C++17), `make`, Python ≥ 3.10, coreutils, Node ≥ 22.12
and Emscripten (version in [.emsdk-version](.emsdk-version)).

```bash
source ~/emsdk/emsdk_env.sh   # wherever Emscripten is installed

make check-native   # secret scan + scanner tests + C++ tests (ASan/UBSan)
                    # + SHA-256 cross-check vs. sha256sum + mutation check
                    # + database builder tests (Python vs. C++ loader)
make sample-db      # build + gate the sample database into web/public/db
make release-db     # instead: the pinned EMBER2024 release (what the deploy uses)
make web-check      # WebAssembly build, type check, lint, unit tests,
                    # production build, size budget
make web-slow       # hash 4 GiB + 3 bytes through WebAssembly
make e2e            # Playwright tests of the production build
make check          # all of the above

make bench          # native -O3 benchmark
make bench-web      # WebAssembly benchmark in Node
cd web && npm run dev   # the site on http://localhost:5173
                        # (engine harness: /harness.html)
```

Playwright uses its own Chromium (`npx playwright install chromium`), or the
installed Google Chrome with `XQ_PW_CHANNEL=chrome`.

## Honest limitations

Hash matching only recognises files that are **already known**. Changing a
single byte of a file changes its SHA-256 completely, so a modified sample is
not detected. Results are *Known malicious*, *Not in known-malware list* or
*Could not check* — never "safe". This is not a replacement for an antivirus.

## Data

The daily data source is [MalwareBazaar](https://bazaar.abuse.ch/) by abuse.ch.
Its Terms of Use require abuse.ch's consent before derived data is published;
the maintainer is asking for it. Until it is granted, you can build a
MalwareBazaar database locally with your own free abuse.ch key and load it in
your browser:

```bash
read -rs ABUSE_CH_AUTH_KEY && export ABUSE_CH_AUTH_KEY   # never in a file or the command line
python3 -I tools/db/build_db.py malwarebazaar --out ~/xq-db
```

Meanwhile the public database is built from
[EMBER2024](https://github.com/FutureComputing4AI/EMBER2024) (Apache License
2.0): 309 316 hashes of malicious files first seen up to 2024-12-14, a
**static snapshot** that does not include newer malware. Its licence and
NOTICE are published next to the database
([ADR 0007](docs/adr/0007-ember2024-public-source.md)). The files are the
assets of the GitHub release `db-ember2024`; the deploy downloads them and
stops if any file differs from the SHA-256 pinned in
[`deploy/db-release.json`](deploy/db-release.json)
([ADR 0008](docs/adr/0008-pinned-database-release.md)). Tests and local
development use a **sample database** (the EICAR test file's hash plus
synthetic test data, clearly labelled): `make sample-db`.

Details, sources considered, and the publishing gate:
[docs/db-pipeline.md](docs/db-pipeline.md).

## License

Code: [MIT](LICENSE). Data: under the terms of its source.
