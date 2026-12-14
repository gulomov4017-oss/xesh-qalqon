"""Database releases: pin every file in the repository, fetch them back at
deploy time, and refuse anything that differs.

A GitHub release asset can be deleted and uploaded again under the same
name, so its download URL says nothing about its content. The pin file
(deploy/db-release.json, committed and reviewed like code) records the
exact size and SHA-256 of every file. The deploy downloads each file,
compares it with the pin, and stops at the first difference. Nothing
appears in the output directory unless every file matches.

Pin file, schema 1:

    {
      "schema": 1,
      "release": "db-ember2024",
      "base_url": "https://github.com/<owner>/<repo>/releases/download/db-ember2024/",
      "files": [
        {"name": "signatures.bin", "bytes": 11186326, "sha256": "83f3..."},
        ...
        {"name": "manifest.json", "bytes": 687, "sha256": "f768..."}
      ]
    }

Files are listed in upload and download order: the database first, the
manifest last.
"""

from __future__ import annotations

import contextlib
import hashlib
import json
import os
import re
import shutil
import tempfile
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from . import manifest
from .dbformat import Entry
from .sources import ember, sample

PIN_SCHEMA = 1
DEFAULT_PIN = Path("deploy/db-release.json")
NOTES_NAME = "RELEASE_NOTES.md"
MAX_FILE_BYTES = 64 * 1_000_000      # the database budget is 15 MB; this is a sanity bound
TIMEOUT_SECONDS = 120
USER_AGENT = "xqdb/1.0 (signature database fetch)"

NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
_HEX64 = re.compile(r"[0-9a-f]{64}")
_BASE_URL = re.compile(
    r"(https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100})"
    r"/releases/download/([A-Za-z0-9][A-Za-z0-9._-]{0,63})/")

# A short description per source, for the release notes.
SUMMARIES: dict[str, tuple[str, ...]] = {ember.SOURCE: ember.RELEASE_SUMMARY}


class ReleaseError(ValueError):
    pass


@dataclass(frozen=True)
class PinnedFile:
    name: str
    size: int
    sha256: str


@dataclass(frozen=True)
class Pins:
    release: str
    base_url: str
    files: tuple[PinnedFile, ...]

    @property
    def repository_url(self) -> str:
        match = _BASE_URL.fullmatch(self.base_url)
        assert match is not None  # checked in parse_pins
        return match.group(1)

    def as_json(self) -> dict[str, Any]:
        return {"schema": PIN_SCHEMA, "release": self.release, "base_url": self.base_url,
                "files": [{"name": f.name, "bytes": f.size, "sha256": f.sha256} for f in self.files]}


# --- the pin file ------------------------------------------------------------

def parse_pins(doc: object) -> Pins:
    """Validates a pin file. Every rule here protects the download: the URL
    can only point at a GitHub release, and a name can only be a plain file
    name (no '/', no leading '.')."""
    if not isinstance(doc, dict) or set(doc) != {"schema", "release", "base_url", "files"}:
        raise ReleaseError("pin file: expected exactly schema, release, base_url and files")
    schema = doc["schema"]
    if not isinstance(schema, int) or isinstance(schema, bool) or schema != PIN_SCHEMA:
        raise ReleaseError("pin file: unsupported schema")
    release, base_url = doc["release"], doc["base_url"]
    if not isinstance(release, str) or not NAME.fullmatch(release):
        raise ReleaseError("pin file: bad release name")
    match = _BASE_URL.fullmatch(base_url) if isinstance(base_url, str) else None
    if match is None or match.group(2) != release:
        raise ReleaseError("pin file: base_url must be "
                           "https://github.com/<owner>/<repo>/releases/download/<release>/")
    items = doc["files"]
    if not isinstance(items, list) or not items:
        raise ReleaseError("pin file: no files")
    files: list[PinnedFile] = []
    for item in items:
        if not isinstance(item, dict) or set(item) != {"name", "bytes", "sha256"}:
            raise ReleaseError("pin file: each file needs exactly name, bytes and sha256")
        name, size, digest = item["name"], item["bytes"], item["sha256"]
        if (not isinstance(name, str) or not NAME.fullmatch(name) or name == NOTES_NAME
                or any(f.name == name for f in files)):
            raise ReleaseError(f"pin file: file name not allowed or repeated: {name!r}")
        if not isinstance(size, int) or isinstance(size, bool) or not 1 <= size <= MAX_FILE_BYTES:
            raise ReleaseError(f"pin file: bad size for {name}")
        if not isinstance(digest, str) or not _HEX64.fullmatch(digest):
            raise ReleaseError(f"pin file: sha256 of {name} is not 64 lowercase hex digits")
        files.append(PinnedFile(name, size, digest))
    if not any(f.name == manifest.MANIFEST_FILE for f in files):
        raise ReleaseError(f"pin file: {manifest.MANIFEST_FILE} is not listed")
    return Pins(release, base_url, tuple(files))


def load_pins(path: Path) -> Pins:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except ValueError:
        raise ReleaseError(f"pin file {path} is not valid JSON") from None
    return parse_pins(doc)


def pins_text(pins: Pins) -> str:
    return json.dumps(pins.as_json(), indent=2, ensure_ascii=True) + "\n"


def write_pins(path: Path, pins: Pins) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(pins_text(pins), encoding="ascii")
    os.replace(tmp, path)


# --- pinning a built database ------------------------------------------------

@dataclass(frozen=True)
class Prepared:
    pins: Pins
    manifest: dict[str, Any]
    entries: list[Entry]


def pin_directory(directory: Path, base_url: str) -> Prepared:
    """Pins the files of a built database directory (signatures.bin,
    manifest.json and the files next to them, such as NOTICE.txt). The
    database must pass the reader's checks and must not be sample data."""
    match = _BASE_URL.fullmatch(base_url)
    if match is None:
        raise ReleaseError("--url must be https://github.com/<owner>/<repo>/releases/download/<release>/")
    doc, data = manifest.read_outputs(directory)
    _info, entries = manifest.check_pair(doc, data)
    if doc["sample"]:
        raise ReleaseError("this is sample data: only a real database is released")
    names = []
    for path in sorted(directory.iterdir(), key=lambda p: p.name):
        if path.name == NOTES_NAME:
            continue
        if path.is_symlink() or not path.is_file():
            raise ReleaseError(f"{path.name}: not a regular file")
        if not NAME.fullmatch(path.name) or path.name.endswith(".tmp"):
            raise ReleaseError(f"{path.name}: file name not allowed in a release")
        names.append(path.name)
    special = (doc["file"], manifest.MANIFEST_FILE)
    order = [doc["file"]] + [n for n in names if n not in special] + [manifest.MANIFEST_FILE]
    files = tuple(PinnedFile(n, len(b), hashlib.sha256(b).hexdigest())
                  for n, b in ((n, _read_bounded(directory / n)) for n in order))
    pins = parse_pins(Pins(match.group(2), base_url, files).as_json())
    return Prepared(pins, doc, entries)


def _read_bounded(path: Path) -> bytes:
    if path.stat().st_size > MAX_FILE_BYTES:
        raise ReleaseError(f"{path.name}: larger than {MAX_FILE_BYTES} bytes")
    return path.read_bytes()


# --- checking ----------------------------------------------------------------

def difference(pinned: PinnedFile, data: bytes) -> str | None:
    """Why `data` is not the pinned file, or None when it is."""
    if len(data) > pinned.size:
        return f"{pinned.name}: more than the pinned {pinned.size} bytes"
    if len(data) < pinned.size:
        return f"{pinned.name}: {len(data)} bytes, the pin says {pinned.size} (incomplete download?)"
    digest = hashlib.sha256(data).hexdigest()
    if digest != pinned.sha256:
        return f"{pinned.name}: SHA-256 {digest} differs from the pinned {pinned.sha256}"
    return None


def check_directory(directory: Path, pins: Pins) -> None:
    """The directory holds exactly the pinned files (RELEASE_NOTES.md aside),
    byte for byte. Lists every problem, not only the first."""
    if not directory.is_dir():
        raise ReleaseError(f"{directory} is not a directory")
    present = {p.name for p in directory.iterdir() if p.name != NOTES_NAME}
    pinned = {f.name for f in pins.files}
    problems = [f"{name}: not in the pin file" for name in sorted(present - pinned)]
    problems += [f"{name}: missing" for name in sorted(pinned - present)]
    for f in pins.files:
        if f.name in present:
            path = directory / f.name
            if path.is_symlink() or not path.is_file():
                problems.append(f"{f.name}: not a regular file")
                continue
            with path.open("rb") as raw:
                problem = difference(f, raw.read(f.size + 1))
            if problem:
                problems.append(problem)
    if problems:
        raise ReleaseError("files differ from the pin: " + "; ".join(problems))


# --- fetching ----------------------------------------------------------------

# opener(url, timeout, limit) -> at most `limit` bytes of the body. Injected in tests.
Opener = Callable[[str, float, int], bytes]


class _HttpsOnlyRedirects(urllib.request.HTTPRedirectHandler):
    """GitHub answers a release download with a redirect to its file
    storage. Follow it only to another https:// URL."""

    def redirect_request(self, req: urllib.request.Request, fp: Any, code: int, msg: str,
                         headers: Any, newurl: str) -> urllib.request.Request | None:
        if not newurl.lower().startswith("https://"):
            with contextlib.suppress(Exception):
                fp.close()
            raise ReleaseError("redirect to a non-https URL refused")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _urllib_opener(url: str, timeout: float, limit: int) -> bytes:
    opener = urllib.request.build_opener(_HttpsOnlyRedirects)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with opener.open(request, timeout=timeout) as response:
        chunks: list[bytes] = []
        total = 0
        while total < limit:
            chunk = response.read(min(1 << 20, limit - total))
            if not chunk:
                break
            chunks.append(chunk)
            total += len(chunk)
        return b"".join(chunks)


def _download(opener: Opener, url: str, pinned: PinnedFile) -> bytes:
    try:
        # One byte more than pinned: enough to tell "too long" from "exact".
        return opener(url, TIMEOUT_SECONDS, pinned.size + 1)
    except ReleaseError:
        raise
    except urllib.error.HTTPError as error:
        # Close the response it wraps now, not in the garbage collector.
        with contextlib.suppress(Exception):
            error.close()
        message = f"HTTP {int(error.code)}"
        if error.code == 404:
            message += " (is the release published, with this file attached?)"
    except urllib.error.URLError as error:
        message = f"network error ({type(error.reason).__name__})"
    except (TimeoutError, OSError) as error:
        message = f"network error ({type(error).__name__})"
    except Exception as error:  # noqa: BLE001 (e.g. http.client errors)
        message = f"unexpected {type(error).__name__}"
    raise ReleaseError(f"{pinned.name}: download failed: {message}: {url}") from None


def fetch(pins: Pins, out_dir: Path, *, opener: Opener | None = None) -> tuple[PinnedFile, ...]:
    """Downloads every pinned file into `out_dir`, which must not exist yet.

    The files go to a staging directory first; it becomes `out_dir` only
    when every file matches its pin, so a failed fetch leaves nothing."""
    if out_dir.exists():
        raise ReleaseError(f"{out_dir} already exists: remove it first")
    out_dir.parent.mkdir(parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix=f".{out_dir.name}.", dir=out_dir.parent))
    try:
        for pinned in pins.files:
            data = _download(opener or _urllib_opener, pins.base_url + pinned.name, pinned)
            problem = difference(pinned, data)
            if problem:
                raise ReleaseError(f"{problem}. The release does not match the pin; nothing was written")
            (staging / pinned.name).write_bytes(data)
        os.chmod(staging, 0o755)
        os.rename(staging, out_dir)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    return pins.files


# --- release notes -----------------------------------------------------------

def release_notes(prepared: Prepared, notice: str | None) -> str:
    """Markdown for the release description: source, dates, counts,
    licence and attribution, and the SHA-256 of every file."""
    pins, doc = prepared.pins, prepared.manifest
    eicar = bytes.fromhex(sample.EICAR_SHA256)
    has_eicar = any(e.digest == eicar for e in prepared.entries)
    snapshot = doc.get("snapshot_until")
    title = f"# XeshQalqon signature database: {doc['source']}"
    if snapshot:
        title += f" (static snapshot, up to {snapshot})"
    lines = [
        title, "",
        f"SHA-256 hashes of known malicious files, for the [XeshQalqon]({pins.repository_url}) "
        "scanner. Only hashes: this release contains no malware and nothing executable.", "",
    ]
    summary = SUMMARIES.get(doc["source"])
    if summary or has_eicar:
        lines += ["## What is inside", ""]
        lines += list(summary or ())
        if has_eicar:
            lines += [f"- One entry is not from {doc['source']}: the SHA-256 of the EICAR antivirus "
                      "test file (family \"EICAR-Test-File\"), for the site's self-test. The test "
                      "file itself is not included."]
        lines += [""]
    lines += [
        "## Numbers", "",
        f"- Hashes: {doc['entries']:,}",
        f"- Family names: {doc['families']:,}",
    ]
    if doc["first_seen"]:
        lines += [f"- First seen: {doc['first_seen']['from']} .. {doc['first_seen']['to']}"]
    if snapshot:
        lines += [f"- Static snapshot: data up to {snapshot}. This database is not updated, "
                  "so newer malware is not in it."]
    lines += [
        f"- File format: signatures.bin version {doc['format_version']}, {doc['bytes']:,} bytes",
        f"- Built: {doc['generated_at']}", "",
        "A file whose hash is not in this database is reported as \"Not in known-malware list\". "
        "That does not mean the file is safe.", "",
    ]
    attribution = doc.get("attribution")
    if attribution:
        lines += ["## Licence and attribution", "", f"{attribution['text']}: <{attribution['url']}>", ""]
        if doc["source"] == ember.SOURCE:
            lines += [
                f"The data is derived from EMBER2024 under the Apache License, Version 2.0: "
                f"`{ember.LICENSE_NAME}` is the licence text and `{ember.NOTICE_NAME}` (below) says "
                "what was changed and which dataset files were read. The XeshQalqon code is under "
                "the MIT licence; that licence does not cover this data.", "",
            ]
    lines += ["## Files", "", "| File | Bytes | SHA-256 |", "|---|--:|---|"]
    lines += [f"| `{f.name}` | {f.size} | `{f.sha256}` |" for f in pins.files]
    lines += [
        "", "Check a download:", "", "```sh", "sha256sum -c <<'EOF'",
        *[f"{f.sha256}  {f.name}" for f in pins.files],
        "EOF", "```", "",
        "The site's deploy downloads exactly these files from this release and stops if any of "
        "them differs from the size and SHA-256 pinned in the repository "
        f"([`{DEFAULT_PIN.as_posix()}`]({pins.repository_url}/blob/main/{DEFAULT_PIN.as_posix()})).",
    ]
    if notice:
        fence = "````" if "```" in notice else "```"
        lines += ["", f"## {ember.NOTICE_NAME}", "", fence + "text", notice.rstrip("\n"), fence]
    return "\n".join(lines) + "\n"
