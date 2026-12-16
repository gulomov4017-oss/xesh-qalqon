# XeshQalqon

**Privacy-first malware hash scanner for the browser.** Drop files or
folders. The site computes each file's SHA-256 on your computer and looks it
up in a database of known-malicious hashes. **Your files never leave your
computer:** hashing and lookup run entirely in your browser, in our own C++
engine compiled to WebAssembly.

**Site:** <https://gulomov4017-oss.github.io/xesh-qalqon/> ·
**Oʻzbekcha:** [README.uz.md](README.uz.md)

![The Scanner page: five files checked against the EMBER2024 database](docs/screenshots/scanner.png)

## What it does

- **Scanner.** Drop files or whole folders, or pick them. You get one row
  per file with:
  - the result;
  - the SHA-256 with a copy button;
  - the family and first-seen date when the file is known;
  - search links to MalwareBazaar and VirusTotal (opened only when you
    click; only the hash goes there).

  Files of any size are read in chunks, with progress, speed and a cancel
  button. Reports can be saved as JSON or CSV.
- **Hash lookup.** Paste a list of SHA-256 hashes (an IOC list,
  `sha256sum` output, CSV). Every line is validated, and MD5 or SHA-1
  lines are explained, not silently dropped.
- **Database.** The source, date, size and seal of the database, and the
  live statistics of the C++ hash table: buckets, load factor, chain
  lengths against the Poisson model, lookup time.
- **How it works.** The path file → SHA-256 → bucket → chain, with real
  values, and a small table you fill and watch grow (rehash).
- **Lab.** Three experiments:
  - one changed byte gives a completely different hash;
  - HashDoS: the polynomial hash `h·31 + c` against digest bucketing;
  - the EICAR self-test.
- **About & limitations.** What the site does not do, privacy, threat
  model, licences.

The site is in Uzbek (default) and English, with dark and light themes. It
works with the keyboard and screen readers, on screens down to 360 px wide,
and offline after the first visit.

## Results are honest

There are exactly three results:

| Uzbek | English | Meaning |
|---|---|---|
| Maʼlum zararli | Known malicious | This exact file is in the database. |
| Zararlilar roʻyxatida yoʻq | Not in known-malware list | It is not, which is **not** the same as safe. |
| Tekshirib boʻlmadi | Could not check | The file could not be read, the scan was cancelled, or no database is loaded. |

Hash matching recognises only files that are **already known**. Changing a
single byte of a file changes its SHA-256 completely, so a modified sample is
not detected. This is not a replacement for an antivirus: there is no
real-time protection and no behaviour analysis.

## Privacy model

- No uploads. Files are read by the browser and hashed in a Web Worker.
  The only network requests are for the site's own files and its
  database.
- No analytics, no ads, no cookies. No third-party scripts, fonts or CDNs.
  The Content-Security-Policy allows this site only, so nothing else could
  load.
- Stored on your device: the language and theme choice, and, for offline
  use, a copy of the site and of the database. Results are not stored.
- Text from files and databases is never treated as HTML. The browser
  enforces this (Trusted Types).

Details: [docs/threat-model.md](docs/threat-model.md).

## Screenshots

| | |
|---|---|
| ![Hash lookup in English, light theme: the EICAR test hash is known, an MD5 line is explained](docs/screenshots/lookup.png) | ![Database page: live statistics of the hash table with 309 316 entries, chain lengths against the Poisson model](docs/screenshots/database.png) |
| ![How it works: the text "abc" traced through SHA-256, its bucket key and bucket](docs/screenshots/how-it-works.png) | ![Lab: 4 096 colliding strings, one bucket with the polynomial hash, at most 6 per bucket with SHA-256](docs/screenshots/lab-hashdos.png) |

<img src="docs/screenshots/mobile.png" width="260" alt="The Scanner on a phone: results stacked as cards">

## How it works

1. The browser reads each file in 4 MiB pieces and passes them to the
   C++ `Sha256` (written from FIPS 180-4) running as WebAssembly in a Web
   Worker.
2. The 32-byte digest is looked up in the C++ `SignatureTable`:
   - the first 8 bytes of the digest, modulo a prime, choose the bucket
     (SHA-256 is already evenly spread, so no other hash is needed);
   - the entries in that bucket are compared in full.
3. The database is a binary file of sorted digests, sealed with SHA-256.
   It is checked against its `manifest.json` and again by the C++ loader
   before the table is built.

More: [docs/architecture.md](docs/architecture.md). Measurements (database
load 0.5–1 s, lookups ~0.2 µs, hashing ~100 MB/s, 36 KB initial JS,
Lighthouse 97–100): [docs/performance.md](docs/performance.md).

## Data

The public database is built from
[EMBER2024](https://github.com/FutureComputing4AI/EMBER2024) (Apache License
2.0): 309 316 hashes of malicious files first seen up to 2024-12-14.

- It is a **static snapshot**: it does not include newer malware.
- Its licence and NOTICE are published next to the database
  ([ADR 0007](docs/adr/0007-ember2024-public-source.md)).
- The files are the assets of the GitHub release `db-ember2024`. The
  deploy downloads them and stops if any file differs from the SHA-256
  pinned in [`deploy/db-release.json`](deploy/db-release.json)
  ([ADR 0008](docs/adr/0008-pinned-database-release.md)).

The daily source is meant to be [MalwareBazaar](https://bazaar.abuse.ch/) by
abuse.ch. Its Terms of Use require abuse.ch's consent before derived data is
published, and the maintainer has asked for it. Until then, you can build a
MalwareBazaar database with your own free abuse.ch key and load it in your
browser ("Load your own database"):

```bash
read -rs ABUSE_CH_AUTH_KEY && export ABUSE_CH_AUTH_KEY   # never in a file or the command line
python3 -I tools/db/build_db.py malwarebazaar --out ~/xq-db
```

Tests and local development use a **sample database**: the EICAR test
file's hash plus synthetic test data, clearly labelled (`make sample-db`).
Details, sources considered and the publishing gate:
[docs/db-pipeline.md](docs/db-pipeline.md).

## Run it locally

Requirements:

- `g++` (C++17), `make`, Python ≥ 3.10, coreutils;
- Node ≥ 22.12 (version in [web/.nvmrc](web/.nvmrc));
- Emscripten (version in [.emsdk-version](.emsdk-version)).

```bash
source ~/emsdk/emsdk_env.sh   # wherever Emscripten is installed
make wasm sample-db           # the engine as WebAssembly + the sample database
cd web && npm ci && npm run dev   # http://localhost:5173
```

Tests:

```bash
make check-native   # secret scan + CI tool tests + C++ tests (ASan/UBSan)
                    # + SHA-256 cross-check vs. sha256sum + mutation check
                    # + database builder tests (Python vs. C++ loader)
make web-check      # WebAssembly build, type check, lint, unit tests,
                    # production build, size budget
make web-slow       # hash 4 GiB + 3 bytes through WebAssembly
make e2e            # Playwright tests of the production build
make check          # all of the above

make release-db     # the pinned EMBER2024 release instead of the sample
make bench          # native -O3 benchmark
make bench-web      # WebAssembly benchmark in Node
```

Playwright uses its own Chromium (`npx playwright install chromium`), or the
installed Google Chrome with `XQ_PW_CHANNEL=chrome`. The service worker
runs only in production builds (`npm run build && npm run preview`).

## Repository

| Path | Contents |
|---|---|
| `core/` | The C++17 engine, no dependencies: `Sha256`, `SignatureTable`, `SignatureDb` (loader), `xq::lab`; native tests, cross-check, mutation check, benchmark |
| `core/bindings/` | embind bindings for the WebAssembly build |
| `web/` | TypeScript (strict), Vite, no UI framework: the pages, the scan worker, the service worker, unit and end-to-end tests |
| `tools/db/` | The database builder and publishing gate (Python, standard library only) |
| `tools/ci/` | Secret scanner, deploy check, workflow rules |
| `deploy/db-release.json` | Size and SHA-256 of every database file the deploy downloads |
| `.github/workflows/` | `ci.yml`, `deploy.yml` (after green CI on `main`), `update-db.yml` (daily) |
| `docs/` | Architecture, threat model, database format and pipeline, measurements, decision records, and `LEARNING.uz.md` (the project explained in Uzbek) |

## Documentation

- [Architecture](docs/architecture.md) · [Threat model](docs/threat-model.md) · [Performance](docs/performance.md)
- [Database format](docs/db-format.md) · [Database pipeline](docs/db-pipeline.md)
- [Decision records (ADR 0001–0012)](docs/adr/)
- [LEARNING.uz.md](docs/LEARNING.uz.md): every phase in simple Uzbek, with
  defence questions and answers

## Author and license

By [Ozodbek Gʻulomov](https://github.com/gulomov4017-oss).

Code: [MIT](LICENSE). Data: under the terms of its source.

- EMBER2024: Apache License 2.0. The licence and NOTICE are published with
  the database.
- MalwareBazaar: abuse.ch Terms of Use.
