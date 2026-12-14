"""Tests for scan_secrets.py. Fake secrets are assembled at runtime from
pieces, so this file itself never contains anything the scanner would flag."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path

import scan_secrets as ss


def fake(*parts: str) -> str:
    return "".join(parts)


class ScanTests(unittest.TestCase):
    def scan(self, files: dict[str, str]) -> list[ss.Finding]:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for rel, content in files.items():
                path = root / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
            return ss.scan_files(root, list(files))

    def kinds(self, files: dict[str, str]) -> list[str]:
        return [f.kind for f in self.scan(files)]

    # --- things that must pass -------------------------------------------------
    def test_clean_code_and_sha256_hex_pass(self) -> None:
        self.assertEqual(self.kinds({
            "core/test.cpp": 'CHECK_EQ(hex, "275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f");\n',
            "web/main.ts": "const tokenCount = 3;\nconst secretSauce = compute();\n",
            "README.md": "Set ABUSE_CH" + "_AUTH_KEY=your-key-here before running.\n",
        }), [])

    def test_env_example_is_allowed(self) -> None:
        self.assertEqual(self.kinds({".env.example": "ABUSE_CH" + "_AUTH_KEY=\n"}), [])

    def test_reading_the_key_from_the_environment_is_allowed(self) -> None:
        self.assertEqual(self.kinds({
            "tools/db/build.py": 'key = os.environ["ABUSE_CH' + '_AUTH_KEY"]\n',
            ".github/workflows/update-db.yml":
                "env:\n  ABUSE_CH" + "_AUTH_KEY: ${{ secrets.ABUSE_CH" + "_AUTH_KEY }}\n",
            "tools/db/fetch.py": 'headers = {"Auth-Key": key}\n',
            "docs/x.md": "https://mb-api.abuse.ch/v2/files/exports/YOUR-AUTH-KEY-HERE/recent.csv\n",
        }), [])

    # --- things that must fail -------------------------------------------------
    def test_env_files_are_forbidden(self) -> None:
        self.assertIn("forbidden file: environment file (.env)", self.kinds({".env": "X=1\n"}))
        self.assertIn("forbidden file: environment file (.env)", self.kinds({"web/.env.local": "X=1\n"}))

    def test_key_files_are_forbidden(self) -> None:
        self.assertTrue(self.kinds({"deploy/server.pem": "x\n"}))
        self.assertTrue(self.kinds({"home/id_ed25519": "x\n"}))
        self.assertTrue(self.kinds({"gcp/credentials.json": "{}\n"}))

    def test_private_key_block(self) -> None:
        block = fake("-----", "BEGIN RSA PRIVATE KEY-----\nMIIE...\n")
        self.assertIn("private key block", self.kinds({"notes.txt": block}))

    def test_well_known_token_formats(self) -> None:
        cases = {
            "GitHub token": fake("gh", "p_", "a" * 36),
            "AWS access key id": fake("AK", "IA", "ABCDEFGHIJKLMNOP"),
            "Google API key": fake("AI", "za", "B" * 35),
            "Anthropic/OpenAI-style API key": fake("sk", "-ant-", "c" * 40),
        }
        for kind, value in cases.items():
            with self.subTest(kind=kind):
                self.assertIn(kind, self.kinds({"config.txt": f"value: {value}\n"}))

    def test_abuse_ch_key_in_code(self) -> None:
        key = "0123456789abcdef0123456789abcdef"
        self.assertIn("abuse.ch Auth-Key assigned in code",
                      self.kinds({"build.sh": fake("export ABUSE_CH", "_AUTH_KEY=", key, "\n")}))
        self.assertIn("abuse.ch Auth-Key header with a literal value",
                      self.kinds({"fetch.py": fake('headers = {"Auth-', 'Key": "', key, '"}\n')}))
        self.assertIn("abuse.ch export URL containing a key",
                      self.kinds({"fetch.sh": fake("curl https://mb-api.abuse.ch/v2/files/exports/", key,
                                                   "/recent.csv\n")}))

    def test_generic_hard_coded_secret(self) -> None:
        line = fake('api', '_key = "', "Zx9" * 8, '"\n')
        self.assertIn("hard-coded secret", self.kinds({"app.py": line}))

    def test_eicar_string_is_forbidden(self) -> None:
        text = fake("...$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE", "!...\n")  # distinctive part only
        self.assertIn("EICAR test string", self.kinds({"web/public/test.txt": text}))

    def test_allow_marker_exempts_a_line(self) -> None:
        line = fake('api', '_key = "', "Zx9" * 8, '"  # secret-scan: ', "allow (documented example)\n")
        self.assertEqual(self.kinds({"docs/example.py": line}), [])

    def test_report_does_not_contain_the_secret(self) -> None:
        value = fake("gh", "p_", "Q" * 36)
        findings = self.scan({"config.txt": f"token: {value}\n"})
        self.assertTrue(findings)
        self.assertNotIn(value, "\n".join(str(f) for f in findings))
        self.assertEqual(findings[0].location, "config.txt:1")


class HistoryTests(unittest.TestCase):
    def test_secret_deleted_later_is_still_found_in_history(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)

            def run(*args: str) -> None:
                subprocess.run(["git", "-c", "commit.gpgsign=false", *args], cwd=root, check=True,
                               capture_output=True)

            run("init", "-q", "-b", "main")
            run("config", "user.email", "test@example.invalid")
            run("config", "user.name", "test")
            (root / "config.txt").write_text(fake("token: ", "gh", "p_", "R" * 36, "\n"))
            run("add", ".")
            run("commit", "-q", "-m", "oops")
            (root / "config.txt").write_text("token: (removed)\n")
            run("commit", "-q", "-am", "remove secret")

            self.assertEqual(ss.scan_files(root, ss.working_tree_files(root)), [])
            history = ss.scan_history(root)
            self.assertEqual([f.kind for f in history], ["GitHub token (in history)"])
            self.assertTrue(history[0].location.endswith(":config.txt:1"))


class RepositoryTests(unittest.TestCase):
    def test_this_repository_is_clean(self) -> None:
        root = Path(__file__).resolve().parents[2]
        self.assertEqual([str(f) for f in ss.scan_files(root, ss.working_tree_files(root))], [])


if __name__ == "__main__":
    unittest.main()
