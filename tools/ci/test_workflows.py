"""Rules for .github/workflows, checked on every CI run (standard library
only, so the workflow files are read as text, not parsed as YAML)."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

WORKFLOWS = Path(__file__).resolve().parents[2] / ".github" / "workflows"
USES = re.compile(r"^\s*(?:-\s+)?uses:\s*(\S+)(.*)$")


def workflow_files() -> list[Path]:
    return sorted(WORKFLOWS.glob("*.yml"))


class WorkflowRules(unittest.TestCase):
    def test_there_are_workflows(self) -> None:
        names = {p.name for p in workflow_files()}
        self.assertLessEqual({"ci.yml", "deploy.yml", "update-db.yml"}, names)

    def test_actions_are_pinned_to_a_commit(self) -> None:
        # A tag can be moved to other code later; a commit SHA cannot.
        for path in workflow_files():
            for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                match = USES.match(line)
                if match is None:
                    continue
                action, rest = match.groups()
                where = f"{path.name}:{number}"
                self.assertRegex(action, r"^[\w.-]+/[\w./-]+@[0-9a-f]{40}$", where)
                self.assertRegex(rest, r"#\s*v\d", f"{where}: say which version the SHA is")

    def test_default_permissions_are_read_only(self) -> None:
        for path in workflow_files():
            text = path.read_text(encoding="utf-8")
            self.assertRegex(text, r"(?m)^permissions:\n  contents: read$", path.name)

    def test_no_untrusted_triggers(self) -> None:
        # pull_request_target runs with write access on code from forks.
        for path in workflow_files():
            code = [line.split(" #")[0] for line in path.read_text(encoding="utf-8").splitlines()
                    if not line.lstrip().startswith("#")]
            self.assertNotIn("pull_request_target", "\n".join(code), path.name)

    def test_checkouts_do_not_keep_the_token(self) -> None:
        for path in workflow_files():
            lines = path.read_text(encoding="utf-8").splitlines()
            for number, line in enumerate(lines):
                if "actions/checkout@" in line:
                    block = "\n".join(lines[number + 1 : number + 6])
                    self.assertIn("persist-credentials: false", block, f"{path.name}:{number + 1}")


if __name__ == "__main__":
    unittest.main()
