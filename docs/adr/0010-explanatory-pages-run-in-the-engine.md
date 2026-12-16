# ADR 0010: The explanatory pages compute in the C++ engine

- Status: accepted (phase 5, 2026-12-16)

## Context

Phase 5 adds four pages: Database, How it works, Lab, and About &
limitations. Three of them show how the hash table works:

- **Database** shows the live table: buckets, load factor, chain lengths,
  rehash count and lookup time.
- **How it works** follows one input through SHA-256, its bucket and its
  chain. It also has a small table that the reader fills with names and
  watches grow.
- **Lab** has three experiments:
  - one changed byte gives a completely different hash;
  - HashDoS: strings that collide on purpose under the polynomial
    `h*31 + c`, against bucketing by the SHA-256 digest;
  - the EICAR self-test.

It would be easy to draw all of this in TypeScript, for example with a
`Map` for the small table or a JavaScript copy of `h*31 + c`. But the
page would then show a model of the engine, not the engine itself. It
would also break the project rule that hashing and the hash table are our
C++ code, and that JavaScript is only UI and glue.

## Decision

**Every hash, bucket, chain and table on these pages comes from the C++
engine, in the scan worker.**

- New C++ (`core/include/xq/lab.h`, `core/src/lab.cpp`), tested natively
  (`core/tests/test_lab.cpp`) and by the mutation check:
  - `polynomial_hash`: XeshJadval's `h = h*31 + byte` on `uint64`.
  - `colliding_strings`: every string made of `blocks` pieces, each "Aa"
    or "BB". `h("Aa") = h("BB") = 2112`, and
    `h(XY) = h(X)·31^|Y| + h(Y)`, so all 2^blocks strings share one hash.
  - `hash_dos`: puts those strings into next_prime(2^blocks) buckets in
    two ways, by polynomial hash and by the SHA-256 key the scanner uses.
    It reports, for each way, the buckets used, the longest chain and the
    total comparisons.
  - `build_demo`: a real `SignatureTable` that starts with 7 buckets.
    Each word is hashed with SHA-256 and inserted. For every step it
    records the bucket the word went to, whether it was a duplicate, and
    whether the table grew.
- `SignatureTable::chain_histogram(slots)`: how many buckets have a chain
  of length 0, 1, … (the last slot counts "this long or longer").
- Bindings ABI 2 (`kEngineAbiVersion`):
  - `Database.bucketCount`, `Database.chainHistogram`;
  - `bucketKeyDecimal`, `polynomialHash`, `collidingStrings`, `hashDos`,
    `demoTable`.
  - The trace of one hash uses the existing `bucketOfHex` and `chainHex`.
- Five new worker requests, each checked by `parseRequest` and bounded:
  `table-report`, `time-lookups`, `trace`, `hash-dos`, `demo-table`.
  - The bounds are in `web/src/core/limits.ts`: at most 64 names of
    64 bytes, 16 blocks, 1009 starting buckets, and 5 million timed
    lookups.
  - The C++ side clamps the names, their length and the blocks again.
- The pages hash text and files with the scanner's own job (`client.scan`
  of a `Blob`).
  - In the Lab, the copy with one changed byte is
    `new Blob([file.slice(0, i), byte, file.slice(i + 1)])`. It is built
    in memory and only refers to the original file, so the file itself is
    not copied or changed and never leaves the browser.
- JavaScript computes only what the C++ table is compared against, plus
  display:
  - the Poisson expectation `m·e^(−α)·α^k/k!` and `1 + α/2`;
  - how many hex digits and bits differ between two digests;
  - number formatting.

**The main bundle never imports values from `engine.ts`.** If the page
imports anything that reaches the WebAssembly glue, such as `loadEngine`,
the glue moves into the page's first download. Tried on this build: main
JS went from 31.8 to 43.1 KB gzip.

A plain constant does not do this today: tree-shaking drops the unused
glue. The rule does not rely on that. Constants shared by the page, the
protocol and the engine live in `limits.ts`, which imports nothing.
`npm run size` checks the result on every build:

- the page's initial scripts must not contain `WebAssembly.instantiate` or
  the `xq-core` file name;
- the scan worker must contain them, so the markers are known to be real.

The glue's export name `createXqCore` is no use as a marker: minification
renames it. The check was tested by importing `loadEngine` into the page:
it failed, as it should.

**EICAR:**

- The site never contains the EICAR test string.
- The Lab links to the official page,
  `https://www.eicar.org/download-anti-malware-testfile/`.
- It shows the expected SHA-256 and checks that the loaded database has
  it.

**Lists in the catalogue** (limitations, privacy, threat model, EICAR
steps) are `readonly string[]`. The `Catalog` type requires the same
shape in English, and the i18n test requires the same number of items in
both languages.

**The About page** puts Limitations first, then:

- Privacy;
- a short threat model (what it protects against, and what it does not);
- data and licences: EMBER2024 under Apache-2.0, MalwareBazaar not
  published until consent, the code under MIT;
- the source link;
- the author: Ozodbek Gʻulomov, with a link to the author’s GitHub page.

**Every page ends with the same short line**: "Muallif: Ozodbek Gʻulomov ·
GitHub" ("Author: …" in English). It is outside `<main>`, so the pages,
which replace the contents of `<main>`, do not remove it. The name is a
proper name: it is written the same in both languages, with the official
ʻ (U+02BB). It lives in `src/ui/site.ts`, not in the catalogue. The
maintainer asked for this on 2026-12-16; at first the name was only in
`LICENSE`.

## Consequences

- The numbers on the Database page are the table the scanner is using. For
  the EMBER2024 database that is 309 316 entries in 309 317 buckets
  (α = 1.000). The chain-length histogram is within a few buckets of the
  Poisson model, and the rehash count is 0 because the loader sizes the
  table up front.
- The phone-book table grows by the same rule as the database table, from
  7 to 17 buckets when the 8th name arrives. This makes the rehash, which
  the loaded database never needs, visible.
- The lookup timing runs inside WebAssembly with random keys, so the
  JavaScript call costs are not counted. The result depends on the
  machine (84 ns found / 60 ns not found on the development laptop).
- Size:
  - WASM: 46 KB → 58.9 KB (26.5 KB gzip).
  - Main JS: 47 KB → 95 KB (31.8 KB gzip), mostly the text of the new
    pages in two languages. The initial-JS budget is 150 KB gzip.
- The HashDoS note on the Lab page is honest about the limits of the demo.
  SHA-256 is public too, so with enough attempts someone could find inputs
  that share a bucket. That does not matter here, because we choose the
  table's keys, not an attacker. Programs that take keys from the internet
  use a hash with a secret seed, such as SipHash.
