"""Tests for check_site.py, against a local HTTP server."""

from __future__ import annotations

import contextlib
import functools
import http.server
import shutil
import tempfile
import threading
import unittest
from collections.abc import Iterator
from pathlib import Path

import check_site as cs

FILES = {
    "index.html": b"<!doctype html><title>x</title>",
    "sw.js": b"// sw\n",
    "assets/main-abc.js": b"console.log(1)",
    "assets/xq-core-abc.wasm": b"\0asm\1\0\0\0",
    "db/manifest.json": b"{}",
    "db/signatures.bin": b"XQSIGDB\0",
}
TYPES = {".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm",
         ".json": "application/json", ".bin": "application/octet-stream"}


def write(root: Path, files: dict[str, bytes]) -> None:
    for name, data in files.items():
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002 (stdlib signature)
        pass


@contextlib.contextmanager
def serve(root: Path, types: dict[str, str] = TYPES) -> Iterator[str]:
    handler = functools.partial(QuietHandler, directory=str(root))
    QuietHandler.extensions_map = {**QuietHandler.extensions_map, **types}
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}/"
    finally:
        server.shutdown()
        server.server_close()


class CheckSiteTests(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp())
        self.built = self.tmp / "built"
        self.live = self.tmp / "live"
        write(self.built, FILES)
        write(self.live, FILES)

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp)

    def problems(self, wait: float = 0, **serve_args: dict[str, str]) -> list[str]:
        with serve(self.live, **serve_args) as url:
            return cs.check(url, self.built, wait, retry=0.05)

    def test_identical_site_passes(self) -> None:
        self.assertEqual(self.problems(), [])
        with serve(self.live) as url:
            self.assertEqual(cs.main(["--url", url, "--dir", str(self.built), "--wait", "0"]), 0)

    def test_changed_byte_is_reported(self) -> None:
        (self.live / "db/signatures.bin").write_bytes(b"XQSIGDB\1")
        [problem] = self.problems()
        self.assertIn("db/signatures.bin: SHA-256", problem)

    def test_missing_file_is_reported(self) -> None:
        (self.live / "sw.js").unlink()
        self.assertEqual(self.problems(), ["sw.js: HTTP 404"])

    def test_wrong_content_type_is_reported(self) -> None:
        [problem] = self.problems(types={**TYPES, ".wasm": "application/octet-stream"})
        self.assertIn("assets/xq-core-abc.wasm: Content-Type application/octet-stream", problem)

    def test_both_javascript_types_are_accepted(self) -> None:
        self.assertEqual(self.problems(types={**TYPES, ".js": "application/javascript"}), [])

    def test_root_must_serve_the_page(self) -> None:
        (self.built / "index.html").write_bytes(b"<!doctype html><title>new</title>")
        problems = self.problems()
        self.assertTrue(any(p.startswith("index.html: SHA-256") for p in problems), problems)
        self.assertTrue(any("does not serve index.html" in p for p in problems), problems)

    def test_waits_for_pages_to_catch_up(self) -> None:
        (self.live / "sw.js").write_bytes(b"// old sw\n")
        timer = threading.Timer(0.3, lambda: (self.live / "sw.js").write_bytes(FILES["sw.js"]))
        timer.start()
        try:
            self.assertEqual(self.problems(wait=10), [])
        finally:
            timer.cancel()

    def test_gives_up_after_the_wait(self) -> None:
        (self.live / "sw.js").write_bytes(b"// old sw\n")
        with serve(self.live) as url:
            self.assertEqual(cs.main(["--url", url, "--dir", str(self.built), "--wait", "0.2", "--retry", "0.05"]), 1)


class ArgumentTests(unittest.TestCase):
    def test_url_rules(self) -> None:
        self.assertEqual(cs.check_base_url("https://user.github.io/xesh-qalqon/"), "https://user.github.io/xesh-qalqon/")
        self.assertEqual(cs.check_base_url("http://127.0.0.1:8000/"), "http://127.0.0.1:8000/")
        for bad in ["http://user.github.io/x/", "https://user.github.io/x", "https://x/?a=1", "ftp://x/", "x/"]:
            with self.assertRaises(ValueError, msg=bad):
                cs.check_base_url(bad)

    def test_dir_must_be_a_site(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ValueError):
                cs.site_files(Path(tmp))


if __name__ == "__main__":
    unittest.main()
