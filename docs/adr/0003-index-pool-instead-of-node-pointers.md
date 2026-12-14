# ADR 0003: Index pool instead of one heap node per entry

- Status: accepted (phase 1)

## Context

XeshJadval stored chains as linked lists of `new Tugun` with raw pointers.
SignatureTable holds ~1.2 million entries in WebAssembly memory (32-bit, on
devices that may be phones).

## Options

1. **Node per entry** (XeshJadval style): `struct Node { Digest key; Record rec; Node* next; }`
   allocated with `new`.
2. **Index pool** (chosen): parallel arrays `keys_[i]`, `records_[i]`,
   `next_[i]` plus `heads_[bucket]`; chains link entries by `uint32_t` index,
   `0xFFFFFFFF` means "end of chain".
3. **Open addressing** (linear probing): one flat array, no chains at all.

## Decision

Option 2.

## Why

| | Node per entry (wasm32) | Index pool |
|---|---:|---:|
| Bytes per entry | 32 + 4 + 4 + allocator header/alignment ≈ 48 | 32 + 4 + 4 = 40 |
| Allocations for 1.2 M entries | ≈ 1 200 000 | 4 |
| Memory, 1.2 M entries (measured) | — | 52.8 MB incl. buckets |
| Free/destructor code | hand-written, double-free risk | none (rule of zero) |

- **One allocation per array**: no allocator overhead per entry, no
  fragmentation, entries contiguous in memory.
- **Rehash only rewrites 32-bit links**; keys and records never move.
- **Rule of zero**: all memory is owned by `std::vector`, so the
  compiler-generated destructor, copy and move are correct. XeshJadval had to
  forbid copying because a shallow copy of raw pointers leads to double free;
  here that bug cannot exist.
- **Stays separate chaining**, which keeps the statistics and visualisation
  identical to XeshJadval (buckets, chains, longest chain) — the educational
  point of the project. Open addressing would be similar in speed but has
  no chains to show.
- Entry storage is reserved once (the entry count is in the file header).
  Without that, `std::vector` doubling left up to 2× slack: measured 90.5 MB
  instead of 54.6 MB for the growing-table load.

## Consequences

- At most 2³² − 1 entries (far beyond what fits in wasm32 memory anyway).
- No `erase`: the database is read-only. Deleting from an index pool would
  need a free list or swap-and-relink; not needed, so not written.

## Measured (phase 1, native)

Lookup: 90 ns per hit, 53 ns per miss (target < 1 µs). Binary search over the
same sorted array: ~450 ns. `std::unordered_map` with the same hash:
92 / 112 ns, but one heap node per entry.
