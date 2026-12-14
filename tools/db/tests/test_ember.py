from __future__ import annotations

import json
import tempfile
import unittest
import zipfile
from pathlib import Path

from xqdb.sources import ember

H1, H2, H3 = "1" * 64, "2" * 64, "3" * 64
DAY_2023_10_01 = 19631


def line(**fields: object) -> str:
    record = {"sha256": H1, "label": 1, "family": "snackarcin", "first_submission_date": 1696118400,
              "histogram": [0] * 8} | fields
    return json.dumps(record) + "\n"


class EmberTest(unittest.TestCase):
    def test_keeps_only_malicious(self) -> None:
        stats = ember.EmberStats()
        text = (line() + line(sha256=H2, label=0) + line(sha256=H3, label=-1) + "\n").encode()
        merged = ember.parse_lines(text.splitlines(keepends=True), stats)
        self.assertEqual(list(merged), [bytes.fromhex(H1)])
        entry = merged[bytes.fromhex(H1)]
        self.assertEqual((entry.family, entry.first_seen_day), ("snackarcin", DAY_2023_10_01))
        self.assertEqual((stats.lines, stats.malicious, stats.skipped_benign), (3, 1, 2))

    def test_unknown_values(self) -> None:
        text = (line(family=None, first_submission_date=None) + line(sha256=H2, family="n/a",
                first_submission_date="2023-10-01") + line(sha256=H3, family=7, first_submission_date=True)).encode()
        merged = ember.parse_lines(text.splitlines())
        for entry in merged.values():
            self.assertEqual((entry.family, entry.first_seen_day), (None, None))

    def test_duplicates_keep_earliest_and_known_family(self) -> None:
        stats = ember.EmberStats()
        text = (line(family=None, first_submission_date=1700000000) + line(first_submission_date=1696118400)).encode()
        merged = ember.parse_lines(text.splitlines(), stats)
        entry = merged[bytes.fromhex(H1)]
        self.assertEqual((entry.family, entry.first_seen_day, stats.duplicates), ("snackarcin", DAY_2023_10_01, 1))

    def test_zip_and_jsonl_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            plain = Path(tmp, "week.jsonl")
            plain.write_text(line() + line(sha256=H2, family="malicord"), encoding="utf-8")
            packed = Path(tmp, "challenge.zip")
            with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as archive:
                archive.writestr("2024-01-01_malicious.jsonl", line(sha256=H3))
                archive.writestr("readme.txt", "not data")
            stats = ember.EmberStats()
            entries = ember.read_paths([plain, packed], stats)
            self.assertEqual(sorted(e.digest.hex() for e in entries), [H1, H2, H3])
            self.assertEqual((stats.entries, len(stats.families)), (3, 2))

    def test_garbage_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, "x.jsonl")
            path.write_text(line() + "{not json\n" * 3 + "[1]\n", encoding="utf-8")
            with self.assertRaises(ember.EmberError):
                ember.read_paths([path])

    def test_bad_hash_counted(self) -> None:
        stats = ember.EmberStats()
        ember.parse_lines([line(sha256="xyz").encode(), line(sha256=H1.upper()).encode()], stats)
        self.assertEqual(stats.invalid, 1)


if __name__ == "__main__":
    unittest.main()
