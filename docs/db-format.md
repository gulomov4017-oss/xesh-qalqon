# signatures.bin — format version 1

The signature database is one binary file. The C++ loader
(`core/src/signature_db.cpp`) reads it; the Python builder (`tools/db`, phase 3)
writes it. The C++ test writer (`core/tests/support/db_writer.cpp`) follows the
same rules. Two independent implementations agreeing on the bytes is the test
of this document.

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

## `manifest.json` (phase 3)

Published next to the `.bin` file: format version, database version/date,
entry count, size in bytes, SHA-256 of the whole `.bin` file, file name, and
whether it is sample data.
