# Signature database pipeline

How `signatures.bin` and `manifest.json` are built, checked and published.
Code: [`tools/db`](../tools/db) (Python 3.10+, standard library only) and
[`core/tools/xqdbcheck.cpp`](../core/tools/xqdbcheck.cpp). File format:
[db-format.md](db-format.md). Publishing decisions:
[ADR 0006](adr/0006-db-publishing.md) (MalwareBazaar),
[ADR 0007](adr/0007-ember2024-public-source.md) (EMBER2024),
[ADR 0008](adr/0008-pinned-database-release.md) (release pinned by SHA-256).

```
source ──► parse ──► dedupe ──► size budget ──► write ──► read back ──► gate ──► publish
(export,   (by       (earliest  (15 MB; newest  (canonical (Python      (C++ loader,   (only with
 dataset,   column    date,      N days if      bytes)     reader)      not empty,     consent)
 sample)    names)    1st family) needed)                               ≥ 50 % prev.)
```

## Sources

| Source | Licence / terms | Used for |
|---|---|---|
| **Sample** (`sources/sample.py`) | ours (MIT) | What the public site ships today: the EICAR test file's SHA-256, 16 synthetic "test files" anyone can recreate, 20 000 synthetic filler digests. `SAMPLE` flag set. |
| **MalwareBazaar** (`sources/malwarebazaar.py`) | abuse.ch Terms of Use | Default real source. Builds work today with your own key; **publishing needs abuse.ch's consent** (below). |
| **EMBER2024** (`sources/ember.py`) | Apache License 2.0 (dataset card) | **Public source** (decided 2026-12-14, [ADR 0007](adr/0007-ember2024-public-source.md)): malicious records of the test split and the challenge set, a static snapshot up to 2024-12-14. |

### abuse.ch Terms of Use (read 2026-12-14)

Terms at https://abuse.ch/terms-of-use/ — "Effective Date: 4th November 2025,
Last Updated: 21st October 2026". The parts that decide what this project may
do:

- §3.1: "Authenticated Users may access the Platforms for not-for-profit
  purposes, subject to usage limitations imposed by abuse.ch and/or Spamhaus."
- §3.2: access is subject to "Query Volume Limits, and file Export Volume
  Limits, defined as volumes of Queries and Exports reasonably expected for
  non-commercial or non-profit purposes."
- §3.4: "Feodo Tracker, SSL Blacklist and YARAify are all currently free to
  use without limitations according to Creative Commons principles (CC0) for
  both commercial and non-commercial purposes." MalwareBazaar is **not** in
  this list (its FAQ no longer mentions CC0 either).
- §7.3: "You may not: copy, adapt, alter, translate, modify or make
  derivative works based on the Platforms […] without the express consent of
  abuse.ch and/or Spamhaus" and may not "use any high volume automatic,
  electronic or manual process to access, search or harvest information from
  the Platforms".

What the pipeline does about each:

| Rule | Implementation |
|---|---|
| Authenticated, not-for-profit | Key only from `ABUSE_CH_AUTH_KEY`; the project is non-commercial. |
| Export volume; export page: recent sets "not more often than" every 5 min, full dumps "not more than once per hour" | One download per 24 h by default (`--max-age-hours`), cached; the code refuses to go below the provider minimums whatever the flag says. The CI workflow runs once a day. |
| Derived works need consent | A derived database is built and checked, but **published only when the repository variable `XQ_PUBLISH_REAL_DB` is `true`**, which the maintainer sets after receiving written consent ([permission-request.md](permission-request.md)). Until then the site ships the sample database, and users can build their own and load it locally. |
| Attribution | `manifest.json` carries "Malware hash data: MalwareBazaar by abuse.ch" + https://bazaar.abuse.ch/; the site shows it. |
| AI training | Not done. |

### Other sources checked (phase 3)

| Source | Finding |
|---|---|
| YARAify | CC0 (§3.4), but no bulk export (`/export/` → 404), only per-hash API queries, which would be "harvesting". Its files are *scanned*, not *verdicts*: a YARAify hash is not "known malicious". |
| Feodo Tracker, SSL Blacklist | CC0, but IP addresses and certificate hashes, no file hashes. |
| ThreatFox | General Terms of Use (not CC0), same consent question as MalwareBazaar. |
| SOREL-20M | Code Apache-2.0, but the data terms §2(c) forbid to "republish, upload, post, transmit, resell, distribute […] any derivative works created based on the Content". Not usable. |
| VirusShare | MD5 lists only (the format is SHA-256). |
| Team Cymru MHR | Lookup service; bulk enumeration not allowed. |
| EMBER2024 | Apache-2.0 metadata incl. `sha256`, `label`, `family` (ClarAVy), `first_submission_date`. Usable with attribution; static, ends 2024-12-14. |

## EMBER2024 (public source)

What the dataset contains, measured on 2026-12-14 (the zip directories were
read with HTTP Range requests; ELF and PDF test files downloaded in full):

- One zip per file type and split, one JSONL file per week inside.
  Train: 52 weeks (2023-09-24 … 2024-09-21), 20.09 GB of zip files (89 GB
  JSON). Test: 12 weeks (2024-09-22 … 2024-12-14), 4.21 GB (18.3 GB JSON).
  Challenge: 6 315 malicious files that evaded antivirus at first, 32 MB.
- **Every record appears twice** in the JSONL. Counted by unique SHA-256 the
  numbers match the dataset card exactly; the builder merges the copies.
- Exactly 50 % of the records are malicious, in every file type and week:
  303 000 of the 606 000 test files. (An early 3 506-line sample from the
  start of one Win32 file showed 43.7 %; the full build corrected it.)
- 15 MB holds about 415 000 entries, so the whole test split plus the
  challenge set fits without a time window. Adding the train split (another
  20 GB) would only add the newest 4–7 train weeks.

Files used (option A, `make ember-db EMBER_DIR=…`):

```bash
mkdir -p ~/ember2024 && cd ~/ember2024
for f in Win32_test Win64_test Dot_Net_test APK_test ELF_test PDF_test challenge; do
  curl -fL -C - -O "https://huggingface.co/datasets/joyce8/EMBER2024/resolve/main/$f.zip"
done
```

The zips are read directly (no unpacking). Next to the database the builder
writes:

- `LICENSE-EMBER2024.txt`: the upstream Apache License 2.0 text, verbatim
  (§4(a)); kept in the repository as `licenses/EMBER2024-LICENSE.txt`.
- `NOTICE.txt`: attribution and citation, "static snapshot up to
  2024-12-14", the changes made (§4(b)), and every input file with its
  size and SHA-256, so the build can be reproduced and checked. Upstream has
  no NOTICE file of its own.
- `manifest.json` with `snapshot_until: "2024-12-14"` and the attribution.

The EICAR test entry is added (`--with-eicar`) so the site's self-test works
with this database; NOTICE says so.

Every input whose name is a dataset file must match the size and SHA-256
that Hugging Face publishes for it (`PUBLISHED_FILES` in
`sources/ember.py`), checked before parsing. The first download of
`Win32_test.zip` stopped at 980 MB of 2 593 MB; without this check it would
have produced a smaller database without any error.

Build of 2026-12-14 (`make ember-db`, 7 files, 18.5 GB of JSON):

| | |
|---|---|
| Malicious records read | 612 315 (each twice) → 309 315 unique: 303 000 test + 6 315 challenge, no overlap |
| Entries | 309 316 (with EICAR), 4 315 families, 51 446 (16.6 %) without a family |
| Most common families | berbew 46 050, wacatac 19 022, mimikatz 8 867, expiro 8 550, cosmu 7 462 |
| First seen | 2023-09-24 … 2024-12-14 (303 964 from 2024-09-22 on; older ones are challenge files) |
| File | 11 186 326 bytes (10 625 761 gzip), no time window needed |
| Build | 3 min 30 s (parse 203 s), 253 MB peak memory; gate passed (Python reader, C++ loader, EICAR found) |
| In the WebAssembly engine (Node) | load 71 ms cold, 57 ms warm; lookup 62 ns hit, 42 ns miss |

## Release and deploy

The database is not committed. Its files are the assets of the GitHub
release `db-ember2024`, and the repository pins each of them by size and
SHA-256 ([ADR 0008](adr/0008-pinned-database-release.md)).

```bash
make ember-db EMBER_DIR=~/ember2024   # build + gate -> build/db-ember2024/
make ember-release                    # gate again, pin, write RELEASE_NOTES.md, compare
```

`make ember-release` writes `deploy/db-release.json` (commit it) and
`build/db-ember2024/RELEASE_NOTES.md` (the release description, not an
asset). The release gets exactly the four pinned files, in this order:
`signatures.bin`, `LICENSE-EMBER2024.txt`, `NOTICE.txt`, `manifest.json`.

The deploy (`.github/workflows/deploy.yml`, after every green CI run on
`main`, or by hand) runs `make release-db`, then builds the site:

1. `build_db.py fetch-release` downloads
   `https://github.com/gulomov4017-oss/xesh-qalqon/releases/download/db-ember2024/<file>`
   for every pinned file. GitHub redirects to its file storage; only
   `https://` redirects are followed, and no more than the pinned size plus
   one byte is read. HTTP 404, a different size or a different SHA-256
   stops the run. The files go to a temporary directory first, and
   `web/public/db` appears only when all of them match.
2. `build_db.py verify --require-real --xqdbcheck … --expect-found <EICAR>`:
   the publishing gate again (Python reader, C++ loader).
3. After `npm run build`, `build_db.py check-release --dir web/dist/db`
   compares the built site's copy with the pin.

Rehearsed on 2026-12-14, before the release existed: the real URL answered
404 and the fetch stopped with exit 1, writing nothing. The same four files
served locally passed all three steps. One changed byte in `NOTICE.txt` was
refused. The download code followed GitHub's real redirect for a public
release asset and read the same bytes as `curl`.

## The Auth-Key

- Read from the `ABUSE_CH_AUTH_KEY` environment variable only; nothing else
  reads it. In CI it is the repository secret of the same name.
- Must be 16–256 letters, digits, `-` or `_` (it goes into a URL path, so
  `/`, `?`, `#`, `%` are refused before any request).
- Used to build exactly one URL, `https://mb-api.abuse.ch/v2/files/exports/<key>/<dataset>`,
  as the export page documents.
- Never printed, logged, cached or put into an error. Every download error
  becomes a new message raised outside the `except` block, so a traceback has
  no URL; `HTTPError` objects are closed at once (otherwise Python's
  `ResourceWarning` prints the error, URL included — a test found this).
  The CLI prints no tracebacks and passes every message through `redact()`.
- Tests (`tools/db/tests/test_malwarebazaar.py`, `test_cli.py`) use a fake
  key and check stdout, stderr, tracebacks and every cache file; a planted
  leak (`raise … from error`) makes them fail.
- The secret scanner (`make secrets-check`) fails CI if a key-like value is
  committed in code, a URL or an `Auth-Key` header.

Local use, without the key in shell history:

```bash
read -rs ABUSE_CH_AUTH_KEY && export ABUSE_CH_AUTH_KEY
python3 -I tools/db/build_db.py malwarebazaar --out ~/xq-db   # not web/public: not for publishing
```

Then load `~/xq-db/signatures.bin` with "load your own database" on the site.

### Not yet verified

The CSV column list and the full-dump file name are documented only behind
the abuse.ch login. The parser finds columns by name (`sha256_hash`,
`first_seen_utc`, `signature`) from the header line, and **stops** with
`FormatChangedError` if there is no such header or more than 1 % of rows have
no valid hash — so a misread file can never become a published database. The
dataset name can be given with `--dataset` (allowed: `[a-z0-9_-]+.csv|.txt`,
optionally `.zip`). The first real run will confirm both.

## Size budget and time window

SHA-256 digests are random-looking bytes, so gzip barely helps (14.98 MB →
14.54 MB in the measurement below), and Pages may serve `.bin` uncompressed.
The budget (default 15 MB = 15 000 000 bytes, `--budget-mb`) is therefore
applied to the raw file size: about **416 000 entries**.

If everything does not fit, the builder keeps the newest entries: the largest
window of N days (counted back from the newest first-seen date) that fits,
or exactly `--window-days N`. Entries with unknown dates are left out when a
window applies. The build report lists the options:

```
size options (budget 15000000 bytes):
        everything:   1200000 entries    43219990 bytes over budget
       last 7 days:      4808 entries      191427 bytes fits
      last 30 days:     20200 entries      747190 bytes fits
      last 90 days:     60579 entries     2200834 bytes fits
     last 180 days:    120673 entries     4364218 bytes fits
     last 365 days:    241078 entries     8698798 bytes fits
     last 730 days:    464993 entries    16759738 bytes over budget
```

## The gate

`build_db.py verify` decides whether a database may replace the published
one:

1. `manifest.json` is valid (schema 1) and describes exactly this file:
   size, SHA-256, integrity seal, counts, source, sample flag, date.
2. The Python reader (`dbformat.read_db`) accepts it — the same checks in
   the same order as the C++ loader.
3. `--xqdbcheck core/build/xqdbcheck`: the C++ loader (sanitizer build, the
   code the browser runs as WebAssembly) accepts it and agrees with the
   manifest; `--expect-found` digests must be present.
4. Not empty; `--require-real`: not sample data; `--previous`: at least 50 %
   (`--min-ratio`) of the previously published entry count, which catches a
   truncated or failed upstream export.

`make sample-db` runs the same gate on the sample database, with the EICAR
hash and synthetic test file #1 as `--expect-found`.

The Python reader and the C++ loader are also compared directly: 159 files
(valid, bit flips, resealed corruptions, lying counts, truncations) must get
the same verdict from both (`tests/test_cross_cpp.py`, 11 different error
codes reached). `testdata/db-v1-golden.json` pins the exact bytes that the
Python and TypeScript writers produce, and `testdata/manifest-v1-cases.json`
the manifest rules shared with the web worker.

## In the browser

The worker fetches `db/manifest.json`, checks it
([`web/src/db/manifest.ts`](../web/src/db/manifest.ts)), refuses files above
the engine limit before downloading, then fetches the `.bin` file — same
origin only, no cookies, no redirects, reading no more than the announced
size. Before loading it compares the header (size, magic, version, sample
flag, entry and family counts, integrity seal) with the manifest; the loader
then verifies the seal over every byte. Any failure leaves the previously
loaded database in place and shows the reason (`manifest_invalid`,
`database_mismatch`, `integrity_mismatch`, …).

## CI

- `ci.yml`: `make db-test` (110 tests) in the native job; `make sample-db`
  (build + gate) before the web build and e2e tests.
- `deploy.yml`: after every green CI run on `main`, or by hand. Pinned
  release → gate → site build → GitHub Pages → check that every deployed
  file is served as built ([Release and deploy](#release-and-deploy)).
- `update-db.yml`: daily at 03:17 UTC and on demand. Without the secret it
  reports "nothing built" and succeeds. With it: download, build, gate,
  summary. Upload and release only when `XQ_PUBLISH_REAL_DB == 'true'`; the
  publish job is the only one with write permission. A failure at any step
  publishes nothing, so the previous database stays.

## Measurements (2026-12-14, this machine)

Synthetic MalwareBazaar-format CSV, 1 200 000 rows (319 MB), 1 500 families:

| Step | Time |
|---|---:|
| parse + dedupe | 13.4 s |
| choose window (binary search) | 7.8 s |
| write | 2.9 s |
| read back (Python reader) | 1.1 s |
| whole run | 26.3 s, 536 MB peak memory |

Result: 647-day window, 415 567 entries, 14 980 402 bytes. That file in the
WebAssembly engine (Node): load 177 ms cold, ~140 ms warm; lookup 154 ns
(hit) / 98 ns (miss) inside the engine. Native gate (`xqdbcheck`, ASan):
361 ms.

EMBER2024 `challenge.zip` (local, not published): 6 315 malicious files,
312 families (2 995 without a family), 231 042 bytes, built in 2.8 s, passes
the gate.
