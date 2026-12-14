#!/usr/bin/env python3
"""Entry point for the signature database builder (package xqdb next to it).

Run from the repository root, in isolated mode so that nothing from the
current directory or the environment is imported:

    python3 -I tools/db/build_db.py sample
    python3 -I tools/db/build_db.py --help

Standard library only.
"""

import sys
from pathlib import Path

if sys.version_info < (3, 10):
    sys.exit("build_db.py needs Python 3.10 or newer")

sys.path.insert(0, str(Path(__file__).resolve().parent))

from xqdb.cli import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
