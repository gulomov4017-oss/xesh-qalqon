"""Differential test: the Python reader and the C++ loader must give the same
verdict on the same bytes.

Needs the xqdbcheck tool (`make -C core xqdbcheck`); its path comes from
the XQDBCHECK environment variable (`make db-test` sets it). Skipped when
it is not set, so the Python tests also run without a C++ compiler.
"""

from __future__ import annotations

import json
import os
import random
import struct
import subprocess
import tempfile
import unittest
from pathlib import Path

from xqdb.dbformat import DbFormatError, Entry, _seal, read_db, write_db
from xqdb.sources import sample

from .support import load_golden
from .test_dbformat import entries_from_golden

XQDBCHECK = os.environ.get("XQDBCHECK", "")


def python_verdict(data: bytes) -> str:
    try:
        read_db(data)
    except DbFormatError as error:
        return error.code
    return "ok"


def resealed(data: bytearray) -> bytes:
    if len(data) >= 96:
        data[64:96] = _seal(data)
    return bytes(data)


def corpus() -> list[tuple[str, bytes]]:
    doc = load_golden()
    golden = write_db(entries_from_golden(doc), source=doc["source"], generated_at=doc["generated_at"],
                      sample=doc["sample"])
    small = write_db(sample.sample_entries(50), source="SAMPLE", generated_at=1, sample=True)
    cases = [("golden", golden), ("sample-50", small),
             ("empty", write_db([], source="E", generated_at=0, sample=False)),
             ("one-unknown", write_db([Entry(b"\x01" * 32)], source="U", generated_at=0, sample=False))]
    rng = random.Random(20261214)
    for i in range(40):  # flipped bytes, not resealed: mostly integrity or header errors
        data = bytearray(golden)
        data[rng.randrange(len(data))] ^= 1 << rng.randrange(8)
        cases.append((f"flip-{i}", bytes(data)))
    for i in range(80):  # flipped bytes in the body or counts, resealed: the deeper checks
        data = bytearray(golden)
        for _ in range(rng.randint(1, 3)):
            pos = rng.choice([rng.randrange(8, 32), rng.randrange(96, len(data))])
            data[pos] = rng.randrange(256)
        cases.append((f"reseal-{i}", resealed(data)))
    for i in range(20):  # lying counts
        data = bytearray(golden)
        field = rng.choice([12, 16, 20])
        struct.pack_into("<I", data, field, rng.choice([0, 1, 9, 12, 13, 576, 577, 0xFFFF, 0x10000, 0xFFFFFFFF]))
        cases.append((f"count-{i}", resealed(data)))
    for i in range(15):  # truncated or extended
        cut = rng.randrange(len(golden) + 40)
        data = bytearray(golden[:cut] + bytes(max(0, cut - len(golden))))
        cases.append((f"length-{i}", resealed(data)))
    return cases


@unittest.skipUnless(XQDBCHECK, "set XQDBCHECK to the xqdbcheck binary (make db-test does)")
class CrossImplementationTest(unittest.TestCase):
    def test_same_verdicts(self) -> None:
        verdicts: dict[str, int] = {}
        with tempfile.TemporaryDirectory() as tmp:
            for name, data in corpus():
                path = Path(tmp, name + ".bin")
                path.write_bytes(data)
                result = subprocess.run([XQDBCHECK, str(path)], capture_output=True, text=True, timeout=60,
                                        check=False)
                self.assertIn(result.returncode, (0, 1), f"{name}: {result.stderr}")
                cpp = json.loads(result.stdout)
                py = python_verdict(data)
                self.assertEqual(cpp["error"], py, name)
                verdicts[py] = verdicts.get(py, 0) + 1
                if py == "ok":
                    info, entries = read_db(data)
                    self.assertEqual((cpp["entries"], cpp["families"], cpp["source"], cpp["integrity"],
                                      cpp["generated_at"], cpp["sample"]),
                                     (info.entry_count, info.family_count, info.source, info.integrity.hex(),
                                      info.generated_at, info.sample), name)
        # The corpus must reach the deep checks, not only the seal.
        for code in ("ok", "integrity_mismatch", "size_mismatch", "not_sorted", "bad_record"):
            self.assertIn(code, verdicts)
        self.assertGreaterEqual(len(verdicts), 8, verdicts)

    def test_lookups_agree(self) -> None:
        doc = load_golden()
        golden = write_db(entries_from_golden(doc), source=doc["source"], generated_at=doc["generated_at"],
                          sample=doc["sample"])
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp, "golden.bin")
            path.write_bytes(golden)
            args = [XQDBCHECK, str(path)]
            for entry in doc["entries"]:
                args += ["--expect-found", entry["digest"]]
            args += ["--expect-missing", "ab" * 32]
            result = subprocess.run(args, capture_output=True, text=True, timeout=60, check=False)
            self.assertEqual(result.returncode, 0, result.stdout)
            self.assertTrue(all(e["ok"] for e in json.loads(result.stdout)["expectations"]))
            self.assertEqual(json.loads(result.stdout)["sha256"], doc["expected"]["sha256"])


    def test_verify_gate_uses_the_cpp_loader(self) -> None:
        from xqdb import cli
        from .test_cli import run
        with tempfile.TemporaryDirectory() as tmp:
            out = str(Path(tmp, "db"))
            self.assertEqual(run("sample", "--out", out, "--filler", "100")[0], 0)
            code, stdout, _ = run("verify", "--dir", out, "--xqdbcheck", XQDBCHECK,
                                  "--expect-found", sample.EICAR_SHA256)
            self.assertEqual(code, cli.EXIT_OK, stdout)
            code, stdout, _ = run("verify", "--dir", out, "--xqdbcheck", XQDBCHECK, "--expect-found", "cd" * 32)
            self.assertEqual(code, cli.EXIT_FAIL)
            self.assertIn("expected digest not found", stdout)
            code, stdout, _ = run("verify", "--dir", out, "--xqdbcheck", "/bin/false")
            self.assertEqual(code, cli.EXIT_FAIL)
            self.assertIn("xqdbcheck failed", stdout)


if __name__ == "__main__":
    unittest.main()
