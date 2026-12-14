# XeshQalqon

**Privacy-first malware hash scanner for the browser.** Drop files or folders;
the site computes each file's SHA-256 locally and looks it up in a database of
known-malicious hashes. Files never leave your computer: hashing and lookup run
entirely in your browser, in our own C++ engine compiled to WebAssembly.

> Status: **work in progress — phase 2 of 7 (WebAssembly + worker)**. There
> is a developer test page but no real interface yet (phase 4). Full
> documentation, screenshots and an Uzbek README arrive in phase 7.

## What exists now

`core/` — the C++17 engine, no dependencies:

- `Sha256` — streaming SHA-256 written from FIPS 180-4.
- `SignatureTable` — separate-chaining hash table keyed by 32-byte digests,
  index-pool storage, automatic rehash at load factor > 1.0, statistics.
- `SignatureDb` — validating loader for the binary database format
  ([docs/db-format.md](docs/db-format.md)).

`core/bindings/` — JavaScript bindings (Emscripten embind). The same engine
is built to WebAssembly and runs only inside a Web Worker.

`web/` — TypeScript (strict), Vite, no UI framework:

- `src/core/engine.ts` — typed wrapper around the WebAssembly engine.
- `src/scan/` — chunked file reading (4 MiB, one chunk read ahead), progress,
  cancel, the worker message protocol and its client, folder walking for
  drag-and-drop and `<input webkitdirectory>`.
- `src/workers/` — the scan worker.
- `index.html` + `src/harness/` — temporary developer page (replaced in
  phase 4).

Design decisions: [docs/adr/](docs/adr/).

## Build and test

Requirements: `g++` (C++17), `make`, `python3`, coreutils, Node ≥ 22.12 and
Emscripten (version in [.emsdk-version](.emsdk-version)).

```bash
source ~/emsdk/emsdk_env.sh   # wherever Emscripten is installed

make check-native   # secret scan + scanner tests + C++ tests (ASan/UBSan)
                    # + SHA-256 cross-check vs. sha256sum + mutation check
make web-check      # WebAssembly build, type check, lint, unit tests,
                    # production build, size budget
make web-slow       # hash 4 GiB + 3 bytes through WebAssembly
make e2e            # Playwright tests of the production build
make check          # all of the above

make bench          # native -O3 benchmark
make bench-web      # WebAssembly benchmark in Node
cd web && npm run dev   # developer page on http://localhost:5173
```

Playwright uses its own Chromium (`npx playwright install chromium`), or the
installed Google Chrome with `XQ_PW_CHANNEL=chrome`.

## Honest limitations

Hash matching only recognises files that are **already known**. Changing a
single byte of a file changes its SHA-256 completely, so a modified sample is
not detected. Results are *Known malicious*, *Not in known-malware list* or
*Error* — never "safe". This is not a replacement for an antivirus.

## Data

The signature data source is MalwareBazaar (abuse.ch). Its Terms of Use do not
grant redistribution of derived data, so the public site will ship a
**synthetic sample database** only; users can build a database locally with
their own abuse.ch key and load it in their browser. Details in phase 3.

## License

Code: [MIT](LICENSE). Data: under the terms of its source.
