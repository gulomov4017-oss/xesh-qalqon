"""EMBER2024 (Joyce et al., 2025): read the dataset's JSONL metadata files.

EMBER2024 is published under the Apache License 2.0 (dataset card on
Hugging Face, `license: apache-2.0`). It is a fixed snapshot: files first
seen on VirusTotal from 2023-09-24 to 2024-12-14. Each JSON line describes
one file; this reader keeps only files labelled malicious (`label == 1`)
and only the fields the database stores:

* `sha256`                 the file hash
* `family`                 ClarAVy family name, may be null
* `first_submission_date`  Unix seconds of the first VirusTotal submission

Nothing is downloaded here: the files are read from the paths given (a
.jsonl file or a .zip of .jsonl files, as the dataset distributes them).
Whether to use this source for the public site is the maintainer's
decision (docs/db-pipeline.md, "Sources").
"""

from __future__ import annotations

import json
import re
import zipfile
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, Iterable, Iterator

from ..dbformat import UNKNOWN, Entry
from ..names import clean_name

SOURCE = "EMBER2024"
ATTRIBUTION_TEXT = "Malware hash data: EMBER2024 dataset (Joyce et al., 2025), Apache License 2.0"
ATTRIBUTION_URL = "https://github.com/FutureComputing4AI/EMBER2024"

MAX_LINE_BYTES = 16 << 20  # EMBER lines carry feature vectors: large but bounded
_HEX64 = re.compile(r"^[0-9a-fA-F]{64}$")


class EmberError(ValueError):
    pass


@dataclass
class EmberStats:
    lines: int = 0
    malicious: int = 0
    entries: int = 0
    skipped_benign: int = 0
    invalid: int = 0
    duplicates: int = 0
    families: set[str] = field(default_factory=set)

    def as_dict(self) -> dict[str, int]:
        return {"lines": self.lines, "malicious": self.malicious, "entries": self.entries,
                "skipped_benign": self.skipped_benign, "invalid": self.invalid,
                "duplicates": self.duplicates, "families": len(self.families)}


def _unix_to_day(value: object) -> int | None:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    day = int(value) // 86_400
    return day if 0 <= day < UNKNOWN else None


def _lines_of(path: Path) -> Iterator[bytes]:
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as archive:
            for member in sorted(archive.infolist(), key=lambda m: m.filename):
                if member.is_dir() or not member.filename.endswith(".jsonl"):
                    continue
                with archive.open(member) as raw:
                    yield from _bounded_lines(raw)
    else:
        with path.open("rb") as raw:
            yield from _bounded_lines(raw)


def _bounded_lines(raw: IO[bytes]) -> Iterator[bytes]:
    while True:
        line = raw.readline(MAX_LINE_BYTES + 1)
        if not line:
            return
        if len(line) > MAX_LINE_BYTES:
            raise EmberError(f"line longer than {MAX_LINE_BYTES} bytes")
        yield line


def parse_lines(lines: Iterable[bytes], stats: EmberStats | None = None,
                merged: dict[bytes, Entry] | None = None) -> dict[bytes, Entry]:
    st = stats if stats is not None else EmberStats()
    out: dict[bytes, Entry] = {} if merged is None else merged
    for line in lines:
        if not line.strip():
            continue
        st.lines += 1
        try:
            record = json.loads(line)
        except (ValueError, UnicodeDecodeError):
            st.invalid += 1
            continue
        if not isinstance(record, dict):
            st.invalid += 1
            continue
        if record.get("label") != 1:
            st.skipped_benign += 1
            continue
        st.malicious += 1
        sha = record.get("sha256")
        if not isinstance(sha, str) or not _HEX64.fullmatch(sha):
            st.invalid += 1
            continue
        digest = bytes.fromhex(sha)
        family_raw = record.get("family")
        family = clean_name(family_raw) if isinstance(family_raw, str) else None
        day = _unix_to_day(record.get("first_submission_date"))
        old = out.get(digest)
        if old is not None:
            st.duplicates += 1
            if old.first_seen_day is not None and (day is None or old.first_seen_day <= day):
                day = old.first_seen_day
            family = old.family if old.family is not None else family
        out[digest] = Entry(digest, family, day)
    return out


def read_paths(paths: Iterable[Path], stats: EmberStats | None = None) -> list[Entry]:
    st = stats if stats is not None else EmberStats()
    merged: dict[bytes, Entry] = {}
    for path in paths:
        parse_lines(_lines_of(path), st, merged)
    if st.lines and st.invalid > 0.01 * st.lines:
        raise EmberError(f"{st.invalid} of {st.lines} lines could not be read: not EMBER2024 metadata?")
    entries = list(merged.values())
    st.entries = len(entries)
    st.families = {e.family for e in entries if e.family is not None}
    return entries
