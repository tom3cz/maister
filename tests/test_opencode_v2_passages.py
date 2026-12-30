"""Passage-rewrite check for convert_maister_to_opencode_v2.py.

Converts the repository's plugin and asserts that each 2.2.6 passage which stalls
OpenCode is replaced by its new text, and that a missing anchor stops the conversion.
Run from the repository root:

    python3 -m unittest tests.test_opencode_v2_passages
"""
from __future__ import annotations

import importlib.util
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONVERTER = REPO / "convert_maister_to_opencode_v2.py"

EXECUTOR = "skills/maister-implementation-plan-executor/SKILL.md"
VERIFIER = "skills/maister-implementation-verifier/SKILL.md"
RUNNER = "agents/maister-test-suite-runner.md"
DOCS_OPERATOR = "agents/maister-docs-operator.md"
MOCKUP_SKILL = "skills/maister-mockup-studio/SKILL.md"
MOCKUP_REF = "skills/maister-mockup-studio/references/visual-companion.md"
REVIEWER = "agents/maister-code-reviewer.md"

RUNNER_LINE = ("Moved to the background at its foreground wait (the 30-minute ceiling for a recognised test command, "
               "OpenCode's default otherwise): wait for OpenCode's completion notice, then report the whole suite")

PLUGIN_ROOT_NOTE = ("If the path above still holds a placeholder where a folder should be, replace the placeholder with the "
                    "OpenCode configuration folder the session rules name; a path the installer filled in is used as written.")
DOCS_SKILL = "skills/maister-docs-manager/SKILL.md"
DOCS_TEMPLATE = "skills/maister-docs-manager/references/agents-md-template.md"

# (label, file, text the row must put in, 2.2.6 text the row must take out)
ROWS = [
    ("executor: dispatch and wait", EXECUTOR,
     "wait for every agent's completed background result before marking any group done or starting the next wave",
     "The runtime returns all N results before the next assistant turn."),
    ("executor: wave wait", EXECUTOR,
     "**Wait for every wave member's completed `<background-result>`**",
     "**Wait for all wave members to return**"),
    ("verifier: step 3a wait", VERIFIER,
     "**Wait for maister-test-suite-runner's completed `<background-result>`**",
     "**Wait for maister-test-suite-runner to complete**"),
    ("verifier: step 3b fan-out", VERIFIER,
     "wait for every reviewer's completed `<background-result>` before Step 4",
     "**INVOKE NOW** — send ALL remaining enabled subagents in a SINGLE message (up to 5 parallel OpenCode subagent tool calls):"),
    ("test runner: timeout handling", RUNNER,
     "under the 30-minute ceiling",
     "If tests take >5 minutes, report partial results and note the timeout."),
    ("test runner: timeout line", RUNNER,
     "- " + RUNNER_LINE,
     "- Timeout: Report partial results + timeout notice"),
    ("docs-operator: opening", DOCS_OPERATOR,
     "load the `maister-docs-manager` skill with the skill tool",
     "defined by the preloaded `maister-docs-manager` skill"),
    ("docs-operator: step 2", DOCS_OPERATOR,
     "following the `maister-docs-manager` skill you loaded with the skill tool",
     "skill knowledge preloaded in your context"),
    ("mockup-studio SKILL.md: server start", MOCKUP_SKILL,
     '--output-subdir=${output_subdir} > "${task_path}/analysis/mockup-server.log" 2>&1 &`',
     "--output-subdir=${output_subdir} &`"),
    ("mockup-studio visual-companion.md: server start", MOCKUP_REF,
     '--output-subdir=${output_subdir} > "${task_path}/analysis/mockup-server.log" 2>&1 &`',
     "--output-subdir=${output_subdir} &`"),
    ("mockup-studio SKILL.md: plugin root", MOCKUP_SKILL, PLUGIN_ROOT_NOTE,
     "The plugin root is this plugin's own directory"),
    ("mockup-studio visual-companion.md: plugin root", MOCKUP_REF, PLUGIN_ROOT_NOTE,
     "The plugin root is this plugin's own directory"),
]


def load_converter():
    spec = importlib.util.spec_from_file_location("converter_v2_passages", CONVERTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class PassageRewriteTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="maister-opencode-v2-passages-")
        cls.bundle = Path(cls._tmp.name) / "bundle"
        cls.result = subprocess.run(
            [sys.executable, "-I", str(CONVERTER), "--target", str(cls.bundle)],
            cwd=REPO, capture_output=True, text=True, timeout=300,
        )

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def read(self, rel: str) -> str:
        return (self.bundle / rel).read_text(encoding="utf-8")

    def test_each_rewritten_passage_holds_new_text_and_not_the_old(self):
        self.assertEqual(self.result.returncode, 0, self.result.stdout + self.result.stderr)
        for label, rel, new, old in ROWS:
            with self.subTest(row=label):
                text = self.read(rel)
                self.assertEqual(text.count(new), 1, f"{rel}: new text not found exactly once: {new!r}")
                self.assertNotIn(old, text, f"{rel}: 2.2.6 text remains: {old!r}")

    def test_wait_wording_never_polls_and_keeps_placeholder_quoted(self):
        runner = self.read(RUNNER)
        self.assertIn(RUNNER_LINE, runner)
        self.assertIn("without polling or retrying", runner)
        for rel in (MOCKUP_SKILL, MOCKUP_REF):
            with self.subTest(file=rel):
                text = self.read(rel)
                self.assertIn('node "__MAISTER_OPENCODE_CONFIG_DIR__/skills/maister-mockup-studio/server/index.mjs"', text)
        self.assertNotIn("preloaded", self.read(DOCS_OPERATOR))

    def test_mockup_studio_never_explains_the_claude_plugin_root(self):
        for rel in (MOCKUP_SKILL, MOCKUP_REF):
            with self.subTest(file=rel):
                text = self.read(rel)
                self.assertNotIn(".claude-plugin", text)
                self.assertNotIn("set in the session", text)

    def test_the_plugin_root_note_sends_an_unfilled_path_to_the_session_rules(self):
        for rel in (MOCKUP_SKILL, MOCKUP_REF):
            with self.subTest(file=rel):
                text = self.read(rel)
                self.assertEqual(text.count(PLUGIN_ROOT_NOTE), 1)
                self.assertNotIn("the installer wrote in; use it as written", text)

    def test_the_docs_manager_keeps_to_its_own_agents_md_section(self):
        template, skill = self.read(DOCS_TEMPLATE), self.read(DOCS_SKILL)
        headings = ("## Project Documentation & Standards", "## Maister Workflows")
        block = template.split("```markdown\n", 1)[1].split("\n```", 1)[0]
        start = block.index(headings[1])
        for heading, body in zip(headings, (block[:start], block[start:])):
            with self.subTest(section=heading):
                self.assertIn(heading, body)
                self.assertIn("This section governs `/maister-…` work", body)

        def between(first: str, last: str) -> str:
            return skill[skill.index(first):skill.index(last)]

        manage = between("### 7. Manage AGENTS.md Integration", "### 8. Validate Documentation Consistency")
        with self.subTest(step="look for, add and change"):
            self.assertIn("the one naming `.maister/docs/INDEX.md`", manage)
            self.assertIn("`.maister3/docs/INDEX.md`, belongs to Maister 3.x", manage)
            self.assertIn("never counts as this one being there", manage)
            self.assertIn("add or change only that section", manage)
        with self.subTest(step="consistency check"):
            check = between("3. **Check AGENTS.md integration:**", "4. **Check project documentation:**")
            self.assertIn("the section naming `.maister/docs/INDEX.md`", check)
            self.assertIn("does not count", check)
        with self.subTest(step="listing"):
            self.assertIn("has the documentation section naming `.maister/docs/INDEX.md`", skill)

    def test_a_passage_that_spans_lines_matches_a_crlf_checkout(self):
        conv = load_converter()
        rows = [(f, a) for f, a, _ in conv.PASSAGE_REWRITES if "\n" in a]
        self.assertTrue(rows)
        for file, anchor in rows:
            others = "\n".join(a for f, a, _ in conv.PASSAGE_REWRITES if f == file and a != anchor)
            text = (others + "\n" + anchor + "\n").replace("\n", "\r\n")
            result = conv.apply_passage_rewrites(file, text, set())
            self.assertIn(conv.PLUGIN_ROOT_NOTE + "\r\n", result)

    def test_code_reviewer_scope_values_stay_bare(self):
        text = self.read(REVIEWER)
        self.assertIn("`all` (default), `quality`, `security`, or `performance`", text)
        self.assertNotIn("`maister-performance`", text)

    def test_every_row_stops_unless_its_anchor_is_found_exactly_once(self):
        conv = load_converter()
        rows = conv.PASSAGE_REWRITES
        for file, anchor, _ in rows:
            others = "\n".join(a for f, a, _ in rows if f == file and a != anchor)
            for label, text in [("missing", others), ("twice", "\n".join([others, anchor, anchor]))]:
                with self.subTest(file=file, anchor=anchor[:50], case=label):
                    with self.assertRaises(ValueError) as caught:
                        conv.apply_passage_rewrites(file, text, set())
                    self.assertIn(file, str(caught.exception))
                    self.assertIn(repr(anchor), str(caught.exception))
        with self.subTest("a row whose file the source no longer has"):
            with self.assertRaises(ValueError) as caught:
                conv.check_passage_rewrites_applied(set(range(1, len(rows))))
            self.assertIn(rows[0][0], str(caught.exception))

    def test_missing_anchor_stops_the_conversion_naming_file_and_anchor(self):
        with tempfile.TemporaryDirectory(prefix="maister-opencode-v2-anchor-") as tmp:
            source = Path(tmp) / "src"
            shutil.copytree(REPO / "plugins" / "maister", source / "plugins" / "maister")
            doc = source / "plugins" / "maister" / "agents" / "docs-operator.md"
            text = doc.read_text(encoding="utf-8")
            self.assertEqual(text.count("knowledge preloaded in your context"), 1)
            doc.write_text(text.replace("knowledge preloaded in your context", "knowledge held in your context"), encoding="utf-8")
            result = subprocess.run(
                [sys.executable, "-I", str(CONVERTER), str(source), "--target", str(Path(tmp) / "out")],
                cwd=REPO, capture_output=True, text=True, timeout=300,
            )
            output = result.stdout + result.stderr
            self.assertNotEqual(result.returncode, 0, output)
            self.assertIn("agents/docs-operator.md", output)
            self.assertIn("skill knowledge preloaded in your context", output)


if __name__ == "__main__":
    unittest.main()
