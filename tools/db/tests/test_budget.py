from __future__ import annotations

import random
import unittest

from xqdb import budget
from xqdb.dbformat import Entry, write_db

from .support import digest


def dated_entries(days: int, per_day: int, seed: int = 1) -> list[Entry]:
    rng = random.Random(seed)
    out = []
    for day in range(days):
        for j in range(per_day):
            out.append(Entry(rng.randbytes(32), rng.choice([None, "Fam%d" % (day % 5)]), 20_000 + day))
    return out


class SizeTest(unittest.TestCase):
    def test_db_size_is_exact(self) -> None:
        for entries in ([], dated_entries(3, 4), dated_entries(10, 7, seed=2)):
            self.assertEqual(budget.db_size(entries),
                             len(write_db(entries, source="S", generated_at=0, sample=False)))


class SelectTest(unittest.TestCase):
    def test_everything_fits(self) -> None:
        entries = dated_entries(10, 10)
        chosen = budget.select(entries, budget_bytes=10**6)
        self.assertEqual((len(chosen.entries), chosen.window_days, chosen.dropped), (100, None, 0))

    def test_auto_window_is_the_largest_that_fits(self) -> None:
        entries = dated_entries(100, 10) + [Entry(digest("undated"), None, None)]
        limit = budget.db_size(entries) // 3
        chosen = budget.select(entries, budget_bytes=limit)
        assert chosen.window_days is not None and chosen.first_day is not None
        self.assertLessEqual(chosen.bytes, limit)
        self.assertEqual(chosen.bytes, budget.db_size(chosen.entries))
        self.assertTrue(all(e.first_seen_day is not None and e.first_seen_day >= chosen.first_day
                            for e in chosen.entries))
        self.assertEqual(chosen.last_day, 20_099)
        self.assertEqual(chosen.first_day, chosen.last_day - chosen.window_days + 1)
        # One more day would not fit.
        bigger = [e for e in entries if e.first_seen_day is not None and e.first_seen_day >= chosen.first_day - 1]
        self.assertGreater(budget.db_size(bigger), limit)
        self.assertEqual(chosen.dropped, len(entries) - len(chosen.entries))

    def test_explicit_window(self) -> None:
        entries = dated_entries(30, 3) + [Entry(digest("undated"), "X", None)]
        chosen = budget.select(entries, budget_bytes=10**6, window_days=7)
        self.assertEqual(len(chosen.entries), 21)
        self.assertEqual(chosen.first_day, 20_029 - 6)
        self.assertNotIn(digest("undated"), {e.digest for e in chosen.entries})

    def test_explicit_window_over_budget(self) -> None:
        entries = dated_entries(30, 30)
        with self.assertRaises(budget.BudgetError):
            budget.select(entries, budget_bytes=2000, window_days=30)

    def test_no_dates_over_budget(self) -> None:
        entries = [Entry(digest(str(i))) for i in range(100)]
        with self.assertRaises(budget.BudgetError):
            budget.select(entries, budget_bytes=1000)
        with self.assertRaises(budget.BudgetError):
            budget.select(entries, budget_bytes=10**6, window_days=3)

    def test_auto_window_can_be_disabled(self) -> None:
        with self.assertRaises(budget.BudgetError):
            budget.select(dated_entries(10, 10), budget_bytes=1000, auto_window=False)

    def test_single_day_too_big(self) -> None:
        with self.assertRaises(budget.BudgetError):
            budget.select(dated_entries(2, 50), budget_bytes=500)

    def test_bad_arguments(self) -> None:
        with self.assertRaises(budget.BudgetError):
            budget.select([], budget_bytes=10)
        with self.assertRaises(budget.BudgetError):
            budget.select(dated_entries(2, 2), budget_bytes=10**6, window_days=0)

    def test_options_report(self) -> None:
        entries = dated_entries(400, 2)
        limit = budget.db_size(entries) // 2
        options = budget.window_options(entries, limit)
        self.assertEqual([o.days for o in options], [None, *budget.WINDOW_CANDIDATES])
        everything = options[0]
        self.assertEqual((everything.entries, everything.fits), (800, False))
        by_days = {o.days: o for o in options}
        self.assertEqual(by_days[7].entries, 14)
        self.assertTrue(by_days[7].fits)
        self.assertFalse(by_days[365].fits)
        self.assertEqual(by_days[730].entries, 800)


if __name__ == "__main__":
    unittest.main()
