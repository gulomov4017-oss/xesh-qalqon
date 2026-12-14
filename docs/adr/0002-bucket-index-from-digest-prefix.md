# ADR 0002: Bucket index = first 8 bytes of the digest, modulo a prime

- Status: accepted (phase 1)

## Context

XeshJadval hashed names with the polynomial `h = h*31 + c` before taking
`h % m`. Names are not random ("Ali", "Aziz", "Anvar"…), so the hash function
had to mix the letters. The keys of SignatureTable are SHA-256 digests.

## Decision

`bucket = (first 8 bytes of the digest, read big-endian as uint64) % m`, with
`m` prime. No extra hash function.

## Why

- **SHA-256 output is already uniformly distributed.** Every bit is a fair
  coin flip; any 64 of the 256 bits are as good a hash as any other function
  could produce. Hashing a hash again adds cost and no quality.
- **Measured:** 1.2 M random digests, α = 1.0 → 36.8 % empty buckets
  (theory for ideal random hashing: e⁻¹ = 36.8 %), average 1.50 probes per
  successful lookup (theory: 1 + α/2 = 1.5), longest chain 9.
- **Big-endian** so a person can verify it: the number is exactly what the
  first 16 hex characters spell. Used by the "How it works" page.
- **uint64_t**, not std::size_t, because size_t is 32 bits on wasm32 (the
  XeshJadval lesson).
- **Prime m** is not needed for uniform keys — the experiment in
  `make bench` shows 992, 997, 1000 and 1024 buckets behave the same for
  digests. It is kept because it costs nothing and protects against
  non-uniform keys should the table ever be reused for something else.

## HashDoS: why the polynomial would be dangerous, and why this is not

The polynomial is **predictable**: anyone can compute collisions offline.
`"Aa"` and `"BB"` collide: 65·31 + 97 = 2112 = 66·31 + 66, and concatenations
of such pairs give 2ⁿ colliding strings. An attacker who can choose keys can
put them all into one bucket and turn O(1) lookups into O(n) — a
denial-of-service attack (HashDoS, 2011, hit PHP, Java, Python, Ruby…).

For SignatureTable:

- The attacker would have to choose **SHA-256 digests**. To get a file whose
  digest lands in a chosen bucket they must try about m files (~1.2 million)
  per colliding entry — feasible, but…
- …the table only contains digests from the curated database. A user's
  scanned files are only **looked up, never inserted**, so nothing a visitor
  drops on the page can grow a chain.
- An attacker would have to get thousands of crafted samples accepted into
  MalwareBazaar. The damage would be longer chains (microseconds), and the
  longest chain is visible in the published statistics.
- Residual risk accepted; recorded in the threat model. If it ever matters,
  a per-load random seed mixed into the bucket key removes precomputed
  collisions.

## Consequences

Keys whose first 8 bytes are identical always share a bucket, and no rehash
can separate them (test `table_worst_case_identical_bucket_keys`). Lookups stay
correct because the full 32 bytes are compared.
