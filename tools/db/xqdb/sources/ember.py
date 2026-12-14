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

import datetime as _dt
import hashlib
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

# The dataset is a fixed snapshot: files first seen on VirusTotal up to this
# day. The site says so (manifest `snapshot_until`).
SNAPSHOT_UNTIL = "2024-12-14"
SNAPSHOT_UNTIL_DAY = (_dt.date.fromisoformat(SNAPSHOT_UNTIL) - _dt.date(1970, 1, 1)).days

# Apache License 2.0 §4(a): recipients get a copy of the licence. Copied
# verbatim from https://github.com/FutureComputing4AI/EMBER2024 (LICENSE).
LICENSE_FILE = Path(__file__).resolve().parents[4] / "licenses" / "EMBER2024-LICENSE.txt"
NOTICE_NAME = "NOTICE.txt"

# Size and SHA-256 of every file of the dataset, as Hugging Face publishes
# them (Git LFS object ids, read 2026-12-14 from
# https://huggingface.co/api/datasets/joyce8/EMBER2024/tree/main). An input
# with one of these names must match exactly: an interrupted download or a
# changed file stops the build instead of silently losing entries.
PUBLISHED_FILES: dict[str, tuple[int, str]] = {
    "APK_test.zip": (177491965, "caadda48f332dd2dae425c7e33d04aa66f28286431c9e4cfed23409fe06385cc"),
    "APK_train.zip": (783638534, "aa9e0b026efd65d916fa3e9f81aaadcf5519e721311d2e7959226721a56d0041"),
    "Dot_Net_test.zip": (220481493, "b74c4181dbd77565fce16ba47c8ab0f7c7044ae6d880d859ec2c27365dea6299"),
    "Dot_Net_train.zip": (937108923, "b9f6e90ab75293a7ceb9339700586dd033a03d19766282755ee31dfa0836e625"),
    "ELF_test.zip": (16763975, "c86fa72164d7ac5d47ac4798d27b65978402f39f8cad0b2186b01ba55d528bfe"),
    "ELF_train.zip": (69249829, "dd22c65c1a4b6b1c0680717814c74c1569256cf4ef6e7629c1b2b94b8e11afe3"),
    "PDF_test.zip": (28833740, "953742edb8bbe1f729f32b546c142f8600811a16652822473222e48fc9e826dc"),
    "PDF_train.zip": (122602464, "83a52378e9e5ea2478832443ff449ecba85050bbda111df074b633f822c8a2de"),
    "Win32_test.zip": (2593425203, "c05f6562dee3ace4195087be918eb00181e33bc31464c671fb5ba00c9dd5dfdb"),
    "Win32_train.zip": (12321281336, "6cf9dea847960115f65d405d38b6b09d38c87225c8288dafedf00fed2512b1d4"),
    "Win64_test.zip": (1176459716, "52a5a05c1bfa5bb021bb8b44c2e0afcf8983dfa1c6c0a9d76db393e5c682ce10"),
    "Win64_train.zip": (5853142901, "7b050100ce7bd87149bbfca442de3e02d4bf97d51251566caec2581eebe799fd"),
    "challenge.zip": (32144161, "dd215997b10596e4397d2b305d54afe9678e91e3051918262f0172b36e40baf1"),
}

LICENSE_NAME = "LICENSE-EMBER2024.txt"

# For the release notes (xqdb/release.py). Which dataset files were read is
# in NOTICE.txt, with their SHA-256, so it is not repeated here.
RELEASE_SUMMARY = (
    "- Source: EMBER2024, a benchmark dataset of Windows (32-bit, 64-bit, .NET), Android, "
    "Linux and PDF files first seen on VirusTotal from 2023-09-24 to 2024-12-14, each "
    "labelled benign or malicious.",
    "- Only files labelled malicious are listed: their SHA-256, family name (when the "
    "dataset has one) and the day they were first seen.",
    f"- The dataset files that were read, with their SHA-256, are listed in {NOTICE_NAME} below.",
)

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


def file_sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as raw:
        for chunk in iter(lambda: raw.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def notice_text(inputs: list[tuple[str, int, str]], stats: EmberStats, eicar_added: bool) -> str:
    """NOTICE.txt published next to a database built from EMBER2024.

    Apache License 2.0 §4(b)/(c): say what was changed and keep the
    attribution. `inputs` = (file name, size, SHA-256) of every file read,
    so anyone can check which part of the dataset was used."""
    lines = [
        "XeshQalqon signature database (signatures.bin)",
        "",
        "This database contains data derived from EMBER2024, licensed under the",
        f"Apache License, Version 2.0 (copy: {LICENSE_NAME}).",
        "  https://github.com/FutureComputing4AI/EMBER2024",
        "  https://huggingface.co/datasets/joyce8/EMBER2024",
        "",
        "  Robert J. Joyce, Gideon Miller, Phil Roth, Richard Zak, Elliott",
        "  Zaresky-Williams, Hyrum Anderson, Edward Raff, James Holt.",
        "  EMBER2024 - A Benchmark Dataset for Holistic Evaluation of Malware",
        "  Classifiers. Proceedings of the 31st ACM SIGKDD Conference on Knowledge",
        "  Discovery and Data Mining, 2025.",
        "",
        f"Static snapshot: files first seen on VirusTotal up to {SNAPSHOT_UNTIL}.",
        "Newer malware is not in this database.",
        "",
        "Changes made to the data:",
        "  - only records labelled malicious (label = 1) were used;",
        "  - of each record only the SHA-256, the family name and the day of the",
        "    first VirusTotal submission were kept;",
        "  - records were deduplicated and re-encoded in the XeshQalqon format;",
        "  - family names that are empty or could spoof text on screen were",
        "    replaced by \"unknown\"" + (";" if eicar_added else "."),
    ]
    if eicar_added:
        lines += [
            "  - one entry that is not from EMBER2024 was added: the SHA-256 of the",
            "    EICAR antivirus test file (family \"EICAR-Test-File\"), for the",
            "    site's self-test.",
        ]
    lines += ["", f"Files read ({stats.entries} malicious files, {len(stats.families)} families):"]
    lines += [f"  {name}  {size} bytes  sha256 {digest}" for name, size, digest in inputs]
    return "\n".join(lines) + "\n"


def check_published(name: str, size: int, digest: str) -> None:
    """Raises EmberError if `name` is a dataset file name and the file is not
    exactly the published one. Other names (local test files) pass."""
    expected = PUBLISHED_FILES.get(name)
    if expected is None:
        return
    want_size, want_digest = expected
    if size != want_size:
        raise EmberError(f"{name}: {size} bytes, the published file has {want_size} "
                         "(incomplete download? resume it with curl -C -)")
    if digest != want_digest:
        raise EmberError(f"{name}: SHA-256 differs from the published file")
