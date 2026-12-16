#!/usr/bin/env python3
"""Check that the live site serves exactly the files that were deployed.

Usage:
    check_site.py --url https://<owner>.github.io/<repo>/ --dir SITE [--wait SECONDS]

SITE is the deployed artifact, unpacked (web/dist as uploaded to Pages).
For every file in it, the script downloads URL + path and compares:

  * the SHA-256 of the body with the local file's;
  * the Content-Type, for the types the site depends on: the page must be
    HTML, scripts JavaScript, and the engine application/wasm (the browser
    compiles WebAssembly while it downloads only with that type).

The site's root URL must also serve index.html. GitHub Pages can keep
serving the previous files for a short while after a deploy, so files that
differ are tried again until --wait seconds have passed. Exit code 0 when
everything matches, 1 otherwise. Plain http is accepted only for 127.0.0.1
(the tests).

Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

USER_AGENT = "xesh-qalqon-deploy-check/1.0"
TIMEOUT_SECONDS = 60
RETRY_SECONDS = 15
# Content types the site needs to work; other files are compared by bytes only.
EXPECTED_TYPES = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".mjs": "application/javascript",
    ".wasm": "application/wasm",
    ".json": "application/json",
    ".css": "text/css",
}
# Equivalent spellings of the JavaScript type.
JS_TYPES = {"application/javascript", "text/javascript"}


@dataclass(frozen=True)
class Served:
    status: int
    content_type: str
    body: bytes


def fetch(url: str) -> Served:
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Cache-Control": "no-cache"})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_SECONDS) as response:  # noqa: S310 (scheme checked)
            content_type = response.headers.get_content_type()
            return Served(response.status, content_type, response.read())
    except urllib.error.HTTPError as error:
        error.close()
        return Served(error.code, "", b"")
    except (urllib.error.URLError, TimeoutError, OSError) as error:
        return Served(0, f"network error: {type(error).__name__}", b"")


def check_base_url(url: str) -> str:
    parsed = urllib.parse.urlsplit(url)
    local = parsed.scheme == "http" and parsed.hostname == "127.0.0.1"
    if not (parsed.scheme == "https" or local) or not parsed.path.endswith("/") or parsed.query or parsed.fragment:
        raise ValueError("--url must be an https:// URL ending in '/'")
    return url


def site_files(directory: Path) -> list[str]:
    files = sorted(p.relative_to(directory).as_posix() for p in directory.rglob("*") if p.is_file())
    if "index.html" not in files:
        raise ValueError(f"{directory}: no index.html (is this the unpacked site?)")
    return files


def problem(base: str, directory: Path, path: str) -> str | None:
    """What is wrong with one served file, or None."""
    expected = hashlib.sha256((directory / path).read_bytes()).hexdigest()
    served = fetch(base + urllib.parse.quote(path))
    if served.status != 200:
        return f"{path}: HTTP {served.status or served.content_type}"
    actual = hashlib.sha256(served.body).hexdigest()
    if actual != expected:
        return f"{path}: SHA-256 {actual[:16]}… differs from the deployed {expected[:16]}…"
    want = EXPECTED_TYPES.get(Path(path).suffix)
    if want is not None:
        ok = served.content_type in JS_TYPES if want in JS_TYPES else served.content_type == want
        if not ok:
            return f"{path}: Content-Type {served.content_type or '(none)'}, expected {want}"
    return None


ROOT = "(site root)"


def check(base: str, directory: Path, wait: float, *, retry: float = RETRY_SECONDS) -> list[str]:
    """Problems left after waiting up to `wait` seconds; empty when all is well."""
    pending = site_files(directory)
    index = (directory / "index.html").read_bytes()
    deadline = time.monotonic() + wait
    while True:
        problems: dict[str, str] = {}
        for path in pending:
            found = problem(base, directory, path)
            if found is not None:
                problems[path] = found
        # The address people open: the root itself must be the page.
        served_root = fetch(base)
        if served_root.status != 200 or served_root.body != index:
            problems[ROOT] = f"{base} does not serve index.html (HTTP {served_root.status})"
        if not problems or time.monotonic() >= deadline:
            return list(problems.values())
        pause = min(retry, max(0.0, deadline - time.monotonic()))
        print(f"{len(problems)} not updated yet; trying again in {pause:.0f} s", flush=True)
        time.sleep(pause)
        pending = [path for path in problems if path != ROOT]


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--url", required=True, help="the site's root URL, ending in '/'")
    parser.add_argument("--dir", required=True, type=Path, help="the deployed files, unpacked")
    parser.add_argument("--wait", type=float, default=600, help="seconds to wait for Pages to update (default %(default)s)")
    parser.add_argument("--retry", type=float, default=RETRY_SECONDS, help="seconds between tries (default %(default)s)")
    args = parser.parse_args(argv)
    try:
        base = check_base_url(args.url)
        count = len(site_files(args.dir))
        problems = check(base, args.dir, args.wait, retry=args.retry)
    except ValueError as error:
        print(f"error: {error}", file=sys.stderr)
        return 1
    if problems:
        for line in problems:
            print(f"MISMATCH {line}", file=sys.stderr)
        return 1
    print(f"{base}: all {count} deployed files are served as built")
    return 0


if __name__ == "__main__":
    sys.exit(main())
