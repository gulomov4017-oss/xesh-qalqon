"""signatures.bin format version 1 (docs/db-format.md): writer and reader.

This is the third independent implementation of the format (after the C++
loader/test writer and the TypeScript test writer). The reader repeats the
C++ loader's checks in the same order so that a file is verified twice, by
two different programs, before it is ever published.
"""

from __future__ import annotations

import hashlib
import struct
from dataclasses import dataclass
from typing import Iterable

from .names import is_valid_name

MAGIC = b"XQSIGDB\x00"
VERSION = 1
FLAG_SAMPLE = 0x0001
KNOWN_FLAGS = FLAG_SAMPLE
HEADER_SIZE = 96
SOURCE_SIZE = 32
RECORD_SIZE = 4
UNKNOWN = 0xFFFF
MAX_FAMILIES = 0xFFFF
MAX_ENTRIES = 0xFFFFFFFE
MAX_FAMILY_NAME_BYTES = 64


class DbFormatError(ValueError):
    """A file or an entry list that does not follow the format.

    `code` uses the C++ loader's names (DbError, to_string()).
    """

    def __init__(self, code: str, detail: str = "") -> None:
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code = code


@dataclass(frozen=True)
class Entry:
    digest: bytes                 # 32 raw bytes
    family: str | None = None     # None = unknown
    first_seen_day: int | None = None  # days since 1970-01-01 UTC, None = unknown


@dataclass(frozen=True)
class DbInfo:
    format_version: int
    flags: int
    entry_count: int
    family_count: int
    strings_size: int
    generated_at: int
    source: str
    integrity: bytes

    @property
    def sample(self) -> bool:
        return bool(self.flags & FLAG_SAMPLE)


def file_size(entry_count: int, family_names_utf8: Iterable[bytes]) -> int:
    names = list(family_names_utf8)
    return HEADER_SIZE + 36 * entry_count + 4 * (len(names) + 1) + sum(len(n) for n in names)


def _seal(data: bytes | bytearray) -> bytes:
    h = hashlib.sha256()
    h.update(data[:64])
    h.update(data[HEADER_SIZE:])
    return h.digest()


def _check_source(source: str) -> bytes:
    raw = source.encode("ascii", errors="strict") if source.isascii() else b""
    if not 1 <= len(raw) <= SOURCE_SIZE or any(not 0x20 <= b <= 0x7E for b in raw):
        raise DbFormatError("bad_source", "1-32 printable ASCII characters")
    return raw


def write_db(entries: Iterable[Entry], *, source: str, generated_at: int, sample: bool) -> bytes:
    """Canonical file for the entries: sorted by digest, families deduplicated
    and sorted byte-wise. Raises DbFormatError on invalid input (duplicate
    digests included) instead of writing a file the loader would reject."""
    rows = sorted(entries, key=lambda e: e.digest)
    if len(rows) > MAX_ENTRIES:
        raise DbFormatError("too_many_entries")
    if not 0 <= generated_at < 2**64:
        raise DbFormatError("bad_header", "generated_at out of range")
    source_raw = _check_source(source)

    names: set[bytes] = set()
    for i, row in enumerate(rows):
        if len(row.digest) != 32:
            raise DbFormatError("bad_entry", "digest must be 32 bytes")
        if i > 0 and rows[i - 1].digest == row.digest:
            raise DbFormatError("not_sorted", "duplicate digest " + row.digest.hex())
        if row.first_seen_day is not None and not 0 <= row.first_seen_day < UNKNOWN:
            raise DbFormatError("bad_record", "first_seen_day out of range")
        if row.family is not None:
            if not is_valid_name(row.family):
                raise DbFormatError("bad_family_name", repr(row.family))
            names.add(row.family.encode("utf-8"))
    families = sorted(names)
    if len(families) > MAX_FAMILIES:
        raise DbFormatError("too_many_families")
    family_id = {name: index for index, name in enumerate(families)}
    strings_size = sum(len(n) for n in families)

    out = bytearray(HEADER_SIZE)
    out[0:8] = MAGIC
    struct.pack_into("<HHIII", out, 8, VERSION, FLAG_SAMPLE if sample else 0, len(rows), len(families), strings_size)
    struct.pack_into("<Q", out, 24, generated_at)
    out[32:32 + len(source_raw)] = source_raw

    out += b"".join(row.digest for row in rows)
    records = bytearray(RECORD_SIZE * len(rows))
    for i, row in enumerate(rows):
        fid = UNKNOWN if row.family is None else family_id[row.family.encode("utf-8")]
        day = UNKNOWN if row.first_seen_day is None else row.first_seen_day
        struct.pack_into("<HH", records, RECORD_SIZE * i, fid, day)
    out += records
    offset = 0
    out += struct.pack("<I", 0)
    for name in families:
        offset += len(name)
        out += struct.pack("<I", offset)
    out += b"".join(families)

    assert len(out) == file_size(len(rows), families)
    out[64:96] = _seal(out)
    return bytes(out)


def _is_safe_utf8(raw: bytes) -> bool:
    try:
        text = raw.decode("utf-8", errors="strict")  # rejects overlongs, surrogates, > U+10FFFF
    except UnicodeDecodeError:
        return False
    return is_valid_name(text)


def read_db(data: bytes) -> tuple[DbInfo, list[Entry]]:
    """Validates a file exactly like the C++ loader and returns its content."""
    if len(data) < HEADER_SIZE:
        raise DbFormatError("too_small")
    if data[0:8] != MAGIC:
        raise DbFormatError("bad_magic")
    version, flags, n, f, s = struct.unpack_from("<HHIII", data, 8)
    if version != VERSION:
        raise DbFormatError("unsupported_version")
    if flags & ~KNOWN_FLAGS:
        raise DbFormatError("unknown_flags")
    source_field = data[32:64]
    source_raw = source_field.split(b"\x00", 1)[0]
    if (not 1 <= len(source_raw) <= SOURCE_SIZE
            or any(not 0x20 <= b <= 0x7E for b in source_raw)
            or any(b != 0 for b in source_field[len(source_raw):])):
        raise DbFormatError("bad_source")
    if n > MAX_ENTRIES:
        raise DbFormatError("too_many_entries")
    if f > MAX_FAMILIES:
        raise DbFormatError("too_many_families")
    if s > MAX_FAMILY_NAME_BYTES * f:
        raise DbFormatError("bad_string_table")
    if HEADER_SIZE + 36 * n + 4 * (f + 1) + s != len(data):
        raise DbFormatError("size_mismatch")
    integrity = data[64:96]
    if _seal(data) != integrity:
        raise DbFormatError("integrity_mismatch")

    digests_at = HEADER_SIZE
    records_at = digests_at + 32 * n
    offsets_at = records_at + 4 * n
    blob_at = offsets_at + 4 * (f + 1)
    digests = [data[digests_at + 32 * i: digests_at + 32 * (i + 1)] for i in range(n)]
    for i in range(1, n):
        if digests[i - 1] >= digests[i]:
            raise DbFormatError("not_sorted")
    records = [struct.unpack_from("<HH", data, records_at + 4 * i) for i in range(n)]
    for fid, _day in records:
        if fid != UNKNOWN and fid >= f:
            raise DbFormatError("bad_record")
    offsets = [struct.unpack_from("<I", data, offsets_at + 4 * k)[0] for k in range(f + 1)]
    if offsets[0] != 0 or offsets[-1] != s:
        raise DbFormatError("bad_string_table")
    names: list[str] = []
    for k in range(f):  # same interleaving as the C++ loader
        begin, end = offsets[k], offsets[k + 1]
        if end < begin or end > s:
            raise DbFormatError("bad_string_table")
        raw = data[blob_at + begin: blob_at + end]
        if not 1 <= len(raw) <= MAX_FAMILY_NAME_BYTES or not _is_safe_utf8(raw):
            raise DbFormatError("bad_family_name")
        names.append(raw.decode("utf-8"))

    (generated_at,) = struct.unpack_from("<Q", data, 24)
    info = DbInfo(version, flags, n, f, s, generated_at, source_raw.decode("ascii"), integrity)
    entries = [
        Entry(digests[i], None if fid == UNKNOWN else names[fid], None if day == UNKNOWN else day)
        for i, (fid, day) in enumerate(records)
    ]
    return info, entries
