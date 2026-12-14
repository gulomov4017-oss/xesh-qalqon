from __future__ import annotations

import hashlib
import re
import unittest

from xqdb.dbformat import Entry, read_db, write_db
from xqdb.sources import sample

from .support import REPO

# SHA-256 of the default sample signatures.bin. Changing the sample data
# changes this value: update it on purpose, never to make a test pass.
SAMPLE_FILE_SHA256 = "00b1a7f4ad5a8aa5960bc726bc18ce387d64afa10fdf5cb4c8e2924c1411701d"

# Synthetic test file #1, hashed with coreutils:
#   printf 'XeshQalqon synthetic test file #1\n' | sha256sum
TEST_FILE_1_SHA256 = "4331d41467ff176a30dc5426c5fdc1ba4763ae552d2ca1b47551375fcffc634c"


def build() -> bytes:
    return write_db(sample.sample_entries(), source=sample.SOURCE, generated_at=sample.GENERATED_AT, sample=True)


class SampleTest(unittest.TestCase):
    def test_reproducible(self) -> None:
        first, second = build(), build()
        self.assertEqual(first, second)
        self.assertEqual(hashlib.sha256(first).hexdigest(), SAMPLE_FILE_SHA256)

    def test_header_marks_sample(self) -> None:
        info, entries = read_db(build())
        self.assertTrue(info.sample)
        self.assertEqual(info.source, "SAMPLE")
        self.assertEqual(info.entry_count, 1 + sample.TEST_FILE_COUNT + sample.DEFAULT_FILLER_COUNT)
        families = {e.family for e in entries}
        self.assertEqual(families, {sample.EICAR_FAMILY, sample.TEST_FAMILY, sample.FILLER_FAMILY, None})

    def test_eicar_entry(self) -> None:
        _, entries = read_db(build())
        found = [e for e in entries if e.digest.hex() == sample.EICAR_SHA256]
        self.assertEqual(len(found), 1)
        self.assertEqual((found[0].family, found[0].first_seen_day), ("EICAR-Test-File", 19723))

    def test_eicar_hash_is_the_same_everywhere(self) -> None:
        """One verified value, copied: every copy in the repository must agree."""
        ts = (REPO / "web/test/unit/database.test.ts").read_text(encoding="utf-8")
        match = re.search(r"EICAR_SHA256 = '([0-9a-f]{64})'", ts)
        assert match is not None
        self.assertEqual(match.group(1), sample.EICAR_SHA256)

    def test_synthetic_test_files_match(self) -> None:
        self.assertEqual(hashlib.sha256(sample.synthetic_test_file(1)).hexdigest(), TEST_FILE_1_SHA256)
        _, entries = read_db(build())
        digests = {e.digest for e in entries}
        for k in range(1, sample.TEST_FILE_COUNT + 1):
            self.assertIn(hashlib.sha256(sample.synthetic_test_file(k)).digest(), digests, k)
        self.assertNotIn(hashlib.sha256(sample.synthetic_test_file(sample.TEST_FILE_COUNT + 1)).digest(), digests)

    def test_unknown_values_present(self) -> None:
        _, entries = read_db(build())
        self.assertGreater(sum(e.family is None for e in entries), 0)
        self.assertGreater(sum(e.first_seen_day is None for e in entries), 0)

    def test_with_eicar_adds_the_test_entry_once(self) -> None:
        other = Entry(b"\x01" * 32, "X", 1)
        entries, added = sample.with_eicar([other])
        self.assertTrue(added)
        self.assertEqual(entries, [other, sample.eicar_entry()])
        again, added_again = sample.with_eicar(entries)
        self.assertFalse(added_again)
        self.assertEqual(again, entries)

    def test_filler_count(self) -> None:
        self.assertEqual(len(sample.sample_entries(0)), 1 + sample.TEST_FILE_COUNT)
        with self.assertRaises(ValueError):
            sample.sample_entries(-1)


if __name__ == "__main__":
    unittest.main()
