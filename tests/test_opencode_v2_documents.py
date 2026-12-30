"""Checks for the configuration shape and the documents convert_maister_to_opencode_v2.py writes.

Converts the repository's plugin into a temporary folder and reads opencode.json,
the two Playwright agents, README-INSTALL.md and VALIDATION-REPORT.md. Run from
the repository root:

    python3 -m unittest -v tests.test_opencode_v2_documents
"""
from __future__ import annotations

import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONVERTER = REPO / "convert_maister_to_opencode_v2.py"
RESTART_LINE = "close OpenCode, run `opencode service restart`, then start OpenCode"
# Wording neither document may hold: an outdated installer or question behaviour, a Claude variable, a doubled prefix.
UNTRUE_RE = re.compile(r"chat fallback|fallback to chat|collision|CLAUDE_PLUGIN_ROOT|CLAUDE_PROJECT_DIR|maister-maister-", re.I)
TYPE_CONTINUE = 'type "continue"'
DASHBOARD_PATH = "../maister-orchestrator-framework/assets/dashboard.html"


def load_converter():
    spec = importlib.util.spec_from_file_location("converter_v2_documents", CONVERTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def section(text: str, heading: str) -> str:
    """The body under a `## heading`, up to the next one."""
    match = re.search(r"^## " + re.escape(heading) + r"$\n(.*?)(?=^## |\Z)", text, re.M | re.S)
    if not match:
        raise AssertionError(f"no '## {heading}' section")
    return match.group(1)


class GeneratedDocumentsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="maister-opencode-v2-documents-")
        cls.root = Path(cls._tmp.name)
        cls.bundle = cls.root / "bundle"
        result = subprocess.run(
            [sys.executable, "-I", str(CONVERTER), "--target", str(cls.bundle)],
            cwd=REPO, capture_output=True, text=True, timeout=300,
        )
        if result.returncode != 0:
            raise RuntimeError("conversion failed:\n" + result.stdout + result.stderr)
        cls.conv = load_converter()
        cls.readme = (cls.bundle / "README-INSTALL.md").read_text(encoding="utf-8")
        cls.report = (cls.bundle / "VALIDATION-REPORT.md").read_text(encoding="utf-8")

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def test_mcp_servers_are_nested_as_probed_and_other_shapes_are_refused(self):
        config = json.loads((self.bundle / "opencode.json").read_text(encoding="utf-8"))
        self.assertEqual(set(config["mcp"]), {"servers"})
        server = config["mcp"]["servers"]["playwright"]
        self.assertEqual((server["type"], server["command"][0]), ("local", "npx"))
        counts = (len(list((self.bundle / "agents").glob("*.md"))),
                  len(list((self.bundle / "skills").glob("*/SKILL.md"))),
                  len(list((self.bundle / "commands").rglob("*.md"))))
        self.assertEqual(self.conv.validate(self.bundle, *counts), [])
        base = {key: value for key, value in config.items() if key != "mcp"}
        shapes = {
            "servers directly under mcp": {"mcp": {"playwright": server}},
            "a server beside mcp.servers": {"mcp": {"servers": {}, "playwright": server}},
            "Claude's mcpServers": {"mcpServers": {"playwright": server}},
            "Claude's server entry": {"mcp": {"servers": {"playwright": {"command": "npx", "args": []}}}},
        }
        copy = self.root / "shapes"
        shutil.copytree(self.bundle, copy)
        for name, shape in shapes.items():
            with self.subTest(shape=name):
                (copy / "opencode.json").write_text(json.dumps({**base, **shape}), encoding="utf-8")
                errors = self.conv.validate(copy, *counts)
                self.assertTrue([e for e in errors if "mcp" in e.lower()], f"accepted {name}: {errors}")

    def test_playwright_names_and_dashboard_path_are_the_probed_ones(self):
        agents = {name: (self.bundle / "agents" / f"maister-{name}.md").read_text(encoding="utf-8")
                  for name in ("e2e-test-verifier", "user-docs-generator")}
        for name, text in agents.items():
            with self.subTest(agent=name):
                self.assertNotRegex(text, r"mcp__|playwright_browser_|playwright\.browser-")
        for tool in ("browser_navigate", "browser_click", "browser_snapshot", "browser_take_screenshot"):
            self.assertIn(f"`{tool}`", agents["e2e-test-verifier"])
        skills = [p for p in sorted((self.bundle / "skills").glob("*/SKILL.md"))
                  if DASHBOARD_PATH in p.read_text(encoding="utf-8")]
        self.assertIn("maister-development", [p.parent.name for p in skills])
        for skill in skills:
            self.assertTrue((skill.parent / DASHBOARD_PATH).is_file(), f"{DASHBOARD_PATH} does not resolve from {skill}")

    def test_readme_documents_both_installers_truthfully(self):
        for heading, command in [("Linux and macOS", "bash install-maister.sh"),
                                 ("Windows", "./Install-Global-Maister.ps1")]:
            with self.subTest(platform=heading):
                body = section(self.readme, heading)
                self.assertIn(command, body)
                self.assertIn(RESTART_LINE, body)
                self.assertIn(".opencode-maister-backup-<yyyyMMdd-HHmmss>", body)
                self.assertRegex(body, r"### Roll back")
        self.assertRegex(self.readme, r"`--force` / `-Force`[^\n]*only[^\n]*conflicting[^\n]*`opencode\.json`")
        self.assertNotRegex(self.readme, UNTRUE_RE)
        # The auto-continue sentence follows the constant, in both of its values.
        built, unbuilt = self.conv.install_readme(True), self.conv.install_readme(False)
        self.assertIn(self.conv.AUTO_CONTINUE_MARKER, built)
        self.assertNotIn(self.conv.AUTO_CONTINUE_MARKER, unbuilt)
        self.assertIn(TYPE_CONTINUE, unbuilt)
        self.assertRegex(built, r"stops there[^.]*until the session starts new work")
        self.assertNotIn("new work", unbuilt)
        self.assertEqual(self.readme, self.conv.install_readme())

    def test_readme_warns_against_copying_the_configuration_files_over_ones_own(self):
        self.assertRegex(self.readme, r"Do not copy the bundle's `opencode\.json` or `AGENTS\.md` over your own")

    def test_report_records_mappings_probes_ceiling_auto_continue_and_smoke_tests(self):
        report = self.report
        self.assertNotRegex(report, UNTRUE_RE)
        mappings = section(report, "Claude-to-OpenCode semantic mappings")
        for text in ["always asks with OpenCode's `question` tool", "`subagent_type` → `agent`",
                     "installers replace", "the project root", "see the long-command rule", "<background-result>"]:
            with self.subTest(mapping=text):
                self.assertIn(text, mappings)
        for source_file in {row[0] for row in self.conv.PASSAGE_REWRITES}:
            # The report is rewritten like every output: a CLAUDE.md template is named as renamed.
            self.assertIn(self.conv.rewrite_claude_md_reference(source_file), mappings)

        probes = section(report, "OpenCode 2.5.1 probe outcomes")
        self.assertEqual([row[0] for row in self.conv.PROBE_OUTCOMES], [f"P{n}" for n in range(1, 12)])
        for number in range(1, 12):
            self.assertRegex(probes, rf"(?m)^\| P{number} \|[^|]+\| yes[^|]*\|[^|]+\|$")
        self.assertNotRegex(probes, r"/home/|scratch|\.maister/tasks")

        ceiling = section(report, "Long test commands")
        self.assertIn(f"{self.conv.TEST_COMMAND_TIMEOUT_MINUTES} minutes", ceiling)
        for pattern in self.conv.TEST_COMMAND_PATTERNS + self.conv.TEST_COMMAND_WATCH_PATTERNS:
            self.assertIn(f"- `{pattern}`", ceiling)

        continuation = section(report, "Auto-continue")
        self.assertRegex(continuation, r"^\s*Built\b")
        self.assertIn(f"at most {self.conv.AUTO_CONTINUE_LIMIT} ", continuation)
        for text in ["It sends nothing while you were the last to act", "loading a skill does not start the count again",
                     "neither does a rewrite of the workflow's `orchestrator-state.yml`"]:
            self.assertIn(text, continuation)
        unbuilt = section("\n".join(self.conv.behaviour_report(False)), "Auto-continue")
        self.assertRegex(unbuilt, r"^\s*Not built\b")
        self.assertIn("P2", unbuilt)
        self.assertIn(TYPE_CONTINUE, unbuilt)

        self.assertRegex(report, r"`Install-Global-Maister\.ps1`[^\n]*statically[^\n]*Windows")
        smoke = section(report, "Required runtime smoke tests")
        for text in ["bash install-maister.sh", "Install-Global-Maister.ps1", "backup path",
                     "opencode service restart", "Long test", "Compaction"]:
            with self.subTest(smoke=text):
                self.assertIn(text, smoke)


if __name__ == "__main__":
    unittest.main()
