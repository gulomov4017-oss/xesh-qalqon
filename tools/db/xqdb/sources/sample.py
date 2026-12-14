"""The sample database: what the public site ships until real data may be
published (docs/db-pipeline.md).

It contains no real malware hashes. The one real file it lists is the EICAR
test file, which is harmless by design and exists so that scanners can be
tested. The EICAR string itself is never stored in this repository: only
its SHA-256 is.

Everything else is synthetic:

* "test files": the SHA-256 of short, harmless text lines that anyone can
  recreate (`synthetic_test_file(k)`), so the scanner can be demonstrated
  with a file that really matches;
* "filler": pseudo-random digests that no real file is expected to have.
  They give the table a realistic size (bucket statistics, load time).

The output is fully deterministic: same code, same bytes.
"""

from __future__ import annotations

import hashlib

from ..dbformat import Entry

SOURCE = "SAMPLE"

# SHA-256 of the 68-byte EICAR test file (https://www.eicar.org). Computed and
# checked in phase 1 with coreutils sha256sum, Python hashlib and our C++
# Sha256. Tests do not rebuild the file; tests/test_sample.py only checks that
# every copy of this constant in the repository is the same.
EICAR_SHA256 = "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f"
EICAR_FAMILY = "EICAR-Test-File"
EICAR_FIRST_SEEN_DAY = 19723  # 2024-01-01, a fixed demo value

TEST_FAMILY = "XeshQalqon.SyntheticTest"
FILLER_FAMILY = "XeshQalqon.SyntheticFiller"
TEST_FILE_COUNT = 16
DEFAULT_FILLER_COUNT = 20_000

# 2026-12-14 00:00:00 UTC. Fixed, so the sample file is reproducible.
GENERATED_AT = 1_797_206_400
_DAY0 = 20_000  # 2024-10-04; synthetic first-seen days count up from here


def synthetic_test_file(k: int) -> bytes:
    """Content of synthetic test file number k (1-based): one harmless line
    of text. Save it to a file and the scanner reports "Known malicious"
    when the sample database is loaded."""
    return f"XeshQalqon synthetic test file #{k}\n".encode("ascii")


def _filler_digest(i: int) -> bytes:
    # Counter mode over SHA-256 with a fixed label: deterministic, uniformly
    # distributed and practically impossible to collide with a real file.
    return hashlib.sha256(b"XeshQalqon sample filler\x00" + i.to_bytes(8, "little")).digest()


def eicar_entry() -> Entry:
    return Entry(bytes.fromhex(EICAR_SHA256), EICAR_FAMILY, EICAR_FIRST_SEEN_DAY)


def with_eicar(entries: list[Entry]) -> tuple[list[Entry], bool]:
    """`entries` plus the EICAR test entry, so the site's self-test works
    with a real database too. Returns (entries, added); nothing is added if
    the source already lists the EICAR hash."""
    digest = bytes.fromhex(EICAR_SHA256)
    if any(e.digest == digest for e in entries):
        return entries, False
    return [*entries, eicar_entry()], True


def sample_entries(filler_count: int = DEFAULT_FILLER_COUNT) -> list[Entry]:
    if filler_count < 0:
        raise ValueError("filler_count must be >= 0")
    entries = [eicar_entry()]
    for k in range(1, TEST_FILE_COUNT + 1):
        digest = hashlib.sha256(synthetic_test_file(k)).digest()
        entries.append(Entry(digest, TEST_FAMILY, _DAY0 + k))
    for i in range(filler_count):
        # Every 7th filler entry has an unknown family and every 5th an
        # unknown date, so the UI's "unknown" paths are exercised too.
        family = None if i % 7 == 6 else FILLER_FAMILY
        day = None if i % 5 == 4 else _DAY0 + (i % 730)
        entries.append(Entry(_filler_digest(i), family, day))
    return entries
