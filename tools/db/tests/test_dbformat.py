from __future__ import annotations

import hashlib
import random
import struct
import unittest

from xqdb.dbformat import (FLAG_SAMPLE, HEADER_SIZE, UNKNOWN, DbFormatError, Entry, _seal, file_size,
                           read_db, write_db)

from .support import digest, load_golden


def entries_from_golden(doc: dict) -> list[Entry]:
    return [Entry(bytes.fromhex(e["digest"]), e["family"], e["first_seen_day"]) for e in doc["entries"]]


def reseal(data: bytearray) -> bytes:
    data[64:96] = _seal(data)
    return bytes(data)


def small_db(**kwargs: object) -> bytes:
    entries = [Entry(digest("a"), "Alpha", 100), Entry(digest("b"), "Beta", None), Entry(digest("c"), None, 5)]
    return write_db(entries, source=str(kwargs.get("source", "Test")), generated_at=1_700_000_000,
                    sample=bool(kwargs.get("sample", False)))


class WriteReadTest(unittest.TestCase):
    def test_round_trip(self) -> None:
        rng = random.Random(7)
        entries = [Entry(rng.randbytes(32), rng.choice([None, "A", "Bb", "Ccc", "Троян"]),
                         rng.choice([None, 0, 1, 19723, UNKNOWN - 1])) for _ in range(500)]
        data = write_db(entries, source="RoundTrip", generated_at=123, sample=True)
        info, back = read_db(data)
        self.assertEqual(sorted(entries, key=lambda e: e.digest), back)
        self.assertEqual((info.entry_count, info.generated_at, info.source, info.sample), (500, 123, "RoundTrip", True))
        self.assertEqual(len(data), file_size(500, {e.family.encode() for e in entries if e.family}))

    def test_canonical_order_independent_of_input_order(self) -> None:
        doc = load_golden()
        entries = entries_from_golden(doc)
        first = write_db(entries, source=doc["source"], generated_at=doc["generated_at"], sample=doc["sample"])
        shuffled = entries[:]
        random.Random(1).shuffle(shuffled)
        second = write_db(shuffled, source=doc["source"], generated_at=doc["generated_at"], sample=doc["sample"])
        self.assertEqual(first, second)

    def test_golden_bytes(self) -> None:
        """testdata/db-v1-golden.json: the TypeScript writer and the C++ loader
        are checked against the same expected bytes."""
        doc = load_golden()
        data = write_db(entries_from_golden(doc), source=doc["source"], generated_at=doc["generated_at"],
                        sample=doc["sample"])
        expected = doc["expected"]
        self.assertEqual(len(data), expected["bytes"])
        self.assertEqual(hashlib.sha256(data).hexdigest(), expected["sha256"])
        self.assertEqual(data[64:96].hex(), expected["integrity"])
        info, back = read_db(data)
        self.assertEqual(info.family_count, len(expected["families"]))
        self.assertEqual(sorted({e.family for e in back if e.family}, key=lambda s: s.encode()),
                         expected["families"])

    def test_header_layout(self) -> None:
        data = small_db(sample=True)
        self.assertEqual(data[:8], b"XQSIGDB\x00")
        version, flags, n, f, s = struct.unpack_from("<HHIII", data, 8)
        self.assertEqual((version, flags, n, f, s), (1, FLAG_SAMPLE, 3, 2, len("Alpha") + len("Beta")))
        self.assertEqual(struct.unpack_from("<Q", data, 24)[0], 1_700_000_000)
        self.assertEqual(data[32:64], b"Test" + b"\x00" * 28)
        self.assertEqual(data[64:96], hashlib.sha256(data[:64] + data[96:]).digest())

    def test_empty_database_is_valid(self) -> None:
        data = write_db([], source="Empty", generated_at=0, sample=False)
        self.assertEqual(len(data), HEADER_SIZE + 4)
        info, back = read_db(data)
        self.assertEqual((info.entry_count, back), (0, []))


class WriterRejectsTest(unittest.TestCase):
    def check(self, code: str, entries: list[Entry], **kw: object) -> None:
        with self.assertRaises(DbFormatError) as ctx:
            write_db(entries, source=str(kw.get("source", "S")), generated_at=int(kw.get("generated_at", 0)),  # type: ignore[call-overload]
                     sample=False)
        self.assertEqual(ctx.exception.code, code)

    def test_rejects(self) -> None:
        d = digest("x")
        self.check("not_sorted", [Entry(d), Entry(d)])
        self.check("bad_entry", [Entry(b"\x00" * 31)])
        self.check("bad_record", [Entry(d, None, UNKNOWN)])
        self.check("bad_record", [Entry(d, None, -1)])
        self.check("bad_family_name", [Entry(d, "")])
        self.check("bad_family_name", [Entry(d, "a‮b")])
        self.check("bad_family_name", [Entry(d, "x" * 65)])
        self.check("bad_source", [Entry(d)], source="")
        self.check("bad_source", [Entry(d)], source="x" * 33)
        self.check("bad_source", [Entry(d)], source="tab\there")
        self.check("bad_source", [Entry(d)], source="Bazaar✓")
        self.check("bad_header", [Entry(d)], generated_at=-1)


class ReaderRejectsTest(unittest.TestCase):
    """Every DbError the C++ loader can return, in the same situations."""

    def code(self, data: bytes) -> str:
        with self.assertRaises(DbFormatError) as ctx:
            read_db(data)
        return ctx.exception.code

    def mutated(self, offset: int, value: bytes, *, seal: bool = True) -> bytes:
        data = bytearray(small_db())
        data[offset:offset + len(value)] = value
        return reseal(data) if seal else bytes(data)

    def test_header_errors(self) -> None:
        self.assertEqual(self.code(small_db()[:95]), "too_small")
        self.assertEqual(self.code(self.mutated(0, b"XQSIGDB\x01")), "bad_magic")
        self.assertEqual(self.code(self.mutated(8, struct.pack("<H", 2))), "unsupported_version")
        self.assertEqual(self.code(self.mutated(10, struct.pack("<H", 2))), "unknown_flags")
        self.assertEqual(self.code(self.mutated(32, b"\x00")), "bad_source")          # empty
        self.assertEqual(self.code(self.mutated(40, b"X")), "bad_source")             # byte after NUL
        self.assertEqual(self.code(self.mutated(33, b"\x7f")), "bad_source")          # not printable
        self.assertEqual(self.code(self.mutated(12, struct.pack("<I", 0xFFFFFFFF))), "too_many_entries")
        self.assertEqual(self.code(self.mutated(16, struct.pack("<I", 0x10000))), "too_many_families")
        self.assertEqual(self.code(self.mutated(20, struct.pack("<I", 129))), "bad_string_table")  # > 64 * f
        self.assertEqual(self.code(self.mutated(12, struct.pack("<I", 4))), "size_mismatch")
        self.assertEqual(self.code(small_db() + b"\x00"), "size_mismatch")

    def test_integrity(self) -> None:
        for offset in (0x18, 100, -1):
            data = bytearray(small_db())
            data[offset] ^= 0x01
            self.assertEqual(self.code(bytes(data)), "integrity_mismatch", offset)
        data = bytearray(small_db())
        data[70] ^= 0x01  # the seal itself
        self.assertEqual(self.code(bytes(data)), "integrity_mismatch")

    def test_body_errors(self) -> None:
        data = bytearray(small_db())
        first, second = bytes(data[96:128]), bytes(data[128:160])
        data[96:128], data[128:160] = second, first
        self.assertEqual(self.code(reseal(data)), "not_sorted")
        data = bytearray(small_db())
        data[128:160] = data[96:128]
        self.assertEqual(self.code(reseal(data)), "not_sorted")  # duplicate
        records = 96 + 32 * 3
        self.assertEqual(self.code(self.mutated(records, struct.pack("<H", 2))), "bad_record")
        offsets = records + 4 * 3
        self.assertEqual(self.code(self.mutated(offsets, struct.pack("<I", 1))), "bad_string_table")   # first != 0
        self.assertEqual(self.code(self.mutated(offsets + 8, struct.pack("<I", 8))), "bad_string_table")  # last != s
        self.assertEqual(self.code(self.mutated(offsets + 4, struct.pack("<I", 0))), "bad_family_name")  # empty
        self.assertEqual(self.code(self.mutated(offsets + 4, struct.pack("<I", 10))), "bad_string_table")  # > s
        blob = offsets + 4 * 3
        self.assertEqual(self.code(self.mutated(blob, b"\xc3")), "bad_family_name")       # truncated UTF-8
        self.assertEqual(self.code(self.mutated(blob, b"\xc0\xaf")), "bad_family_name")   # overlong
        self.assertEqual(self.code(self.mutated(blob, b"\x1b")), "bad_family_name")       # control

    def test_decreasing_offsets(self) -> None:
        entries = [Entry(digest("a"), "Aa"), Entry(digest("b"), "Bb"), Entry(digest("c"), "Cc")]
        data = bytearray(write_db(entries, source="S", generated_at=0, sample=False))
        offsets = 96 + 36 * 3
        struct.pack_into("<III", data, offsets + 4, 4, 2, 6)  # 0, 4, 2, 6: name 1 = [4, 2)
        self.assertEqual(self.code(reseal(data)), "bad_string_table")

    def test_long_name_in_file(self) -> None:
        # 65-byte name: the writer refuses it, so build it by hand.
        entries = [Entry(digest("a"), "A"), Entry(digest("b"), "x" * 64)]
        data = bytearray(write_db(entries, source="S", generated_at=0, sample=False))
        data[-1:] = b"xx"
        struct.pack_into("<I", data, 20, 66)
        struct.pack_into("<I", data, 96 + 36 * 2 + 8, 66)
        self.assertEqual(self.code(reseal(data)), "bad_family_name")


if __name__ == "__main__":
    unittest.main()
