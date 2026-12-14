from __future__ import annotations

import contextlib
import hashlib
import io
import json
import os
import tempfile
import unittest
import urllib.error
import zipfile
from email.message import Message
from pathlib import Path
from unittest import mock

from xqdb import cli, manifest
from xqdb.sources import malwarebazaar as mb

from .support import FAKE_KEY
from .test_sample import SAMPLE_FILE_SHA256


def run(*argv: str, env: dict[str, str] | None = None) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    environ = {k: v for k, v in os.environ.items() if k not in (mb.ENV_VAR, "SOURCE_DATE_EPOCH")}
    environ.update(env or {})
    with mock.patch.dict(os.environ, environ, clear=True), \
            contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = cli.main(list(argv))
    return code, out.getvalue(), err.getvalue()


def csv_rows(count: int, start_day: str = "2024-01-01") -> str:
    lines = ['# "first_seen_utc","sha256_hash","signature"']
    for i in range(count):
        lines.append(f'"{start_day} 00:00:00", "{i:064x}", "Fam{i % 3}"')
    return "\n".join(lines) + "\n"


class CliTest(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_sample_build_is_reproducible_and_verifies(self) -> None:
        out = self.tmp / "db"
        code, stdout, _ = run("sample", "--out", str(out), "--report", str(self.tmp / "r.json"))
        self.assertEqual(code, 0)
        self.assertIn("[SAMPLE]", stdout)
        doc = json.loads((out / "manifest.json").read_text())
        self.assertEqual((doc["sha256"], doc["sample"], doc["attribution"]), (SAMPLE_FILE_SHA256, True, None))
        report = json.loads((self.tmp / "r.json").read_text())
        self.assertEqual(report["bytes"], doc["bytes"])
        code, stdout, _ = run("verify", "--dir", str(out))
        self.assertEqual(code, 0)
        self.assertTrue(json.loads(stdout)["ok"])
        code, stdout, _ = run("verify", "--dir", str(out), "--require-real")
        self.assertEqual(code, 1)
        self.assertIn("sample data", stdout)

    def test_verify_refuses_broken_or_empty(self) -> None:
        out = self.tmp / "db"
        run("sample", "--out", str(out), "--filler", "10")
        data = bytearray((out / "signatures.bin").read_bytes())
        data[-1] ^= 1
        (out / "signatures.bin").write_bytes(bytes(data))
        code, _, stderr = run("verify", "--dir", str(out))
        self.assertEqual(code, 1)
        self.assertIn("SHA-256", stderr)

        empty = self.tmp / "empty"
        cli.build_outputs([], source="Empty", sample_flag=False, generated_at=0, out_dir=empty,
                          budget_bytes=10**6, window_days=None, attribution=None)
        code, stdout, _ = run("verify", "--dir", str(empty))
        self.assertEqual(code, 1)
        self.assertIn("empty", stdout)
        (empty / "manifest.json").unlink()
        code, _, stderr = run("verify", "--dir", str(empty))
        self.assertEqual(code, 1)

    def test_verify_compares_with_previous_real_database(self) -> None:
        with mock.patch.object(mb, "_urllib_opener", lambda *a: csv_rows(100).encode()):
            run("malwarebazaar", "--out", str(self.tmp / "big"), "--cache", str(self.tmp / "c1"),
                env={mb.ENV_VAR: FAKE_KEY})
        with mock.patch.object(mb, "_urllib_opener", lambda *a: csv_rows(40).encode()):
            run("malwarebazaar", "--out", str(self.tmp / "small"), "--cache", str(self.tmp / "c2"),
                env={mb.ENV_VAR: FAKE_KEY})
        previous = str(self.tmp / "big" / "manifest.json")
        code, stdout, _ = run("verify", "--dir", str(self.tmp / "small"), "--previous", previous)
        self.assertEqual(code, 1)
        self.assertIn("fewer than 50%", stdout)
        code, _, _ = run("verify", "--dir", str(self.tmp / "small"), "--previous", previous, "--min-ratio", "0.4")
        self.assertEqual(code, 0)
        code, _, _ = run("verify", "--dir", str(self.tmp / "small"), "--previous", str(self.tmp / "none.json"))
        self.assertEqual(code, 0)  # first publication: nothing to compare with

    def test_malwarebazaar_without_key_builds_nothing(self) -> None:
        code, stdout, stderr = run("malwarebazaar", "--out", str(self.tmp / "db"))
        self.assertEqual(code, cli.EXIT_NO_KEY)
        self.assertIn("not set", stderr)
        self.assertFalse((self.tmp / "db").exists())

    def test_malwarebazaar_build(self) -> None:
        packed = io.BytesIO()
        with zipfile.ZipFile(packed, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("full.csv", csv_rows(500))
        calls = []

        def opener(url: str, headers: dict, timeout: float, max_bytes: int) -> bytes:
            calls.append(url)
            return packed.getvalue()

        with mock.patch.object(mb, "_urllib_opener", opener):
            code, stdout, stderr = run("malwarebazaar", "--out", str(self.tmp / "db"), "--cache",
                                       str(self.tmp / "cache"), env={mb.ENV_VAR: FAKE_KEY})
            self.assertEqual(code, 0, stderr)
            code2, stdout2, _ = run("malwarebazaar", "--out", str(self.tmp / "db"), "--cache",
                                    str(self.tmp / "cache"), env={mb.ENV_VAR: FAKE_KEY})
        self.assertEqual((code2, len(calls)), (0, 1))  # second run used the cache
        self.assertIn("using cached", stdout2)
        doc, data = manifest.read_outputs(self.tmp / "db")
        manifest.check_pair(doc, data)
        self.assertEqual((doc["source"], doc["sample"], doc["entries"], doc["families"]),
                         ("MalwareBazaar", False, 500, 3))
        self.assertEqual(doc["attribution"]["url"], "https://bazaar.abuse.ch/")
        for text in (stdout, stderr, stdout2, *(p.read_text(errors="replace") for p in self.tmp.rglob("*")
                                                 if p.is_file())):
            self.assertNotIn(FAKE_KEY, text)

    def test_malwarebazaar_budget_window(self) -> None:
        lines = ['# "first_seen_utc","sha256_hash","signature"']
        for i in range(3000):
            lines.append(f'"2024-{1 + i // 300:02d}-01", "{i:064x}", "F"')
        with mock.patch.object(mb, "_urllib_opener", lambda *a: ("\n".join(lines) + "\n").encode()):
            code, stdout, stderr = run("malwarebazaar", "--out", str(self.tmp / "db"), "--cache",
                                       str(self.tmp / "c"), "--budget-mb", "0.05", env={mb.ENV_VAR: FAKE_KEY})
        self.assertEqual(code, 0, stderr)
        doc = json.loads((self.tmp / "db" / "manifest.json").read_text())
        self.assertLessEqual(doc["bytes"], 50_000)
        self.assertIsNotNone(doc["window_days"])
        self.assertIn("size options", stdout)
        self.assertIn("time window: last", stdout)

    def test_errors_never_show_the_key(self) -> None:
        url = f"{mb.EXPORT_BASE}{FAKE_KEY}/full.csv.zip"

        def failing(*_args: object) -> bytes:
            raise urllib.error.HTTPError(url, 403, url, Message(), None)

        with mock.patch.object(mb, "_urllib_opener", failing):
            code, stdout, stderr = run("malwarebazaar", "--out", str(self.tmp / "db"), "--cache",
                                       str(self.tmp / "c"), env={mb.ENV_VAR: FAKE_KEY})
        self.assertEqual(code, 1)
        self.assertIn("HTTP 403", stderr)
        self.assertNotIn(FAKE_KEY, stdout + stderr)
        self.assertFalse((self.tmp / "db").exists())

        def buggy(*_args: object) -> bytes:  # an unexpected exception type
            raise KeyError(url)

        with mock.patch.object(mb, "_urllib_opener", buggy):
            code, stdout, stderr = run("malwarebazaar", "--out", str(self.tmp / "db"), "--cache",
                                       str(self.tmp / "c"), env={mb.ENV_VAR: FAKE_KEY})
        self.assertEqual(code, 1)
        self.assertNotIn(FAKE_KEY, stdout + stderr)

    def test_bad_key_shape(self) -> None:
        code, stdout, stderr = run("malwarebazaar", "--out", str(self.tmp / "db"), env={mb.ENV_VAR: "has/slash/" + FAKE_KEY})
        self.assertEqual(code, 1)
        self.assertNotIn(FAKE_KEY, stdout + stderr)

    def test_ember_build(self) -> None:
        path = self.tmp / "w.jsonl"
        path.write_text("".join(json.dumps({"sha256": f"{i:064x}", "label": i % 2, "family": "fam",
                                            "first_submission_date": 1700000000 + i}) + "\n" for i in range(100)))
        code, stdout, stderr = run("ember", "--input", str(path), "--out", str(self.tmp / "db"),
                                   "--generated-at", "1797206400")
        self.assertEqual(code, 0, stderr)
        doc = json.loads((self.tmp / "db" / "manifest.json").read_text())
        self.assertEqual((doc["source"], doc["entries"], doc["generated_at"]), ("EMBER2024", 50, "2026-12-14T00:00:00Z"))
        self.assertIn("Apache", doc["attribution"]["text"])

    def test_ember_public_build_has_licence_notice_and_snapshot(self) -> None:
        from xqdb.sources import ember, sample
        path = self.tmp / "week_test.jsonl"
        path.write_text("".join(json.dumps({"sha256": f"{i:064x}", "label": 1, "family": "fam",
                                            "first_submission_date": 1730000000 + i}) + "\n" for i in range(20)))
        out = self.tmp / "db"
        code, stdout, stderr = run("ember", "--input", str(path), "--out", str(out), "--with-eicar")
        self.assertEqual(code, 0, stderr)
        self.assertIn("static snapshot: data up to 2024-12-14", stdout)
        doc, data = manifest.read_outputs(out)
        self.assertEqual((doc["entries"], doc["snapshot_until"], doc["sample"]), (21, "2024-12-14", False))
        _, entries = manifest.check_pair(doc, data)
        self.assertIn(bytes.fromhex(sample.EICAR_SHA256), {e.digest for e in entries})
        self.assertEqual((out / "LICENSE-EMBER2024.txt").read_bytes(), ember.LICENSE_FILE.read_bytes())
        notice = (out / "NOTICE.txt").read_text()
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        self.assertIn(f"week_test.jsonl  {path.stat().st_size} bytes  sha256 {digest}", notice)
        self.assertIn("Apache License, Version 2.0", notice)
        self.assertIn("EICAR", notice)
        self.assertIn("up to 2024-12-14", notice)

        code, _, _ = run("ember", "--input", str(path), "--out", str(self.tmp / "db2"))
        self.assertEqual(code, 0)
        self.assertNotIn("EICAR", (self.tmp / "db2" / "NOTICE.txt").read_text())
        self.assertEqual(json.loads((self.tmp / "db2" / "manifest.json").read_text())["entries"], 20)

    def test_ember_refuses_incomplete_or_changed_dataset_files(self) -> None:
        from xqdb.sources import ember
        size, _ = ember.PUBLISHED_FILES["ELF_test.zip"]
        truncated = self.tmp / "ELF_test.zip"
        truncated.write_bytes(b"\0" * 1000)
        code, _, stderr = run("ember", "--input", str(truncated), "--out", str(self.tmp / "db"))
        self.assertEqual(code, 1)
        self.assertIn(f"1000 bytes, the published file has {size}", stderr)
        self.assertIn("incomplete download", stderr)
        self.assertFalse((self.tmp / "db").exists())

        with mock.patch.dict(ember.PUBLISHED_FILES, {"ELF_test.zip": (1000, "0" * 64)}):
            code, _, stderr = run("ember", "--input", str(truncated), "--out", str(self.tmp / "db"))
        self.assertEqual(code, 1)
        self.assertIn("SHA-256 differs", stderr)

    def test_published_file_list(self) -> None:
        from xqdb.sources import ember
        names = set(ember.PUBLISHED_FILES)
        for kind in ("Win32", "Win64", "Dot_Net", "APK", "ELF", "PDF"):
            self.assertTrue({f"{kind}_test.zip", f"{kind}_train.zip"} <= names, kind)
        self.assertIn("challenge.zip", names)
        self.assertEqual(ember.PUBLISHED_FILES["challenge.zip"],
                         (32144161, "dd215997b10596e4397d2b305d54afe9678e91e3051918262f0172b36e40baf1"))

    def test_licence_file_is_the_apache_text(self) -> None:
        from xqdb.sources import ember
        text = ember.LICENSE_FILE.read_text(encoding="utf-8")
        self.assertIn("Apache License", text)
        self.assertIn("Version 2.0, January 2004", text)
        self.assertEqual(hashlib.sha256(text.encode()).hexdigest(),
                         "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30")

    def test_source_date_epoch(self) -> None:
        path = self.tmp / "w.jsonl"
        path.write_text(json.dumps({"sha256": "1" * 64, "label": 1}) + "\n")
        code, _, _ = run("ember", "--input", str(path), "--out", str(self.tmp / "db"),
                         env={"SOURCE_DATE_EPOCH": "86400"})
        self.assertEqual(code, 0)
        doc = json.loads((self.tmp / "db" / "manifest.json").read_text())
        self.assertEqual(doc["generated_at"], "1970-01-02T00:00:00Z")


if __name__ == "__main__":
    unittest.main()
