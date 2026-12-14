from __future__ import annotations

import copy
import json
import tempfile
import unittest
from pathlib import Path

from xqdb import manifest
from xqdb.dbformat import Entry, read_db, write_db

from .support import REPO, digest, load_golden
from .test_dbformat import entries_from_golden


def make(**kw: object) -> tuple[bytes, dict]:
    entries = [Entry(digest("a"), "Alpha", 19723), Entry(digest("b"), None, 19730), Entry(digest("c"))]
    data = write_db(entries, source="Test", generated_at=1_797_206_400, sample=bool(kw.get("sample", True)))
    info, back = read_db(data)
    doc = manifest.build_manifest(data, info, back, window_days=kw.get("window_days"),  # type: ignore[arg-type]
                                  attribution=kw.get("attribution"))  # type: ignore[arg-type]
    return data, doc


class BuildTest(unittest.TestCase):
    def test_fields(self) -> None:
        data, doc = make(attribution=("Data: X", "https://example.org/"), window_days=30)
        self.assertEqual(doc["schema"], 1)
        self.assertEqual(doc["file"], "signatures.bin")
        self.assertEqual(doc["bytes"], len(data))
        self.assertEqual(doc["entries"], 3)
        self.assertEqual(doc["families"], 1)
        self.assertEqual(doc["generated_at"], "2026-12-14T00:00:00Z")
        self.assertEqual(doc["first_seen"], {"from": "2024-01-01", "to": "2024-01-08"})
        self.assertEqual(doc["window_days"], 30)
        self.assertEqual(doc["attribution"], {"text": "Data: X", "url": "https://example.org/"})
        self.assertEqual(doc["integrity"], data[64:96].hex())

    def test_snapshot_until(self) -> None:
        data, doc = make()
        self.assertIsNone(doc["snapshot_until"])
        info, back = read_db(data)
        doc = manifest.build_manifest(data, info, back, snapshot_until=20071)
        self.assertEqual(doc["snapshot_until"], "2024-12-14")
        manifest.check_pair(doc, data)

    def test_extra_file_names(self) -> None:
        data, doc = make()
        with tempfile.TemporaryDirectory() as tmp:
            manifest.write_outputs(Path(tmp), data, doc, {"NOTICE.txt": b"n", "LICENSE-X.txt": b"l"})
            self.assertEqual((Path(tmp) / "NOTICE.txt").read_bytes(), b"n")
            for bad in ("../NOTICE.txt", "a/b.txt", "manifest.json", "signatures.bin", ".hidden", ""):
                with self.assertRaises(manifest.ManifestError, msg=bad):
                    manifest.write_outputs(Path(tmp), data, doc, {bad: b"x"})

    def test_no_dates(self) -> None:
        data = write_db([Entry(digest("a"))], source="T", generated_at=0, sample=False)
        info, back = read_db(data)
        doc = manifest.build_manifest(data, info, back)
        self.assertIsNone(doc["first_seen"])
        self.assertEqual(doc["generated_at"], "1970-01-01T00:00:00Z")

    def test_check_pair(self) -> None:
        data, doc = make()
        info, _ = manifest.check_pair(doc, data)
        self.assertEqual(info.entry_count, 3)
        with self.assertRaisesRegex(manifest.ManifestError, "size"):
            manifest.check_pair(doc, data + b"\x00")
        tampered = bytearray(data)
        tampered[200] ^= 1
        with self.assertRaisesRegex(manifest.ManifestError, "SHA-256"):
            manifest.check_pair(doc, bytes(tampered))
        _, other_doc = make(sample=False)
        with self.assertRaises(manifest.ManifestError):
            manifest.check_pair(other_doc, data)  # describes a different file
        lying = dict(doc, entries=4)
        with self.assertRaisesRegex(manifest.ManifestError, "entries"):
            manifest.check_pair(lying, data)

    def test_write_and_read(self) -> None:
        data, doc = make()
        with tempfile.TemporaryDirectory() as tmp:
            manifest.write_outputs(Path(tmp), data, doc)
            self.assertEqual(sorted(p.name for p in Path(tmp).iterdir()), ["manifest.json", "signatures.bin"])
            read_doc, read_data = manifest.read_outputs(Path(tmp))
            self.assertEqual((read_doc, read_data), (doc, data))
            text = (Path(tmp) / "manifest.json").read_text(encoding="ascii")
            self.assertTrue(text.isascii())


class ValidateTest(unittest.TestCase):
    """testdata/manifest-v1-cases.json: the web worker's parser
    (web/src/db/manifest.ts) runs the same cases."""

    def setUp(self) -> None:
        self.cases = json.loads((REPO / "testdata" / "manifest-v1-cases.json").read_text(encoding="utf-8"))

    def test_shared_valid_case_describes_the_golden_file(self) -> None:
        valid = manifest.validate_manifest(copy.deepcopy(self.cases["valid"]))
        golden = load_golden()
        data = write_db(entries_from_golden(golden), source=golden["source"],
                        generated_at=golden["generated_at"], sample=golden["sample"])
        manifest.check_pair(valid, data)

    def test_shared_invalid_cases(self) -> None:
        self.assertGreater(len(self.cases["invalid"]), 30)
        for case in self.cases["invalid"]:
            bad = copy.deepcopy(self.cases["valid"])
            bad.update(case["change"])
            with self.assertRaises(manifest.ManifestError, msg=case["why"]):
                manifest.validate_manifest(bad)

    def test_rejects_non_object(self) -> None:
        for value in (None, [], "manifest", 1):
            with self.assertRaises(manifest.ManifestError):
                manifest.validate_manifest(value)


if __name__ == "__main__":
    unittest.main()
