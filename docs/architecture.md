# Architecture

XeshQalqon is a static website. There is no server code: GitHub Pages
serves files, and everything else happens in the visitor's browser. This
page shows the parts, how a file and the database travel through them, and
where each decision is recorded.

## The parts

```mermaid
flowchart LR
  subgraph Browser
    UI["Page (TypeScript UI)<br/>src/ui"]
    W["Scan worker<br/>src/workers"]
    E["C++ engine (WebAssembly)<br/>Sha256 · SignatureTable · SignatureDb"]
    SW["Service worker<br/>src/sw"]
    C[("Cache Storage<br/>app shell + one database pair")]
  end
  F["Your files"] -- "File.slice, 4 MiB" --> W
  UI <-- "checked messages<br/>src/scan/protocol.ts" --> W
  W <--> E
  W -- "same-origin fetch" --> SW
  UI -- "page, scripts" --> SW
  SW <--> C
  SW -- "network, when there is one" --> P["GitHub Pages<br/>web/dist + db/"]
```

| Part | Where | What it does |
|---|---|---|
| C++ engine | `core/` | `Sha256` (FIPS 180-4, streaming), `SignatureTable` (separate chaining, index pool, rehash at α > 1), `SignatureDb` (validating loader of the binary format), `xq::lab` (what the explanatory pages show). Native tests run under ASan and UBSan. |
| Bindings | `core/bindings/` | embind wrappers. The same C++ is built to WebAssembly with Emscripten. |
| Engine wrapper | `web/src/core/engine.ts` | Typed API over the WebAssembly module. It turns C++ results into plain TypeScript values. |
| Scan worker | `web/src/workers/`, `web/src/scan/` | Owns the engine. Reads files in chunks, hashes, looks up, loads the database, answers the page. |
| Page | `web/src/ui/` | Six pages, two languages, two themes. Holds no engine code: the size check fails the build if the engine reaches the page's JavaScript. |
| Service worker | `web/src/sw/` | Offline copy of the site and of the last checked database (ADR 0011). |
| Database tools | `tools/db/` | Python, standard library only. Builds `signatures.bin` + `manifest.json` from sample data, MalwareBazaar or EMBER2024, and gates them. |
| Workflows | `.github/workflows/` | CI, the daily database build, the deploy (see [CI/CD](#cicd)). |

## Scanning a file

1. The user drops files or folders, or picks them. `collect-files.ts`
   walks folders for both drag-and-drop and `<input webkitdirectory>`.
2. The page sends the `File` objects to the worker. A `File` is a handle:
   the browser passes the reference, not the contents.
3. The worker reads each file with `File.slice` in 4 MiB chunks, one chunk
   ahead (ADR 0005), and feeds them to the C++ `Sha256.update`. Memory
   stays flat for files of any size; a test hashes more than 4 GiB.
4. The finished digest (32 bytes) goes to `SignatureTable.find`.
   - The bucket is the digest's first 8 bytes, big-endian, modulo a
     prime bucket count (ADR 0002).
   - The chain is walked with full 32-byte comparisons.
5. The worker sends progress (bytes, MB/s) and the result: *Known
   malicious* (with family and first-seen date), *Not in known-malware
   list*, or *Could not check* (ADR 0009). Cancel stops at the next chunk.

Nothing is uploaded. The only network requests are for the site's own
files and its database.

## Loading the database

The worker loads the database once at start-up, or when the user loads
their own file.

1. **`manifest.json`.** Same origin only, no cookies, no redirects, at
   most 16 KiB. Every field is checked (`src/db/manifest.ts`): file name
   pattern, sizes, counts, dates, a source name in printable ASCII,
   SHA-256 and seal in hex.
2. **The file it names.** Read with a running byte limit, so the worker
   never holds more than the manifest announced. The header must match
   the manifest: size, magic, format version, sample flag, counts, seal.
3. **The C++ loader** (`SignatureDb`, [db-format.md](db-format.md)) checks
   the file again, in order:
   - the header, and that its sizes add up to the exact file size, before
     anything is allocated;
   - the seal, a SHA-256 of the whole file computed by our `Sha256`;
   - strictly increasing (so unique) digests;
   - record and family-name bounds;
   - no control or bidi characters in names.

   Only then does it fill a `SignatureTable`, sized from the header so
   that no rehash is needed.
4. The page shows the source, date, entry count, size and load time. With
   EMBER2024 (309 316 entries, 11.2 MB) this takes 0.47–1.06 s on a laptop
   ([performance.md](performance.md)).

A file that fails any check is refused with a reason code, and the
database already loaded stays.

## Where the database comes from

```mermaid
flowchart LR
  S["Source data<br/>EMBER2024 / MalwareBazaar"] --> B["tools/db<br/>build + gate"]
  B --> R["GitHub release<br/>db-ember2024"]
  R -- "SHA-256 pinned in<br/>deploy/db-release.json" --> D["deploy.yml"]
  D --> P["GitHub Pages /db/"]
```

- **The site's database** is EMBER2024: a static snapshot of malicious
  files first seen up to 2024-12-14 (ADR 0007).
- **It is stored** as files of the `db-ember2024` release.
- **The deploy downloads them** and stops if any byte differs from the
  pin committed in `deploy/db-release.json` (ADR 0008). Then the
  publishing gate runs: the Python reader, the C++ loader under
  sanitizers, "real data", "EICAR self-test entry found".
- **MalwareBazaar** data is built daily by `update-db.yml`, but published
  only after abuse.ch gives consent (ADR 0006). Until then, anyone can
  build it locally with their own key and load it in their own browser.
- **Tests and local development** use a sample database: the EICAR test
  file's SHA-256 plus synthetic entries, clearly labelled.

## Offline and updates

The service worker (ADR 0011) keeps two caches:

- the app shell, versioned by the SHA-256 of every file;
- one database pair, stored file first and manifest second, after a full
  SHA-256 check.

After one visit, every page works offline. A newer database, or a newer
version of the site, is announced in a status bar and applied only when
the user clicks.

## Security layers

| Layer | Where |
|---|---|
| Strict CSP in a `<meta>` tag: only this site, no inline code, no eval, WebAssembly allowed | `web/index.html`, pinned by `test/unit/csp.test.ts` |
| Trusted Types: no HTML or script strings, one policy for this site's script URLs | ADR 0012, `src/security/` |
| Untrusted text (file names, database names) written with `textContent` only, through `el()` | ADR 0009, `src/ui/dom.ts`, lint rules |
| Every message, manifest and database file validated before use | `protocol.ts`, `manifest.ts`, `sw/messages.ts`, C++ loader |
| No third-party code at run time: no CDN, no fonts, no analytics | the CSP enforces it |

Threats, assumptions and what is out of scope:
[threat-model.md](threat-model.md).

## CI/CD

```mermaid
flowchart LR
  push["push / pull request"] --> CI["ci.yml<br/>secrets · native · web"]
  CI -- "green, on main" --> DE["deploy.yml<br/>decide · build · deploy · verify"]
  cron["daily 03:17 UTC"] --> UD["update-db.yml<br/>build · gate · (publish)"]
```

- **`ci.yml`** runs on every push and pull request, in three jobs:
  - **secrets:** secret scan of the tree and the whole history, plus the
    rules for the workflow files (actions pinned to a commit, read-only
    default permissions, no `pull_request_target`);
  - **native:** C++ tests under ASan and UBSan, a cross-check against
    `sha256sum`, the mutation check, the database builder tests;
  - **web:** WebAssembly build, type check, lint, unit tests, the 4 GiB
    test, production build, size budget, end-to-end tests in Chromium.
- **`deploy.yml`** starts when CI passes on `main`. It deploys only the
  commit that is still the tip of `main`, with the pinned database. Then
  it downloads every file from the live site and compares it with the
  build (`tools/ci/check_site.py`).
- **`update-db.yml`** builds the MalwareBazaar database daily. It
  publishes only with the consent switch on.
- **Dependabot** opens weekly pull requests for npm packages and the
  pinned actions.

## Decision records

| ADR | Decision |
|---|---|
| [0001](adr/0001-binary-signature-db-format.md) | Own binary database format: sorted 32-byte digests, records, a deduplicated name table, a SHA-256 seal |
| [0002](adr/0002-bucket-index-from-digest-prefix.md) | Bucket = first 8 bytes of the digest modulo a prime; no extra hash function |
| [0003](adr/0003-index-pool-instead-of-node-pointers.md) | Chains as 32-bit indices into one pool, not one heap node per entry |
| [0004](adr/0004-webassembly-engine.md) | The engine is our C++ compiled to WebAssembly, in a Web Worker |
| [0005](adr/0005-chunk-size.md) | 4 MiB chunks, one read ahead |
| [0006](adr/0006-db-publishing.md) | Daily build, two gates, publish only with consent |
| [0007](adr/0007-ember2024-public-source.md) | EMBER2024 as the public database for now |
| [0008](adr/0008-pinned-database-release.md) | The deploy takes the database from a release pinned by SHA-256 |
| [0009](adr/0009-ui-design-direction.md) | Interface design "Asbob"; fixed result names; text-only rendering |
| [0010](adr/0010-explanatory-pages-run-in-the-engine.md) | The explanatory pages compute in the C++ engine |
| [0011](adr/0011-offline-service-worker.md) | Offline support with our own service worker |
| [0012](adr/0012-trusted-types.md) | Trusted Types on top of the CSP |
