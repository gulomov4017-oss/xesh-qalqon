# ADR 0001: Custom binary format for the signature database

- Status: accepted (phase 1)
- Specification: [docs/db-format.md](../db-format.md)

## Context

The browser downloads the signature database once and loads it into the
WebAssembly engine. Up to ~1.2 million entries (MalwareBazaar's size). The
file comes over the network, so it is untrusted input.

## Options

1. **JSON / CSV of hex strings.** Easy to read. But 64 hex characters per
   digest instead of 32 bytes, plus quotes and separators: about 2.3× larger
   before compression, and it must be parsed character by character.
2. **SQLite.** Powerful, but a large WebAssembly dependency we do not need:
   the only query is "is this exact key present?".
3. **Our own binary layout** (chosen): fixed header, raw 32-byte digests,
   fixed 4-byte records, deduplicated family names.

## Decision

Option 3: magic + version + counts + an integrity SHA-256 seal; sorted
digests; records aligned by index; string table for family names.

## Why

- **Size:** 36 bytes per entry. SHA-256 output is incompressible, so raw
  bytes are the smallest honest representation.
- **Validation is simple and complete:** every size can be checked against
  the file length before allocating anything; the integrity seal detects
  truncated downloads and tampering.
- **Sorted digests** make output deterministic (reproducible builds), make
  duplicates trivial to detect, and give tests an independent oracle (binary
  search) to check the hash table against.
- **Versioned:** a future format change bumps `format_version`; old loaders
  reject new files cleanly instead of misreading them.

## Consequences

- Needs its own writer (Python) and reader (C++), kept in sync by this
  specification and by cross-tests.
- Family names are limited to 65 535 distinct values and 64 bytes each;
  `first_seen_day` works until 2149.

## Measured (phase 1, native, 1.2 M synthetic entries)

43.2 MB file; full load (validate + integrity + build table) 216 ms, of which
the integrity SHA-256 is 142 ms.
