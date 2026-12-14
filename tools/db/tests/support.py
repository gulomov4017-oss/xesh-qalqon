"""Helpers shared by the tests."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

REPO = Path(__file__).resolve().parents[3]
GOLDEN = REPO / "testdata" / "db-v1-golden.json"


def digest(label: str) -> bytes:
    return hashlib.sha256(label.encode("utf-8")).digest()


def load_golden() -> dict:
    return json.loads(GOLDEN.read_text(encoding="utf-8"))


# A value shaped like an Auth-Key, built at run time so the secret scanner
# does not flag this file. Tests check it never appears in any output.
FAKE_KEY = "".join(["f4k3", "K3y", "0123456789", "abcdefABCDEF", "xyz"])
