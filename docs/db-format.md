# signatures.bin — format version 1

The signature database is one binary file. The C++ loader
(`core/src/signature_db.cpp`) reads it; the Python builder (`tools/db`) writes
it and reads it back. The C++ and TypeScript test writers
(`core/tests/support/db_writer.cpp`, `web/test/support/db-writer.ts`) follow
the same rules. `testdata/db-v1-golden.json` pins the exact bytes the Python
and TypeScript writers must produce, and `tools/db/tests/test_cross_cpp.py`
checks that the Python reader and the C++ loader give the same verdict on the
same files.

All integers are **little-endian**. All offsets are from the start of the file.

## Header (96 bytes)

| Offset | Size | Field | Rules |
|---:|---:|---|---|
| 0 | 8 | `magic` | `58 51 53 49 47 44 42 00` = `"XQSIGDB\0"` |
| 8 | 2 | `format_version` | `1`. Any other value: reject (`unsupported_version`). |
| 10 | 2 | `flags` | bit 0 = `SAMPLE` (synthetic test data). Unknown bits: reject. |
| 12 | 4 | `entry_count` (n) | ≤ 4 294 967 294 |
| 16 | 4 | `family_count` (f) | ≤ 65 535 |
| 20 | 4 | `strings_size` (s) | ≤ 64 · f |
| 24 | 8 | `generated_at` | Unix seconds, UTC |
| 32 | 32 | `source` | 1–32 printable ASCII bytes (0x20–0x7E), then only NUL bytes. `"MalwareBazaar"`, `"SAMPLE"`, … |
| 64 | 32 | `integrity` | SHA-256 of bytes `[0, 64)` followed by bytes `[96, end)` |

`integrity` covers every byte of the file except itself.

## Body (starts at offset 96)

| Section | Size | Content |
|---|---:|---|
| digests | 32 · n | Raw SHA-256 digests, sorted ascending byte-wise, **strictly** increasing (no duplicates). |
| records | 4 · n | Record *i* describes digest *i*: `u16 family_id`, `u16 first_seen_day`. |
| string offsets | 4 · (f + 1) | `u32`, offset of each family name in the blob; first = 0, non-decreasing, last = s. |
| string blob | s | Family names, UTF-8, no terminators. |

The file ends exactly after the blob. Total size = `96 + 36·n + 4·(f+1) + s`.

### Records

- `family_id`: index into the family names, or `0xFFFF` = unknown family.
- `first_seen_day`: days since 1970-01-01 (UTC), or `0xFFFF` = unknown.
  Works until the year 2149.

### Family names

Name *k* is `blob[offsets[k] .. offsets[k+1])`. Each name:

- is 1–64 bytes long;
- is strict UTF-8 (no overlong forms, no surrogates, nothing above U+10FFFF,
  no truncated sequences);
- contains no control characters (U+0000–U+001F, U+007F, U+0080–U+009F) and
  no invisible or direction-changing characters (U+200B–U+200F,
  U+202A–U+202E, U+2066–U+2069, U+FEFF), which could be used to spoof text in
  the UI.

## Canonical form (what writers must produce)

- Entries sorted by digest.
- Family names deduplicated, sorted byte-wise; `family_id` = position in that
  order. An empty or missing family becomes `0xFFFF`.
- Unused `source` bytes are zero.

The same input therefore always produces the same bytes and the same
`integrity`, so builds are reproducible.

## Loader checks, in order

1. At least 96 bytes, magic, version, flags, source.
2. `entry_count`, `family_count` and `strings_size` within limits.
3. The sizes add up to the exact file size. This happens **before anything is
   allocated**, so a lying header cannot cause a huge allocation.
4. The integrity hash matches.
5. Digests strictly increasing; every `family_id` < f or `0xFFFF`; string
   offsets valid; every name valid.
6. Build the hash table. Entry *i* of the table is row *i* of the file.

Any failure returns an error code (`core/include/xq/signature_db.h`, `DbError`)
and no database. The loader never keeps pointers into the input buffer.

## Size

36 bytes per entry plus the family names. SHA-256 digests look like random
data, so **gzip cannot compress them**: a 1.2-million-entry file is ~43 MB on
the wire, too.

## `manifest.json`

Published next to the `.bin` file. The site reads it first, then downloads
the file it names and checks the file's header against it before loading.
Writer and rules: `tools/db/xqdb/manifest.py`; browser parser:
`web/src/db/manifest.ts`; shared test cases:
`testdata/manifest-v1-cases.json`. Unknown fields are ignored; every listed
field is checked. All numbers are integers ≤ 2^53 − 1 (exact in JavaScript).

| Field | Type | Rule |
|---|---|---|
| `schema` | 1 | Any other value: reject. |
| `format_version` | 1 | The `.bin` format version. |
| `file` | string | `[a-z0-9][a-z0-9._-]{0,59}\.bin`: a name in the same directory, no `/`, no `..`. |
| `bytes` | integer ≥ 96 | Exact size of the file. |
| `sha256` | 64 lowercase hex | SHA-256 of the whole file (for `sha256sum`). |
| `integrity` | 64 lowercase hex | The header's integrity field. |
| `entries`, `families` | integer ≥ 0 | As in the header. |
| `source` | 1–32 printable ASCII | As in the header. |
| `sample` | boolean | The header's `SAMPLE` flag. |
| `generated_at` | `YYYY-MM-DDTHH:MM:SSZ` | Build time, UTC. |
| `first_seen` | `{"from","to"}` dates or `null` | Oldest and newest first-seen day in the file. |
| `window_days` | integer ≥ 1 or `null` | Set when only the newest N days were kept (size budget). |
| `snapshot_until` | date or `null`, optional | Last day of a fixed dataset that is no longer updated (EMBER2024: `2024-12-14`); the site says "static snapshot". `null` or absent: a live feed. |
| `attribution` | `{"text","url"}` or `null` | Text ≤ 200 characters, `https:` URL. Shown as plain text. |

Example (the sample database):

```json
{
  "schema": 1,
  "format_version": 1,
  "file": "signatures.bin",
  "bytes": 720789,
  "sha256": "00b1a7f4ad5a8aa5960bc726bc18ce387d64afa10fdf5cb4c8e2924c1411701d",
  "integrity": "9329765a3167ab69bd2b6c77ea1a82d15c1e68da736f13f758d9d5569b1d4e3d",
  "entries": 20017,
  "families": 3,
  "source": "SAMPLE",
  "sample": true,
  "generated_at": "2026-12-14T00:00:00Z",
  "first_seen": { "from": "2024-01-01", "to": "2026-10-02" },
  "window_days": null,
  "snapshot_until": null,
  "attribution": null
}
```
