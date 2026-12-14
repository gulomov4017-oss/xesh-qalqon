"""Command line: build, verify and inspect signature databases.

    build_db.py sample        [--out DIR] [--filler N]
    build_db.py malwarebazaar [--out DIR] [--cache DIR] [--dataset NAME]
                              [--budget-mb N] [--window-days N] [--max-age-hours N]
    build_db.py ember         --input FILE [--input FILE ...] [--out DIR] ...
    build_db.py verify        [--dir DIR] [--previous FILE] [--min-ratio R]
    build_db.py pin-release   --dir DIR --url URL [--pin FILE]
    build_db.py fetch-release [--pin FILE] [--out DIR]
    build_db.py check-release --dir DIR [--pin FILE]

Every build writes signatures.bin and manifest.json to --out, after reading
the new file back with the reader (dbformat.read_db), which repeats the C++
loader's checks. `verify` is the publishing gate CI runs before a database
can replace the previous one.

A static database is published as files of a GitHub release. `pin-release`
records their sizes and SHA-256 in deploy/db-release.json (committed) and
writes RELEASE_NOTES.md; `fetch-release` downloads them at deploy time and
stops on any difference; `check-release` compares a directory with the pin.

Exit codes: 0 success, 1 failure, 2 usage error, 3 MalwareBazaar key not
set (nothing was built; CI treats this as "skip").
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable, Sequence

from . import budget, dbformat, manifest, release
from .dbformat import Entry
from .sources import ember, malwarebazaar, sample

EXIT_OK, EXIT_FAIL, EXIT_USAGE, EXIT_NO_KEY = 0, 1, 2, 3
DEFAULT_OUT = Path("web/public/db")
DEFAULT_CACHE = Path(".cache/xqdb")
DEFAULT_MIN_RATIO = 0.5


def _generated_at(explicit: int | None) -> int:
    """Build time: --generated-at, else SOURCE_DATE_EPOCH (the reproducible
    builds convention), else now."""
    if explicit is not None:
        return explicit
    epoch = os.environ.get("SOURCE_DATE_EPOCH", "")
    return int(epoch) if epoch.isdigit() else int(time.time())


def build_outputs(entries: Sequence[Entry], *, source: str, sample_flag: bool, generated_at: int,
                  out_dir: Path, budget_bytes: int, window_days: int | None,
                  attribution: tuple[str, str] | None, snapshot_until: int | None = None,
                  extra_files: dict[str, bytes] | None = None) -> dict[str, Any]:
    """Budget, write, read back, write files. Returns the build report."""
    timings: dict[str, float] = {}
    t0 = time.perf_counter()
    chosen = budget.select(entries, budget_bytes=budget_bytes, window_days=window_days)
    timings["select_s"] = time.perf_counter() - t0

    t0 = time.perf_counter()
    data = dbformat.write_db(chosen.entries, source=source, generated_at=generated_at, sample=sample_flag)
    timings["write_s"] = time.perf_counter() - t0

    t0 = time.perf_counter()
    info, round_trip = dbformat.read_db(data)
    if len(round_trip) != len(chosen.entries) or set(round_trip) != set(chosen.entries):
        raise RuntimeError("read-back differs from what was written")
    timings["verify_s"] = time.perf_counter() - t0

    t0 = time.perf_counter()
    gzip_bytes = len(gzip.compress(data, compresslevel=6, mtime=0))
    timings["gzip_s"] = time.perf_counter() - t0

    doc = manifest.build_manifest(data, info, round_trip, window_days=chosen.window_days,
                                  attribution=attribution, snapshot_until=snapshot_until)
    manifest.write_outputs(out_dir, data, doc, extra_files)
    return {
        "out": str(out_dir),
        "manifest": doc,
        "bytes": len(data),
        "gzip_bytes": gzip_bytes,
        "budget_bytes": budget_bytes,
        "input_entries": len(entries),
        "dropped_by_window": chosen.dropped,
        "window_options": [o.as_dict() for o in chosen.options],
        "timings": {k: round(v, 3) for k, v in timings.items()},
    }


def _print_summary(report: dict[str, Any], out: Callable[[str], None]) -> None:
    m = report["manifest"]
    out(f"wrote {report['out']}/{m['file']}: {m['entries']} entries, {m['families']} families, "
        f"{report['bytes']} bytes ({report['gzip_bytes']} gzip), source {m['source']}"
        + (" [SAMPLE]" if m["sample"] else ""))
    if m["first_seen"]:
        out(f"first seen {m['first_seen']['from']} .. {m['first_seen']['to']}")
    if m.get("snapshot_until"):
        out(f"static snapshot: data up to {m['snapshot_until']}")
    if m["window_days"] is not None:
        out(f"time window: last {m['window_days']} days "
            f"({report['dropped_by_window']} of {report['input_entries']} entries left out)")
    over = [o for o in report["window_options"] if not o["fits"]]
    if over:
        out("size options (budget %d bytes):" % report["budget_bytes"])
        for o in report["window_options"]:
            label = "everything" if o["days"] is None else f"last {o['days']} days"
            out(f"  {label:>16}: {o['entries']:>9} entries {o['bytes']:>11} bytes "
                f"{'fits' if o['fits'] else 'over budget'}")


def _write_report(path: str | None, report: dict[str, Any]) -> None:
    if path:
        Path(path).write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")


def _cmd_sample(args: argparse.Namespace) -> int:
    entries = sample.sample_entries(args.filler)
    report = build_outputs(entries, source=sample.SOURCE, sample_flag=True,
                           generated_at=sample.GENERATED_AT if args.generated_at is None else args.generated_at,
                           out_dir=Path(args.out), budget_bytes=args.budget_bytes, window_days=None,
                           attribution=None)
    _print_summary(report, print)
    _write_report(args.report, report)
    return EXIT_OK


def _cmd_malwarebazaar(args: argparse.Namespace) -> int:
    key = malwarebazaar.auth_key_from_env()
    if key is None:
        print(f"{malwarebazaar.ENV_VAR} is not set: nothing built. Use `sample` for the sample database.",
              file=sys.stderr)
        return EXIT_NO_KEY
    dataset = malwarebazaar.DATASETS.get(args.dataset, args.dataset)
    fetched = malwarebazaar.fetch_export(dataset, key=key, cache_dir=Path(args.cache),
                                         min_interval=int(args.max_age_hours * 3600))
    print(f"{'using cached' if fetched.from_cache else 'downloaded'} {dataset}: {fetched.size} bytes, "
          f"fetched {manifest.iso_time(fetched.fetched_at)}")
    stats = malwarebazaar.ParseStats()
    t0 = time.perf_counter()
    entries = malwarebazaar.parse_export(fetched.path, stats)
    parse_s = time.perf_counter() - t0
    if not entries:
        raise malwarebazaar.SourceError("the export contains no hashes")
    report = build_outputs(entries, source=malwarebazaar.SOURCE, sample_flag=False,
                           generated_at=_generated_at(args.generated_at), out_dir=Path(args.out),
                           budget_bytes=args.budget_bytes, window_days=args.window_days,
                           attribution=(malwarebazaar.ATTRIBUTION_TEXT, malwarebazaar.ATTRIBUTION_URL))
    report["parse"] = stats.as_dict() | {"parse_s": round(parse_s, 3)}
    _print_summary(report, print)
    print("parse: " + ", ".join(f"{k} {v}" for k, v in report["parse"].items()))
    _write_report(args.report, report)
    return EXIT_OK


def _cmd_ember(args: argparse.Namespace) -> int:
    stats = ember.EmberStats()
    paths = [Path(p) for p in args.input]
    # Check the inputs first: parsing the test split takes minutes, and a
    # truncated download must not become a smaller database.
    inputs = [(p.name, p.stat().st_size, ember.file_sha256(p)) for p in paths]
    for name, size, digest in inputs:
        ember.check_published(name, size, digest)
    t0 = time.perf_counter()
    entries = ember.read_paths(paths, stats)
    parse_s = time.perf_counter() - t0
    if not entries:
        raise ember.EmberError("no malicious entries in the input")
    eicar_added = False
    if args.with_eicar:
        entries, eicar_added = sample.with_eicar(entries)
    extra = {
        ember.NOTICE_NAME: ember.notice_text(inputs, stats, eicar_added).encode("utf-8"),
        ember.LICENSE_NAME: ember.LICENSE_FILE.read_bytes(),
    }
    report = build_outputs(entries, source=ember.SOURCE, sample_flag=False,
                           generated_at=_generated_at(args.generated_at), out_dir=Path(args.out),
                           budget_bytes=args.budget_bytes, window_days=args.window_days,
                           attribution=(ember.ATTRIBUTION_TEXT, ember.ATTRIBUTION_URL),
                           snapshot_until=ember.SNAPSHOT_UNTIL_DAY, extra_files=extra)
    report["parse"] = stats.as_dict() | {"parse_s": round(parse_s, 3), "eicar_added": eicar_added}
    report["inputs"] = [{"file": n, "bytes": s, "sha256": d} for n, s, d in inputs]
    _print_summary(report, print)
    print("parse: " + ", ".join(f"{k} {v}" for k, v in report["parse"].items()))
    _write_report(args.report, report)
    return EXIT_OK


def _native_check(tool: str, path: Path, doc: dict[str, Any], expect_found: Sequence[str]) -> list[str]:
    """Second opinion from the C++ loader (core/tools/xqdbcheck.cpp): the
    code the browser runs must accept the file and agree with the manifest."""
    command = [tool, str(path)]
    for digest in expect_found:
        command += ["--expect-found", digest]
    result = subprocess.run(command, capture_output=True, text=True, timeout=600, check=False)
    try:
        native = json.loads(result.stdout)
    except ValueError:
        return [f"xqdbcheck failed (exit {result.returncode})"]
    if not native.get("ok"):
        return [f"C++ loader rejects the file: {native.get('error')}"]
    problems = [f"C++ loader and manifest differ on {name}"
                for name in ("entries", "families", "source", "sample", "integrity", "sha256", "bytes")
                if native.get(name) != doc[name]]
    problems += [f"expected digest not found: {e['digest']}" for e in native.get("expectations", []) if not e["ok"]]
    if result.returncode != 0 and not problems:
        problems.append(f"xqdbcheck exit {result.returncode}")
    return problems


def _cmd_verify(args: argparse.Namespace) -> int:
    """The publishing gate: a database that fails here is never published."""
    doc, data = manifest.read_outputs(Path(args.dir))
    info, _entries = manifest.check_pair(doc, data)
    problems = []
    if info.entry_count == 0:
        problems.append("database is empty")
    if args.require_real and info.sample:
        problems.append("database is sample data, a real one was required")
    if args.previous:
        try:
            previous = manifest.validate_manifest(json.loads(Path(args.previous).read_text(encoding="utf-8")))
        except FileNotFoundError:
            previous = None
        if previous is not None and not previous["sample"]:
            floor = int(previous["entries"] * args.min_ratio)
            if info.entry_count < floor:
                problems.append(f"{info.entry_count} entries, fewer than {args.min_ratio:.0%} of the previous "
                                f"{previous['entries']}: upstream problem suspected")
    if args.xqdbcheck:
        problems += _native_check(args.xqdbcheck, Path(args.dir) / doc["file"], doc, args.expect_found)
    summary = {"ok": not problems, "problems": problems, "entries": info.entry_count,
               "families": info.family_count, "source": info.source, "sample": info.sample,
               "bytes": len(data), "sha256": doc["sha256"], "generated_at": doc["generated_at"]}
    print(json.dumps(summary, indent=2))
    return EXIT_OK if not problems else EXIT_FAIL


def _cmd_pin_release(args: argparse.Namespace) -> int:
    directory = Path(args.dir)
    prepared = release.pin_directory(directory, args.url)
    notice_path = directory / ember.NOTICE_NAME
    notice = notice_path.read_text(encoding="utf-8") if notice_path.is_file() else None
    notes = directory / release.NOTES_NAME
    notes.write_text(release.release_notes(prepared, notice), encoding="utf-8")
    release.write_pins(Path(args.pin), prepared.pins)
    print(f"pinned {len(prepared.pins.files)} files of release {prepared.pins.release} in {args.pin}:")
    for f in prepared.pins.files:
        print(f"  {f.sha256}  {f.size:>10}  {directory / f.name}")
    print(f"release notes: {notes}")
    return EXIT_OK


def _cmd_fetch_release(args: argparse.Namespace) -> int:
    pins = release.load_pins(Path(args.pin))
    print(f"release {pins.release}: {pins.base_url}")
    for f in release.fetch(pins, Path(args.out)):
        print(f"  {f.name}: {f.size} bytes, SHA-256 matches the pin")
    print(f"wrote {args.out}")
    return EXIT_OK


def _cmd_check_release(args: argparse.Namespace) -> int:
    pins = release.load_pins(Path(args.pin))
    release.check_directory(Path(args.dir), pins)
    print(f"{args.dir}: all {len(pins.files)} files match {args.pin} (release {pins.release})")
    return EXIT_OK


def _positive_int(text: str) -> int:
    value = int(text)
    if value < 1:
        raise argparse.ArgumentTypeError("must be >= 1")
    return value


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="build_db.py", description="Build XeshQalqon signature databases.")
    sub = p.add_subparsers(dest="command", required=True)

    def common(sp: argparse.ArgumentParser) -> None:
        sp.add_argument("--out", default=str(DEFAULT_OUT), help="output directory (default %(default)s)")
        sp.add_argument("--budget-mb", type=float, default=budget.DEFAULT_BUDGET_BYTES / budget.MB,
                        help="size budget in decimal MB (default %(default)s)")
        sp.add_argument("--generated-at", type=int, default=None, help="build time, Unix seconds")
        sp.add_argument("--report", default=None, help="also write the build report as JSON to this file")

    s = sub.add_parser("sample", help="the synthetic sample database (no network)")
    common(s)
    s.add_argument("--filler", type=int, default=sample.DEFAULT_FILLER_COUNT)
    s.set_defaults(run=_cmd_sample)

    mb = sub.add_parser("malwarebazaar", help=f"MalwareBazaar export (needs {malwarebazaar.ENV_VAR})")
    common(mb)
    mb.add_argument("--cache", default=str(DEFAULT_CACHE), help="download cache (default %(default)s)")
    mb.add_argument("--dataset", default="full",
                    help="'full', 'recent' or an export file name such as full.csv.zip (default %(default)s)")
    mb.add_argument("--window-days", type=_positive_int, default=None)
    mb.add_argument("--max-age-hours", type=float, default=24.0,
                    help="reuse a cached download younger than this (default %(default)s; "
                         "never below the provider's minimum)")
    mb.set_defaults(run=_cmd_malwarebazaar)

    em = sub.add_parser("ember", help="EMBER2024 JSONL metadata files (local)")
    common(em)
    em.add_argument("--input", action="append", required=True, help=".jsonl or .zip file; repeatable")
    em.add_argument("--window-days", type=_positive_int, default=None)
    em.add_argument("--with-eicar", action="store_true",
                    help="also list the EICAR test file's hash (for the site's self-test)")
    em.set_defaults(run=_cmd_ember)

    v = sub.add_parser("verify", help="publishing gate: check manifest + file")
    v.add_argument("--dir", default=str(DEFAULT_OUT))
    v.add_argument("--previous", default=None, help="manifest.json of the currently published database")
    v.add_argument("--min-ratio", type=float, default=DEFAULT_MIN_RATIO)
    v.add_argument("--require-real", action="store_true", help="fail on sample data")
    v.add_argument("--xqdbcheck", default=None, help="path of core/build/xqdbcheck: also load with the C++ loader")
    v.add_argument("--expect-found", action="append", default=[], metavar="SHA256",
                   help="with --xqdbcheck: this digest must be in the database; repeatable")
    v.set_defaults(run=_cmd_verify)

    pr = sub.add_parser("pin-release", help="pin a built database's files for a GitHub release")
    pr.add_argument("--dir", required=True, help="built database directory, e.g. build/db-ember2024")
    pr.add_argument("--url", required=True,
                    help="https://github.com/<owner>/<repo>/releases/download/<release>/")
    pr.add_argument("--pin", default=str(release.DEFAULT_PIN), help="pin file to write (default %(default)s)")
    pr.set_defaults(run=_cmd_pin_release)

    fr = sub.add_parser("fetch-release", help="download the pinned release files; stop on any difference")
    fr.add_argument("--pin", default=str(release.DEFAULT_PIN), help="pin file (default %(default)s)")
    fr.add_argument("--out", default=str(DEFAULT_OUT), help="must not exist yet (default %(default)s)")
    fr.set_defaults(run=_cmd_fetch_release)

    cr = sub.add_parser("check-release", help="compare a directory with the pin file (no network)")
    cr.add_argument("--dir", required=True)
    cr.add_argument("--pin", default=str(release.DEFAULT_PIN), help="pin file (default %(default)s)")
    cr.set_defaults(run=_cmd_check_release)
    return p


def main(argv: Sequence[str] | None = None) -> int:
    args = parser().parse_args(argv)
    if hasattr(args, "budget_mb"):
        args.budget_bytes = int(args.budget_mb * budget.MB)
    # No tracebacks: a traceback could show a URL or a value that came from
    # the environment. Messages are passed through redact() as a last line
    # of defence; the source modules already never put the key in them.
    secret = os.environ.get(malwarebazaar.ENV_VAR, "").strip() or None
    try:
        return int(args.run(args))
    except (malwarebazaar.SourceError, ember.EmberError, budget.BudgetError, release.ReleaseError,
            dbformat.DbFormatError, manifest.ManifestError, OSError, ValueError) as error:
        print(f"error: {malwarebazaar.redact(str(error), secret)}", file=sys.stderr)
        return EXIT_FAIL
    except Exception as error:  # noqa: BLE001
        print(f"internal error: {type(error).__name__}: {malwarebazaar.redact(str(error), secret)}",
              file=sys.stderr)
        return EXIT_FAIL
