"""Size budget: keep the database small enough to download quickly.

The budget is measured on the raw file size. SHA-256 digests look like
random bytes, so gzip saves almost nothing on them (3-6 % on whole files
measured in docs/db-pipeline.md, all of it from the records), and GitHub
Pages may serve a .bin file uncompressed anyway. The raw size is therefore what a visitor downloads,
in the worst case.

When everything does not fit, the newest entries are kept: a "time window"
of the last N days of first-seen dates, counted back from the newest date
in the data. Entries with an unknown date cannot be placed in a window and
are dropped when a window is applied.
"""

from __future__ import annotations

from bisect import bisect_left
from dataclasses import dataclass
from typing import Sequence

from .dbformat import Entry, file_size

MB = 1_000_000  # decimal megabytes: the smaller unit, so the budget is never exceeded
DEFAULT_BUDGET_BYTES = 15 * MB
WINDOW_CANDIDATES = (7, 30, 90, 180, 365, 730)


class BudgetError(ValueError):
    pass


def db_size(entries: Sequence[Entry]) -> int:
    """Exact size in bytes of the file write_db() produces for `entries`."""
    names = {e.family.encode("utf-8") for e in entries if e.family is not None}
    return file_size(len(entries), names)


@dataclass(frozen=True)
class WindowOption:
    days: int | None       # None: no window (everything)
    first_day: int | None  # oldest first-seen day kept
    entries: int
    bytes: int
    fits: bool

    def as_dict(self) -> dict[str, object]:
        return {"days": self.days, "first_day": self.first_day, "entries": self.entries,
                "bytes": self.bytes, "fits": self.fits}


@dataclass(frozen=True)
class Selection:
    entries: list[Entry]
    window_days: int | None   # None: no window applied
    first_day: int | None     # oldest first-seen day kept when a window applies
    last_day: int | None      # newest first-seen day in the input
    dropped: int
    bytes: int
    options: list[WindowOption]


class _Dated:
    """Entries with a known date, sorted by date, for fast window queries."""

    def __init__(self, entries: Sequence[Entry]) -> None:
        self.rows = sorted((e for e in entries if e.first_seen_day is not None),
                           key=lambda e: (e.first_seen_day, e.digest))
        self.days = [e.first_seen_day for e in self.rows]
        self.last_day: int | None = self.days[-1] if self.days else None

    def window(self, days: int) -> tuple[int, list[Entry]]:
        assert self.last_day is not None and days >= 1
        first_day = self.last_day - days + 1
        return first_day, self.rows[bisect_left(self.days, first_day):]  # type: ignore[arg-type]


def window_options(entries: Sequence[Entry], budget_bytes: int,
                   candidates: Sequence[int] = WINDOW_CANDIDATES) -> list[WindowOption]:
    dated = _Dated(entries)
    total = db_size(entries)
    options = [WindowOption(None, None, len(entries), total, total <= budget_bytes)]
    if dated.last_day is None:
        return options
    for days in candidates:
        first_day, rows = dated.window(days)
        size = db_size(rows)
        options.append(WindowOption(days, first_day, len(rows), size, size <= budget_bytes))
    return options


def largest_window(entries: Sequence[Entry], budget_bytes: int) -> int | None:
    """The largest N such that the last N days fit the budget, or None if
    not even one day fits. Size grows with N, so a binary search works."""
    dated = _Dated(entries)
    if dated.last_day is None:
        return None
    span = dated.last_day - dated.days[0] + 1
    lo, hi = 0, span  # invariant: lo fits (0 = nothing), hi may not
    if db_size(dated.window(span)[1]) <= budget_bytes:
        return span
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if db_size(dated.window(mid)[1]) <= budget_bytes:
            lo = mid
        else:
            hi = mid
    return lo or None


def select(entries: Sequence[Entry], *, budget_bytes: int = DEFAULT_BUDGET_BYTES,
           window_days: int | None = None, auto_window: bool = True) -> Selection:
    """Entries to publish.

    * window_days given: exactly that window; error if it does not fit.
    * otherwise everything if it fits; else the largest window that fits
      (auto_window) or an error listing the options.
    """
    if budget_bytes < file_size(0, []):
        raise BudgetError("budget is smaller than an empty database")
    options = window_options(entries, budget_bytes)
    dated = _Dated(entries)
    rows: list[Entry]

    if window_days is not None:
        if window_days < 1:
            raise BudgetError("window_days must be at least 1")
        if dated.last_day is None:
            raise BudgetError("no entry has a first-seen date: a time window cannot be applied")
        first_day, rows = dated.window(window_days)
        size = db_size(rows)
        if size > budget_bytes:
            raise BudgetError(f"a {window_days}-day window is {size} bytes, over the {budget_bytes}-byte budget")
        return Selection(list(rows), window_days, first_day, dated.last_day,
                         len(entries) - len(rows), size, options)

    total = db_size(entries)
    if total <= budget_bytes:
        return Selection(list(entries), None, None, dated.last_day, 0, total, options)
    if not auto_window:
        raise BudgetError(f"{len(entries)} entries are {total} bytes, over the {budget_bytes}-byte budget; "
                          "choose a time window")
    days = largest_window(entries, budget_bytes)
    if days is None:
        raise BudgetError("not even one day of entries fits the budget")
    first_day, rows = dated.window(days)
    size = db_size(rows)
    return Selection(list(rows), days, first_day, dated.last_day, len(entries) - len(rows), size, options)
