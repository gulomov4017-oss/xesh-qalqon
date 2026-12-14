# XeshQalqon

**Privacy-first malware hash scanner for the browser.** Drop files or folders;
the site computes each file's SHA-256 locally and looks it up in a database of
known-malicious hashes. Files never leave your computer: hashing and lookup run
entirely in your browser, in our own C++ engine compiled to WebAssembly.

> Status: **work in progress — phase 1 of 7 (C++ core)**. There is no website
> yet. Full documentation, screenshots and an Uzbek README arrive in phase 7.

## What exists now

`core/` — the C++17 engine, no dependencies:

- `Sha256` — streaming SHA-256 written from FIPS 180-4.
- `SignatureTable` — separate-chaining hash table keyed by 32-byte digests,
  index-pool storage, automatic rehash at load factor > 1.0, statistics.
- `SignatureDb` — validating loader for the binary database format
  ([docs/db-format.md](docs/db-format.md)).

Design decisions: [docs/adr/](docs/adr/).

## Build and test

Requirements: `g++` (C++17), `make`, `python3`, coreutils.

```bash
make check    # secret scan + scanner tests + C++ tests (ASan/UBSan)
              # + SHA-256 cross-check vs. sha256sum + mutation check
make bench    # -O3 benchmark: hashing MB/s, DB load time, lookup ns
```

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
