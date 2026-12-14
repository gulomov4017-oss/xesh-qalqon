# ADR 0004: The engine runs as WebAssembly in a Web Worker

- Status: accepted (phase 2)

## Context

Hashing and lookups must be our own C++ code (core/), running in the
visitor's browser, on files of many gigabytes, without freezing the page.
The site is static (GitHub Pages) with a strict Content Security Policy:
`script-src 'self' 'wasm-unsafe-eval'`, no `'unsafe-eval'`.

## Decisions

1. **Compile core/ with Emscripten to WebAssembly**, bindings in
   `core/bindings/xq_bindings.cpp` (embind). The core stays plain C++17 that
   the native sanitizer tests cover; the bindings only adapt types.
2. **Load the engine only in a dedicated Web Worker.** The page never
   instantiates it. A worker has its own thread, so a 30-second hash of a big
   file cannot block scrolling, typing or the cancel button.
3. **Separate `.wasm` file, not `SINGLE_FILE`.** `SINGLE_FILE` embeds the
   binary as base64 inside the JavaScript glue: about 33 % larger, parsed as
   a string before it can be compiled, not streamable, and a `data:` URL
   that a strict CSP would have to allow. A separate file is served with the
   right MIME type, compiled while it downloads, cached on its own, and
   matched by `'self'`.
4. **One build for both the worker and Node** (`-sENVIRONMENT=worker,node`).
   Unit tests run the exact artifact that ships. The glue's Node-only
   `import("node:module")` is replaced by a stub in the browser bundle
   (`web/vite.config.ts`).
5. **`-sDYNAMIC_EXECUTION=0`**: embind otherwise generates call wrappers with
   `new Function`, which is `eval` and would need `'unsafe-eval'`. A unit
   test (`glue-safety.test.ts`) fails if the generated glue ever contains
   `eval(`, `new Function` or `Function(`.
6. **`-fno-exceptions`**: the core throws nothing on valid input; a bug
   aborts the module instead of unwinding. Smaller and simpler.
7. **One copy, through memory views.** JavaScript cannot hand C++ a pointer.
   Each C++ object owns a buffer in WASM memory and returns a `Uint8Array`
   view of it; JS copies the chunk in and calls `update(length)`. Growing
   WASM memory *detaches* every existing view, so the TypeScript wrapper
   asks for a fresh view right before each copy and never stores one (a unit
   test grows memory between two chunks).
8. **Hard limits at the boundary**: at most 64 MiB per `update`, at most
   256 MiB per database file, chunk sizes 64 KiB–64 MiB in scan requests,
   every worker message validated (`parseRequest`).

## Measurements (2026-12-14)

Same machine as the phase 1 numbers. Node 22.22 (V8), Chrome 159,
Emscripten 7.0.5 `-O3`. Commands: `make bench-web`, `npm run e2e:bench`.

| | Native g++ -O3 | WASM in Node | WASM in Chrome (worker) |
|---|---:|---:|---:|
| SHA-256, data already in memory | 300 MB/s | 142–145 MB/s | — |
| SHA-256 of a Blob/File, 4 MiB chunks | — | 134 MB/s | 120 MB/s (in-memory Blob), 113 MB/s (512 MiB file from disk) |
| Load 1.2 M-entry database (43.2 MB) | 216 ms | 548 ms cold, 468 ms warm | — |
| Lookup, stored key / absent key | 90 / 53 ns | 188 / 126 ns | — |
| One lookup called from JavaScript | — | 3.2 µs | — |

- WebAssembly runs this code at about half of native speed. The browser's
  own `crypto.subtle.digest` reaches 660–960 MB/s (OpenSSL with the CPU's
  SHA instructions), but it needs the whole file in memory at once, so it
  cannot hash a 10 GB file at all.
- **Tried and not adopted**: unrolling the 64 rounds by eight (renaming the
  working variables instead of shifting them) gave +12 % (163 MB/s);
  cheaper `Ch`/`Maj` formulas gave nothing on top. Not worth giving up code
  that reads like FIPS 180-4.
- **Cold vs warm**: V8 first runs WebAssembly with a quick baseline compiler
  (Liftoff) and optimizes hot functions later (TurboFan). The first database
  load a visitor sees is the cold one: 548 ms, inside the 2 s budget.
  Presized and growing tables cost the same once warm; an earlier run that
  seemed to show "presized is slower" only measured which load ran first.
- Most of the database load is the integrity check: SHA-256 of 43 MB at
  ~145 MB/s ≈ 300 ms.
- The 3.2 µs per call from JavaScript is embind converting a string in and
  an object out; the engine's own lookup is < 0.2 µs. It only matters for
  bulk lookups (phase 4 may add a batch call).

## Consequences

- Building needs Emscripten (pinned in `.emsdk-version`; CI checks out that
  tag's commit). The generated glue and `.wasm` are build output, not
  committed.
- A dedicated worker served by GitHub Pages does not inherit the page's
  `<meta>` CSP (workers take their policy from response headers, which Pages
  cannot set). The worker runs only our own bundled code with no `eval`;
  this goes into the threat model (phase 6).
