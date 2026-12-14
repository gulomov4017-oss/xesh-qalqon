#!/usr/bin/env python3
"""Fail the build when something that looks like a secret is in the repository.

Usage:
    scan_secrets.py              scan the working tree (tracked files plus
                                 untracked files that are not ignored, so it
                                 also works before a commit)
    scan_secrets.py --history    also scan every line ever added in git history
                                 (a secret deleted in a later commit is still
                                 in the history and still leaked)

Findings:
  * forbidden files: .env files (except .env.example), private keys,
    keystores, credential files;
  * private-key blocks and well-known token formats (GitHub, AWS, Google,
    Slack, Stripe, Anthropic/OpenAI-style keys);
  * an abuse.ch Auth-Key written into code, config or a URL, instead of read
    from the ABUSE_CH_AUTH_KEY environment variable / repository secret;
  * long literal values assigned to names like api_key, token, secret,
    password;
  * the EICAR antivirus test string (project rule: never in the repository).

Reports never print the matched value, only where it is, so the CI log does
not leak the secret a second time.

A line can be exempted with the marker  secret-scan: allow  plus a comment
saying why. Patterns are assembled from pieces so this file does not match
itself.

Standard library only.
"""

from __future__ import annotations

import argparse
import re
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path

ALLOW_MARKER = "secret-scan: " + "allow"
MAX_FILE_BYTES = 5_000_000
BINARY_SNIFF_BYTES = 8192

ALLOWED_FILE_NAMES = {".env.example"}
FORBIDDEN_FILES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"(^|/)\.env(\.[^/]+)?$"), "environment file (.env)"),
    (re.compile(r"\.(pem|key|p12|pfx|jks|keystore)$", re.IGNORECASE), "key or certificate store"),
    (re.compile(r"(^|/)id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$"), "SSH key"),
    (re.compile(r"(^|/)(credentials|service-account)[^/]*\.json$"), "credentials file"),
]

_BEGIN = "-----" + "BEGIN "
_EICAR = "-".join(["EICAR", "STANDARD", "ANTIVIRUS", "TEST", "FILE"])
_ABUSE_VAR = "ABUSE_CH" + "_AUTH_KEY"

CONTENT_RULES: list[tuple[str, re.Pattern[str]]] = [
    ("private key block", re.compile(re.escape(_BEGIN) + r"[A-Z0-9 ]*PRIVATE KEY-----")),
    ("GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})")),
    ("AWS access key id", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}")),
    ("Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}")),
    ("Stripe live key", re.compile(r"\b[sr]k_live_[A-Za-z0-9]{16,}")),
    ("Anthropic/OpenAI-style API key", re.compile(r"\bsk-(?:ant-)?[A-Za-z0-9_\-]{32,}")),
    ("abuse.ch Auth-Key assigned in code",
     re.compile(re.escape(_ABUSE_VAR) + r"""\s*[:=]\s*['"]?[A-Za-z0-9]{16,}""")),
    ("abuse.ch Auth-Key header with a literal value",
     re.compile(r"""\bAuth-Key['"]?\s*[:=]\s*['"]?[A-Za-z0-9]{16,}""", re.IGNORECASE)),
    ("abuse.ch export URL containing a key", re.compile(r"/exports/[A-Za-z0-9]{16,}/")),
    ("hard-coded secret",
     re.compile(r"""(?i)\b(?:api[_-]?key|auth[_-]?key|secret|token|passw(?:or)?d)\w*['"]?\s*[:=]\s*"""
                r"""['"][A-Za-z0-9_\-+/=.]{20,}['"]""")),
    ("EICAR test string", re.compile(re.escape(_EICAR))),
]


@dataclass(frozen=True)
class Finding:
    location: str  # "path:line" or "path" or "commit:path:line"
    kind: str

    def __str__(self) -> str:
        return f"{self.location}: {self.kind}"


def forbidden_file_kind(rel_path: str) -> str | None:
    if Path(rel_path).name in ALLOWED_FILE_NAMES:
        return None
    for pattern, kind in FORBIDDEN_FILES:
        if pattern.search(rel_path):
            return kind
    return None


def scan_line(line: str) -> list[str]:
    if ALLOW_MARKER in line:
        return []
    return [kind for kind, pattern in CONTENT_RULES if pattern.search(line)]


def scan_text(location: str, text: str) -> list[Finding]:
    findings = []
    for number, line in enumerate(text.splitlines(), start=1):
        for kind in scan_line(line):
            findings.append(Finding(f"{location}:{number}", kind))
    return findings


def scan_files(root: Path, rel_paths: list[str]) -> list[Finding]:
    findings: list[Finding] = []
    for rel in sorted(rel_paths):
        kind = forbidden_file_kind(rel)
        if kind:
            findings.append(Finding(rel, f"forbidden file: {kind}"))
        path = root / rel
        if not path.is_file() or path.is_symlink():
            continue
        data = path.read_bytes()
        if len(data) > MAX_FILE_BYTES or b"\0" in data[:BINARY_SNIFF_BYTES]:
            continue  # large or binary: names are still checked above
        findings.extend(scan_text(rel, data.decode("utf-8", errors="replace")))
    return findings


def git(root: Path, *args: str) -> str:
    return subprocess.run(["git", *args], cwd=root, check=True, capture_output=True,
                          text=True, encoding="utf-8", errors="replace").stdout


def working_tree_files(root: Path) -> list[str]:
    out = git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard")
    return [p for p in out.split("\0") if p]


def scan_history(root: Path) -> list[Finding]:
    """Every line ever added, in every commit reachable from any ref."""
    findings: list[Finding] = []
    commit, path, line_no, previous = "", "", 0, ""
    log = git(root, "log", "--all", "-p", "--unified=0", "--no-color", "--no-ext-diff",
              "--format=commit %H")
    for line in log.splitlines():
        is_file_header = line.startswith("+++ ") and previous.startswith("--- ")
        previous = line
        if line.startswith("commit "):
            commit = line[7:19]
        elif is_file_header:
            path = line[6:] if line.startswith("+++ b/") else line[4:]
            kind = forbidden_file_kind(path)
            if kind and path != "/dev/null":
                findings.append(Finding(f"{commit}:{path}", f"forbidden file in history: {kind}"))
        elif line.startswith("@@"):
            match = re.search(r"\+(\d+)", line)
            line_no = int(match.group(1)) if match else 0
        elif line.startswith("+"):
            for kind in scan_line(line[1:]):
                findings.append(Finding(f"{commit}:{path}:{line_no}", f"{kind} (in history)"))
            line_no += 1
    return findings


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--history", action="store_true", help="also scan all of git history")
    parser.add_argument("--root", type=Path, default=None, help="repository root (default: git toplevel)")
    args = parser.parse_args(argv)

    root = args.root or Path(git(Path.cwd(), "rev-parse", "--show-toplevel").strip())
    files = working_tree_files(root)
    findings = scan_files(root, files)
    if args.history and git(root, "rev-list", "--all", "--max-count=1").strip():
        findings.extend(scan_history(root))

    if findings:
        print(f"secret scan: {len(findings)} finding(s) — values are not printed:", file=sys.stderr)
        for finding in findings:
            print(f"  {finding}", file=sys.stderr)
        print("Remove the secret (rotate it if it was ever pushed), read keys from environment "
              f"variables, or mark a false positive with '{ALLOW_MARKER}' and a reason.", file=sys.stderr)
        return 1
    scope = " and git history" if args.history else ""
    print(f"secret scan: {len(files)} files{scope} checked, no findings")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
