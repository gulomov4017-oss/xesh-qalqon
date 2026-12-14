"""manifest.json: what the site reads before it downloads signatures.bin.

The manifest is small, so the site can show "database from <date>, N
entries" and decide whether to download the .bin file. The web worker
treats it as untrusted input and checks every field (web/src/db/manifest.ts);
after loading the .bin file it also checks that the file's own header
matches the manifest (`integrity`, `entries`, `sample`).

Schema 1 (docs/db-format.md, "manifest.json"):

    schema          1
    format_version  signatures.bin format version (1)
    file            file name next to the manifest: [a-z0-9][a-z0-9._-]{0,59}.bin
    bytes           exact size of that file
    sha256          SHA-256 of the whole file (for people: `sha256sum`)
    integrity       the header's integrity field (what the loader verifies)
    entries         number of hashes
    families        number of family names
    source          the header's source field
    sample          true when the file is synthetic test data
    generated_at    ISO 8601 UTC, seconds
    first_seen      {"from": "YYYY-MM-DD", "to": "YYYY-MM-DD"} or null
    window_days     null, or N when only the last N days were kept
    snapshot_until  "YYYY-MM-DD" for a fixed dataset that is not updated
                    (EMBER2024: 2024-12-14), null for a live feed; optional
    attribution     {"text": ..., "url": "https://..."} or null
"""

from __future__ import annotations

import datetime as _dt
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any

from .dbformat import VERSION, DbInfo, Entry, read_db

SCHEMA = 1
DEFAULT_FILE = "signatures.bin"
MANIFEST_FILE = "manifest.json"
FILE_NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,59}\.bin$")
_HEX64 = re.compile(r"^[0-9a-f]{64}$")
_EPOCH = _dt.date(1970, 1, 1)
MAX_TEXT = 200
# Largest integer JavaScript represents exactly (Number.MAX_SAFE_INTEGER):
# the browser must read the same numbers this tool writes.
MAX_SAFE_INTEGER = 2**53 - 1


class ManifestError(ValueError):
    pass


def iso_day(day: int) -> str:
    return (_EPOCH + _dt.timedelta(days=day)).isoformat()


def iso_time(unix_seconds: int) -> str:
    return _dt.datetime.fromtimestamp(unix_seconds, _dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def build_manifest(data: bytes, info: DbInfo, entries: list[Entry], *, file_name: str = DEFAULT_FILE,
                   window_days: int | None = None,
                   attribution: tuple[str, str] | None = None,
                   snapshot_until: int | None = None) -> dict[str, Any]:
    if not FILE_NAME.fullmatch(file_name):
        raise ManifestError("file name not allowed")
    days = [e.first_seen_day for e in entries if e.first_seen_day is not None]
    manifest: dict[str, Any] = {
        "schema": SCHEMA,
        "format_version": info.format_version,
        "file": file_name,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "integrity": info.integrity.hex(),
        "entries": info.entry_count,
        "families": info.family_count,
        "source": info.source,
        "sample": info.sample,
        "generated_at": iso_time(info.generated_at),
        "first_seen": {"from": iso_day(min(days)), "to": iso_day(max(days))} if days else None,
        "window_days": window_days,
        "snapshot_until": None if snapshot_until is None else iso_day(snapshot_until),
        "attribution": None,
    }
    if attribution is not None:
        text, url = attribution
        manifest["attribution"] = {"text": text, "url": url}
    validate_manifest(manifest)
    return manifest


def validate_manifest(manifest: object) -> dict[str, Any]:
    """Structure checks; the same rules as the web worker's parser."""
    if not isinstance(manifest, dict):
        raise ManifestError("manifest is not an object")
    m: dict[str, Any] = manifest

    def need(name: str, kind: type | tuple[type, ...]) -> Any:
        value = m.get(name)
        if not isinstance(value, kind) or isinstance(value, bool) and kind is not bool:
            raise ManifestError(f"field {name!r} missing or of the wrong type")
        if kind is int and abs(value) > MAX_SAFE_INTEGER:
            raise ManifestError(f"field {name!r} is beyond JavaScript's exact integers")
        return value

    if need("schema", int) != SCHEMA:
        raise ManifestError("unsupported manifest schema")
    if need("format_version", int) != VERSION:
        raise ManifestError("unsupported format_version")
    if not FILE_NAME.fullmatch(need("file", str)):
        raise ManifestError("file name not allowed")
    if need("bytes", int) < 96:
        raise ManifestError("bytes too small")
    for name in ("sha256", "integrity"):
        if not _HEX64.fullmatch(need(name, str)):
            raise ManifestError(f"{name} is not 64 lowercase hex digits")
    if need("entries", int) < 0 or need("families", int) < 0:
        raise ManifestError("negative count")
    source = need("source", str)
    if not 1 <= len(source) <= 32 or not all(0x20 <= ord(c) <= 0x7E for c in source):
        raise ManifestError("bad source")
    need("sample", bool)
    _parse_time(need("generated_at", str))
    first_seen = m.get("first_seen")
    if first_seen is not None:
        if not isinstance(first_seen, dict) or set(first_seen) != {"from", "to"}:
            raise ManifestError("bad first_seen")
        if _parse_day(first_seen["from"]) > _parse_day(first_seen["to"]):
            raise ManifestError("first_seen.from is after first_seen.to")
    window = m.get("window_days")
    if window is not None and (not isinstance(window, int) or isinstance(window, bool)
                               or not 1 <= window <= MAX_SAFE_INTEGER):
        raise ManifestError("bad window_days")
    snapshot = m.get("snapshot_until")
    if snapshot is not None:
        _parse_day(snapshot)
    attribution = m.get("attribution")
    if attribution is not None:
        if not isinstance(attribution, dict) or set(attribution) != {"text", "url"}:
            raise ManifestError("bad attribution")
        text, url = attribution["text"], attribution["url"]
        if not isinstance(text, str) or not 1 <= len(text) <= MAX_TEXT:
            raise ManifestError("bad attribution text")
        if not isinstance(url, str) or not url.startswith("https://") or len(url) > MAX_TEXT:
            raise ManifestError("attribution url must be https")
    return m


def _parse_day(value: object) -> _dt.date:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise ManifestError("bad date")
    try:
        return _dt.date.fromisoformat(value)
    except ValueError:
        raise ManifestError("bad date") from None


def _parse_time(value: str) -> None:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", value):
        raise ManifestError("bad generated_at")


def check_pair(manifest: dict[str, Any], data: bytes) -> tuple[DbInfo, list[Entry]]:
    """The manifest describes exactly this file, and the file is valid."""
    validate_manifest(manifest)
    if len(data) != manifest["bytes"]:
        raise ManifestError("file size differs from the manifest")
    if hashlib.sha256(data).hexdigest() != manifest["sha256"]:
        raise ManifestError("file SHA-256 differs from the manifest")
    info, entries = read_db(data)
    expected = {
        "integrity": info.integrity.hex(), "entries": info.entry_count, "families": info.family_count,
        "source": info.source, "sample": info.sample, "generated_at": iso_time(info.generated_at),
        "format_version": info.format_version,
    }
    for name, value in expected.items():
        if manifest[name] != value:
            raise ManifestError(f"{name} differs between manifest and file")
    return info, entries


def write_outputs(out_dir: Path, data: bytes, manifest: dict[str, Any],
                  extra_files: dict[str, bytes] | None = None) -> None:
    """Writes the extra files (licence texts) and the .bin file, then the
    manifest, each atomically. A reader that sees the new manifest therefore
    also finds the new file."""
    out_dir.mkdir(parents=True, exist_ok=True)
    for name, content in (extra_files or {}).items():
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", name) or name in (MANIFEST_FILE, manifest["file"]):
            raise ManifestError(f"extra file name not allowed: {name!r}")
        _atomic_write(out_dir / name, content)
    _atomic_write(out_dir / manifest["file"], data)
    text = json.dumps(manifest, indent=2, ensure_ascii=True) + "\n"
    _atomic_write(out_dir / MANIFEST_FILE, text.encode("ascii"))


def read_outputs(out_dir: Path) -> tuple[dict[str, Any], bytes]:
    manifest = validate_manifest(json.loads((out_dir / MANIFEST_FILE).read_text(encoding="utf-8")))
    return manifest, (out_dir / manifest["file"]).read_bytes()


def _atomic_write(path: Path, data: bytes) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)
