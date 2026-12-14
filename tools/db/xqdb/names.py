"""Family names: the same safety rules as the C++ loader (signature_db.cpp).

A name is shown to visitors, so it must not be able to fake other text:
no control characters and no invisible or direction-changing characters
(U+202E "right-to-left override" can make "exe.txt" display as "txt.exe").
Names that break a rule are not repaired; the entry keeps its digest and
gets "unknown family" instead.
"""

from __future__ import annotations

MAX_NAME_BYTES = 64

_UNSAFE_RANGES = (
    (0x0000, 0x001F),  # C0 controls
    (0x007F, 0x009F),  # DEL and C1 controls
    (0x200B, 0x200F),  # zero-width characters, LRM/RLM
    (0x202A, 0x202E),  # bidi embeddings and overrides
    (0x2066, 0x2069),  # bidi isolates
    (0xFEFF, 0xFEFF),  # zero-width no-break space / BOM
)


def is_unsafe_code_point(cp: int) -> bool:
    return any(lo <= cp <= hi for lo, hi in _UNSAFE_RANGES)


def is_valid_name(name: str) -> bool:
    """True if the C++ loader would accept this family name."""
    if not name:
        return False
    try:
        encoded = name.encode("utf-8")  # fails for lone surrogates
    except UnicodeEncodeError:
        return False
    if len(encoded) > MAX_NAME_BYTES:
        return False
    return not any(is_unsafe_code_point(ord(ch)) for ch in name)


def clean_name(raw: str | None) -> str | None:
    """A displayable family name, or None for "unknown".

    Surrounding spaces are trimmed and over-long names are cut at a
    character boundary. Names with unsafe characters, U+FFFD (a decoding
    error upstream) or placeholder values become None.
    """
    if raw is None:
        return None
    name = raw.strip()
    if name.lower() in ("", "n/a", "na", "none", "null", "unknown", "-"):
        return None
    if "�" in name:
        return None
    encoded = name.encode("utf-8", errors="strict") if _encodable(name) else None
    if encoded is None:
        return None
    if len(encoded) > MAX_NAME_BYTES:
        name = encoded[:MAX_NAME_BYTES].decode("utf-8", errors="ignore").rstrip()
    return name if is_valid_name(name) else None


def _encodable(name: str) -> bool:
    try:
        name.encode("utf-8")
    except UnicodeEncodeError:
        return False
    return True
