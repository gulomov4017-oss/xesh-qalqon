from __future__ import annotations

import unittest

from xqdb.names import MAX_NAME_BYTES, clean_name, is_unsafe_code_point, is_valid_name


class NameRulesTest(unittest.TestCase):
    """The C++ loader's rules (core/src/signature_db.cpp). test_cross_cpp.py runs
    both programs on the same files."""

    def test_ordinary_names(self) -> None:
        for name in ("Emotet", "Win32.Trojan-Agent", "Троян", "木马", "🦠", "a" * MAX_NAME_BYTES,
                     "<img src=x onerror=alert(1)>"):
            self.assertTrue(is_valid_name(name), name)

    def test_rejected_names(self) -> None:
        for name in ("", "a" * (MAX_NAME_BYTES + 1), "é" * 33, "tab\there", "nul\x00", "del\x7f",
                     "c1\x85", "rlo‮exe.txt", "zw​sp", "lri⁦x", "bom﻿",
                     "lone\ud800surrogate"):
            self.assertFalse(is_valid_name(name), repr(name))

    def test_unsafe_ranges_edges(self) -> None:
        for cp in (0x00, 0x1F, 0x7F, 0x80, 0x9F, 0x200B, 0x200F, 0x202A, 0x202E, 0x2066, 0x2069, 0xFEFF):
            self.assertTrue(is_unsafe_code_point(cp), hex(cp))
        for cp in (0x20, 0x7E, 0xA0, 0x200A, 0x2010, 0x2029, 0x202F, 0x2065, 0x206A, 0xFEFE, 0xFF00):
            self.assertFalse(is_unsafe_code_point(cp), hex(cp))


class CleanNameTest(unittest.TestCase):
    def test_placeholders_become_unknown(self) -> None:
        for raw in (None, "", "  ", "n/a", "N/A", "none", "null", "Unknown", "-", " na "):
            self.assertIsNone(clean_name(raw), repr(raw))

    def test_trims_spaces(self) -> None:
        self.assertEqual(clean_name("  AgentTesla \n"), "AgentTesla")

    def test_unsafe_names_become_unknown(self) -> None:
        self.assertIsNone(clean_name("Evil‮txt.exe"))
        self.assertIsNone(clean_name("bad\x00name"))
        self.assertIsNone(clean_name("decode�error"))

    def test_long_names_are_cut_at_a_character_boundary(self) -> None:
        cut = clean_name("é" * 40)  # 80 bytes
        self.assertEqual(cut, "é" * 32)
        cut = clean_name("a" + "木" * 30)  # 91 bytes; the first 64 are "a" + 21 whole characters
        assert cut is not None
        self.assertEqual(cut, "a" + "木" * 21)
        self.assertLessEqual(len(cut.encode("utf-8")), MAX_NAME_BYTES)
        self.assertTrue(is_valid_name(cut))

    def test_cut_never_leaves_trailing_space(self) -> None:
        cut = clean_name("a" * 63 + " b")
        self.assertEqual(cut, "a" * 63)


if __name__ == "__main__":
    unittest.main()
