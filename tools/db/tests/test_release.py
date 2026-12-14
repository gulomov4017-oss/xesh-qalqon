from __future__ import annotations

import contextlib
import copy
import hashlib
import io
import json
import tempfile
import unittest
import urllib.error
import urllib.request
from email.message import Message
from pathlib import Path
from unittest import mock

from xqdb import cli, manifest, release
from xqdb.dbformat import Entry
from xqdb.sources import ember, sample

from .support import REPO, digest

BASE = "https://github.com/owner/repo/releases/download/db-test/"
REPO_PIN = REPO / "deploy" / "db-release.json"
EXPECTED_BASE = "https://github.com/gulomov4017-oss/xesh-qalqon/releases/download/db-ember2024/"


def build_db(out: Path, *, with_eicar: bool = True, sample_flag: bool = False,
             extra: dict[str, bytes] | None = None) -> None:
    entries = [Entry(digest(f"file {i}"), f"Fam{i % 3}", 19_900 + i) for i in range(50)]
    if with_eicar:
        entries, _ = sample.with_eicar(entries)
    cli.build_outputs(entries, source=ember.SOURCE, sample_flag=sample_flag, generated_at=1_700_000_000,
                      out_dir=out, budget_bytes=10**6, window_days=None,
                      attribution=(ember.ATTRIBUTION_TEXT, ember.ATTRIBUTION_URL),
                      snapshot_until=ember.SNAPSHOT_UNTIL_DAY,
                      extra_files=extra if extra is not None else {ember.NOTICE_NAME: b"notice\n"})


def pin_doc() -> dict:
    return {"schema": 1, "release": "db-test", "base_url": BASE, "files": [
        {"name": "signatures.bin", "bytes": 100, "sha256": "a" * 64},
        {"name": "manifest.json", "bytes": 10, "sha256": "b" * 64},
    ]}


class FakeOpener:
    """Serves `files` under BASE; records (url, limit) of every call."""

    def __init__(self, files: dict[str, bytes], error: BaseException | None = None) -> None:
        self.files = files
        self.error = error
        self.calls: list[tuple[str, int]] = []

    def __call__(self, url: str, timeout: float, limit: int) -> bytes:
        self.calls.append((url, limit))
        if self.error is not None:
            raise self.error
        name = url.removeprefix(BASE)
        if name not in self.files:
            raise urllib.error.HTTPError(url, 404, "Not Found", Message(), io.BytesIO(b""))
        return self.files[name][:limit]


def run(*argv: str) -> tuple[int, str, str]:
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        code = cli.main(list(argv))
    return code, out.getvalue(), err.getvalue()


class TmpCase(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()


class PinFileTest(unittest.TestCase):
    def test_valid(self) -> None:
        pins = release.parse_pins(pin_doc())
        self.assertEqual(pins.release, "db-test")
        self.assertEqual([f.name for f in pins.files], ["signatures.bin", "manifest.json"])
        self.assertEqual(pins.repository_url, "https://github.com/owner/repo")
        self.assertEqual(release.parse_pins(json.loads(release.pins_text(pins))), pins)

    def test_rejected(self) -> None:
        def changed(path: str, value: object) -> dict:
            doc = copy.deepcopy(pin_doc())
            target, *rest = path.split(".")
            if not rest:
                doc[target] = value
            else:
                doc["files"][int(rest[0])][rest[1]] = value
            return doc

        cases = {
            "not an object": [],
            "extra key": {**pin_doc(), "note": "x"},
            "schema 2": changed("schema", 2),
            "schema true": changed("schema", True),
            "http": changed("base_url", BASE.replace("https", "http")),
            "other host": changed("base_url", "https://example.com/owner/repo/releases/download/db-test/"),
            "other release in url": changed("base_url", BASE.replace("db-test", "db-other")),
            "no trailing slash": changed("base_url", BASE.rstrip("/")),
            "query in url": changed("base_url", BASE + "?x=1"),
            "release name": changed("release", "../x"),
            "no files": changed("files", []),
            "slash in name": changed("files.0.name", "a/signatures.bin"),
            "dot dot": changed("files.0.name", ".."),
            "hidden": changed("files.0.name", ".htaccess"),
            "notes": changed("files.0.name", release.NOTES_NAME),
            "repeated": changed("files.0.name", "manifest.json"),
            "size zero": changed("files.0.bytes", 0),
            "size huge": changed("files.0.bytes", release.MAX_FILE_BYTES + 1),
            "size bool": changed("files.0.bytes", True),
            "uppercase hex": changed("files.0.sha256", "A" * 64),
            "short hex": changed("files.0.sha256", "a" * 63),
            "extra field": changed("files.0.url", "https://x/"),
            "no manifest": changed("files.1.name", "other.json"),
        }
        for label, doc in cases.items():
            with self.subTest(label), self.assertRaises(release.ReleaseError):
                release.parse_pins(doc)


class RepositoryPinTest(unittest.TestCase):
    """The pin the deploy uses (deploy/db-release.json)."""

    def test_pin_file(self) -> None:
        pins = release.load_pins(REPO_PIN)
        self.assertEqual(pins.release, "db-ember2024")
        self.assertEqual(pins.base_url, EXPECTED_BASE)
        self.assertEqual([f.name for f in pins.files],
                         ["signatures.bin", ember.LICENSE_NAME, ember.NOTICE_NAME, "manifest.json"])
        self.assertEqual(REPO_PIN.read_text(encoding="ascii"), release.pins_text(pins))

    def test_licence_is_the_committed_text(self) -> None:
        licence = next(f for f in release.load_pins(REPO_PIN).files if f.name == ember.LICENSE_NAME)
        data = ember.LICENSE_FILE.read_bytes()
        self.assertIsNone(release.difference(licence, data))

    def test_makefile_and_workflow_use_it(self) -> None:
        makefile = (REPO / "Makefile").read_text(encoding="utf-8")
        self.assertIn(f"EMBER_RELEASE_URL := {EXPECTED_BASE}\n", makefile)
        self.assertIn("DB_PIN            := deploy/db-release.json\n", makefile)
        workflow = (REPO / ".github" / "workflows" / "deploy.yml").read_text(encoding="utf-8")
        self.assertIn("run: make release-db\n", workflow)
        self.assertIn("check-release --dir web/dist/db --pin deploy/db-release.json\n", workflow)


class PinDirectoryTest(TmpCase):
    def test_order_sizes_and_hashes(self) -> None:
        out = self.tmp / "db"
        build_db(out, extra={"NOTICE.txt": b"notice\n", "LICENSE-X.txt": b"licence\n"})
        (out / release.NOTES_NAME).write_text("old notes")
        prepared = release.pin_directory(out, BASE)
        self.assertEqual([f.name for f in prepared.pins.files],
                         ["signatures.bin", "LICENSE-X.txt", "NOTICE.txt", "manifest.json"])
        for f in prepared.pins.files:
            data = (out / f.name).read_bytes()
            self.assertEqual((f.size, f.sha256), (len(data), hashlib.sha256(data).hexdigest()))
        release.check_directory(out, prepared.pins)

    def test_refusals(self) -> None:
        out = self.tmp / "db"
        build_db(self.tmp / "sample", sample_flag=True)
        with self.assertRaisesRegex(release.ReleaseError, "sample"):
            release.pin_directory(self.tmp / "sample", BASE)
        build_db(out)
        with self.assertRaisesRegex(release.ReleaseError, "--url"):
            release.pin_directory(out, "https://example.com/db/")
        (out / "signatures.bin.tmp").write_bytes(b"x")
        with self.assertRaisesRegex(release.ReleaseError, "not allowed"):
            release.pin_directory(out, BASE)
        (out / "signatures.bin.tmp").unlink()
        (out / "sub").mkdir()
        with self.assertRaisesRegex(release.ReleaseError, "regular file"):
            release.pin_directory(out, BASE)
        (out / "sub").rmdir()
        data = bytearray((out / "signatures.bin").read_bytes())
        data[-1] ^= 1
        (out / "signatures.bin").write_bytes(bytes(data))
        with self.assertRaises(manifest.ManifestError):
            release.pin_directory(out, BASE)


class CheckDirectoryTest(TmpCase):
    def test_every_problem_is_listed(self) -> None:
        out = self.tmp / "db"
        build_db(out)
        pins = release.pin_directory(out, BASE).pins
        release.check_directory(out, pins)
        (out / "extra.txt").write_text("x")
        (out / ember.NOTICE_NAME).write_bytes(b"notice!\n")
        (out / "manifest.json").unlink()
        with self.assertRaises(release.ReleaseError) as caught:
            release.check_directory(out, pins)
        message = str(caught.exception)
        self.assertIn("extra.txt: not in the pin file", message)
        self.assertIn("manifest.json: missing", message)
        self.assertIn("NOTICE.txt: more than the pinned", message)

    def test_same_size_other_bytes(self) -> None:
        out = self.tmp / "db"
        build_db(out)
        pins = release.pin_directory(out, BASE).pins
        (out / ember.NOTICE_NAME).write_bytes(b"NOTICE\n")
        with self.assertRaisesRegex(release.ReleaseError, "NOTICE.txt: SHA-256 [0-9a-f]{64} differs"):
            release.check_directory(out, pins)


class FetchTest(TmpCase):
    def setUp(self) -> None:
        super().setUp()
        self.src = self.tmp / "built"
        build_db(self.src)
        self.pins = release.pin_directory(self.src, BASE).pins
        self.files = {f.name: (self.src / f.name).read_bytes() for f in self.pins.files}
        self.out = self.tmp / "site" / "db"

    def assert_nothing_written(self) -> None:
        self.assertFalse(self.out.exists())
        self.assertEqual(list(self.out.parent.iterdir()) if self.out.parent.exists() else [], [])

    def test_downloads_exactly_the_pinned_files(self) -> None:
        opener = FakeOpener(self.files)
        release.fetch(self.pins, self.out, opener=opener)
        self.assertEqual(opener.calls, [(BASE + f.name, f.size + 1) for f in self.pins.files])
        self.assertEqual({p.name: p.read_bytes() for p in self.out.iterdir()}, self.files)
        self.assertEqual(self.out.stat().st_mode & 0o777, 0o755)
        release.check_directory(self.out, self.pins)

    def test_one_changed_byte_stops_everything(self) -> None:
        files = dict(self.files)
        notice = bytearray(files[ember.NOTICE_NAME])
        notice[0] ^= 0x20
        files[ember.NOTICE_NAME] = bytes(notice)
        with self.assertRaisesRegex(release.ReleaseError, "NOTICE.txt: SHA-256 .* nothing was written"):
            release.fetch(self.pins, self.out, opener=FakeOpener(files))
        self.assert_nothing_written()

    def test_truncated_or_longer(self) -> None:
        for label, body, pattern in (
                ("truncated", self.files["signatures.bin"][:-1], "incomplete download"),
                ("longer", self.files["signatures.bin"] + b"\0", "more than the pinned")):
            with self.subTest(label):
                files = dict(self.files, **{"signatures.bin": body})
                with self.assertRaisesRegex(release.ReleaseError, pattern):
                    release.fetch(self.pins, self.out, opener=FakeOpener(files))
                self.assert_nothing_written()

    def test_missing_asset(self) -> None:
        files = {k: v for k, v in self.files.items() if k != "manifest.json"}
        with self.assertRaisesRegex(release.ReleaseError, "manifest.json: download failed: HTTP 404"):
            release.fetch(self.pins, self.out, opener=FakeOpener(files))
        self.assert_nothing_written()

    def test_network_errors(self) -> None:
        for error in (urllib.error.URLError(ConnectionRefusedError()), TimeoutError(), RuntimeError("x")):
            with self.subTest(type(error).__name__):
                with self.assertRaisesRegex(release.ReleaseError, "signatures.bin: download failed"):
                    release.fetch(self.pins, self.out, opener=FakeOpener(self.files, error))
                self.assert_nothing_written()

    def test_existing_output_is_not_touched(self) -> None:
        self.out.mkdir(parents=True)
        (self.out / "keep").write_text("mine")
        opener = FakeOpener(self.files)
        with self.assertRaisesRegex(release.ReleaseError, "already exists"):
            release.fetch(self.pins, self.out, opener=opener)
        self.assertEqual(opener.calls, [])
        self.assertEqual((self.out / "keep").read_text(), "mine")


class RedirectTest(unittest.TestCase):
    def test_only_https_redirects(self) -> None:
        handler = release._HttpsOnlyRedirects()
        request = urllib.request.Request(BASE + "signatures.bin")
        followed = handler.redirect_request(request, io.BytesIO(), 302, "Found", Message(),
                                            "https://release-assets.githubusercontent.com/x")
        self.assertEqual(followed.full_url, "https://release-assets.githubusercontent.com/x")
        response = io.BytesIO()
        with self.assertRaisesRegex(release.ReleaseError, "non-https"):
            handler.redirect_request(request, response, 302, "Found", Message(), "http://example.com/x")
        self.assertTrue(response.closed)


class NotesTest(TmpCase):
    def notes(self, *, with_eicar: bool) -> str:
        out = self.tmp / f"db-{with_eicar}"
        build_db(out, with_eicar=with_eicar)
        notice = (out / ember.NOTICE_NAME).read_text()
        return release.release_notes(release.pin_directory(out, BASE), notice)

    def test_contents(self) -> None:
        text = self.notes(with_eicar=True)
        doc = json.loads((self.tmp / "db-True" / "manifest.json").read_text())
        for needle in (
                f"- Hashes: {doc['entries']:,}", f"- Family names: {doc['families']:,}",
                f"- First seen: {doc['first_seen']['from']} .. {doc['first_seen']['to']}",
                f"(static snapshot, up to {ember.SNAPSHOT_UNTIL})", ember.ATTRIBUTION_TEXT,
                ember.ATTRIBUTION_URL, "Apache License, Version 2.0", "EICAR", "Not in known-malware list",
                "does not mean the file is safe", "## NOTICE.txt\n\n```text\nnotice\n```\n"):
            self.assertIn(needle, text)
        pins = release.pin_directory(self.tmp / "db-True", BASE).pins
        for f in pins.files:
            self.assertIn(f"| `{f.name}` | {f.size} | `{f.sha256}` |", text)
            self.assertIn(f"\n{f.sha256}  {f.name}\n", text)

    def test_eicar_line_only_when_present(self) -> None:
        self.assertNotIn("EICAR", self.notes(with_eicar=False))


class CliTest(TmpCase):
    def test_pin_check_fetch_verify(self) -> None:
        built, pin, out = self.tmp / "built", self.tmp / "pin.json", self.tmp / "site" / "db"
        build_db(built)
        code, stdout, stderr = run("pin-release", "--dir", str(built), "--url", BASE, "--pin", str(pin))
        self.assertEqual(code, 0, stderr)
        self.assertIn("pinned 3 files of release db-test", stdout)
        self.assertTrue((built / release.NOTES_NAME).is_file())
        self.assertEqual(run("check-release", "--dir", str(built), "--pin", str(pin))[0], 0)

        files = {p.name: p.read_bytes() for p in built.iterdir()}
        with mock.patch.object(release, "_urllib_opener", FakeOpener(files)):
            code, stdout, stderr = run("fetch-release", "--pin", str(pin), "--out", str(out))
        self.assertEqual(code, 0, stderr)
        self.assertFalse((out / release.NOTES_NAME).exists())
        code, stdout, _ = run("verify", "--dir", str(out), "--require-real")
        self.assertEqual(code, 0)
        self.assertTrue(json.loads(stdout)["ok"])

    def test_fetch_failure_exits_1(self) -> None:
        built, pin, out = self.tmp / "built", self.tmp / "pin.json", self.tmp / "db"
        build_db(built)
        run("pin-release", "--dir", str(built), "--url", BASE, "--pin", str(pin))
        files = {p.name: p.read_bytes() for p in built.iterdir()}
        files["signatures.bin"] = files["signatures.bin"][:-10]
        with mock.patch.object(release, "_urllib_opener", FakeOpener(files)):
            code, stdout, stderr = run("fetch-release", "--pin", str(pin), "--out", str(out))
        self.assertEqual(code, 1)
        self.assertIn("error: signatures.bin:", stderr)
        self.assertNotIn("Traceback", stderr)
        self.assertFalse(out.exists())

    def test_bad_pin_file(self) -> None:
        pin = self.tmp / "pin.json"
        pin.write_text("{not json")
        code, _, stderr = run("fetch-release", "--pin", str(pin), "--out", str(self.tmp / "db"))
        self.assertEqual(code, 1)
        self.assertIn("not valid JSON", stderr)


if __name__ == "__main__":
    unittest.main()
