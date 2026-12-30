"""Conversion check for convert_maister_to_opencode_v2.py.

Converts the repository's plugin into a temporary folder and asserts that no
defect found in the converter's output comes back. Run from the repository root:

    python3 -m unittest discover -s tests -p "test_*.py"
"""
from __future__ import annotations

import importlib.util
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONVERTER = REPO / "convert_maister_to_opencode_v2.py"

# Generated or copied files that are not part of the active bundle.
SKIPPED_PARTS = {"converted-source"}
SKIPPED_NAMES = {CONVERTER.name}
# The five skills whose frontmatter name is the bare folder name: the R1 regression cases.
BARE_NAMED = ("codebase-analyzer", "docs-manager", "implementation-plan-executor",
              "implementation-verifier", "orchestrator-framework")


def load_converter():
    spec = importlib.util.spec_from_file_location("converter_v2", CONVERTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def active_text_files(bundle: Path):
    for path in sorted(bundle.rglob("*")):
        if not path.is_file() or path.name in SKIPPED_NAMES:
            continue
        if SKIPPED_PARTS.intersection(path.relative_to(bundle).parts):
            continue
        if path.suffix not in {".md", ".json", ".ts", ".js", ".mjs", ".sh", ".ps1", ".yml", ".yaml", ".html"}:
            continue
        yield path


def hits(bundle: Path, pattern: str, flags: int = 0):
    rx = re.compile(pattern, flags)
    found = []
    for path in active_text_files(bundle):
        for no, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            if rx.search(line):
                found.append(f"{path.relative_to(bundle)}:{no}: {line.strip()[:140]}")
    return found


class ConvertedBundleTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="maister-opencode-v2-")
        cls.bundle = Path(cls._tmp.name) / "bundle"
        cls.result = subprocess.run(
            [sys.executable, "-I", str(CONVERTER), "--target", str(cls.bundle)],
            cwd=REPO, capture_output=True, text=True, timeout=300,
        )

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def assertNone(self, found, what):
        self.assertEqual(found, [], f"{what}: {len(found)} found\n" + "\n".join(found[:20]))

    def test_conversion_succeeds(self):
        self.assertEqual(self.result.returncode, 0, self.result.stdout + self.result.stderr)

    def test_skill_ids_are_prefixed_once(self):
        self.assertNone(hits(self.bundle, r"maister-maister-"), "doubled maister- prefix")

    def test_referenced_skills_exist(self):
        skills = {p.parent.name for p in (self.bundle / "skills").glob("*/SKILL.md")}
        agents = {p.stem for p in (self.bundle / "agents").glob("*.md")}
        rx = re.compile(r"(?:skill tool\W+|skill\s+)`(maister-[a-z0-9-]+)`", re.I)
        missing = []
        for path in active_text_files(self.bundle):
            for no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                for name in rx.findall(line):
                    if name not in skills and name not in agents:
                        missing.append(f"{path.relative_to(self.bundle)}:{no}: {name}")
        self.assertNone(missing, "skill references that name no emitted skill")

    def test_no_claude_explore_agent(self):
        self.assertNone(hits(self.bundle, r"""(?:agent|subagent_type)\s*=\s*["']Explore["']"""),
                        "Claude Explore agent type")

    def test_no_claude_plugin_root(self):
        self.assertNone(hits(self.bundle, r"CLAUDE_PLUGIN_ROOT|CLAUDE_PROJECT_DIR"),
                        "Claude Code plugin variables")

    def test_no_claude_task_tool_wording(self):
        # The generated plugin's own rules may name Claude's Task tool to forbid it;
        # the converted skills, agents and commands may not use it.
        found = [h for h in hits(self.bundle, r"`Task` tool|\bTask tools?\b|Skill/Task|\bsubagent_type\b")
                 if h.split("/", 1)[0] in {"skills", "agents", "commands"}]
        self.assertNone(found, "Claude Task tool wording")

    def test_task_wording_regex_covers_every_form(self):
        # Every form listed under Requirement R3, and ordinary uses of the word it must leave alone.
        rx = load_converter().TASK_TOOL_WORDING_RE
        forms = ["Use the `Task` tool now", "via the Task tool", "parallel Task tools",
                 "Always use Skill/Task tools", "N `Task` tool-use blocks", "one Task tool call",
                 "up to 5 parallel Task tool calls", "one `Task` call per group", "the Phase 12 Task call",
                 "two Task calls", "The Task prompt MUST include", "keep one-Task-per-turn",
                 "Send `Task(G2)`, await result"]
        for form in forms:
            with self.subTest(form=form):
                self.assertRegex(form, rx)
        for prose in ["Task directory: `.maister/tasks/research/`", "### Task Group 2", "## Task",
                      "Task path: [path]", "Task characteristics", "Create Task Items"]:
            with self.subTest(prose=prose):
                self.assertNotRegex(prose, rx)
        found = [h for h in hits(self.bundle, rx.pattern) if h.split("/", 1)[0] in {"skills", "agents", "commands"}]
        self.assertNone(found, "Claude Task tool wording (every R3 form)")

    def test_bare_named_skills_are_prefixed_wherever_they_were_named(self):
        bare = {p.parent.name for p in (REPO / "plugins" / "maister" / "skills").glob("*/SKILL.md")
                if re.search(rf"^name:\s*{re.escape(p.parent.name)}\s*$", p.read_text(encoding="utf-8"), re.M)}
        self.assertEqual(bare, set(BARE_NAMED), "the source's bare-named skills changed")
        for name in BARE_NAMED:
            with self.subTest(skill=name):
                found = [h for h in hits(self.bundle, rf"(?<![A-Za-z0-9_-]){name}(?![A-Za-z0-9_-])")
                         if h.split("/", 1)[0].split(":", 1)[0] in {"skills", "agents", "commands", "AGENTS.md"}]
                self.assertNone(found, f"bare skill ID {name}")
                skill = (self.bundle / "skills" / f"maister-{name}" / "SKILL.md").read_text(encoding="utf-8")
                self.assertRegex(skill, rf"(?m)^name: maister-{name}$")

    def test_generated_text_files_end_lines_with_lf(self):
        suffixes = {".md", ".txt", ".json", ".yaml", ".yml", ".html", ".css", ".js", ".mjs", ".ts", ".py", ".sh",
                    ".ps1", ".xml", ".svg", ".toml"}
        files = [p for p in sorted(self.bundle.rglob("*")) if p.is_file() and p.suffix.lower() in suffixes]
        self.assertGreater(len(files), 100, "the bundle's text files were not found")
        self.assertNone([str(p.relative_to(self.bundle)) for p in files if b"\r" in p.read_bytes()],
                        "files with CR line endings")

    def test_the_version_markers_and_the_scope_of_the_global_section(self):
        plugin = (self.bundle / "plugins" / "maister-compatibility" / "index.ts").read_text(encoding="utf-8")
        self.assertEqual(plugin.split("\n", 1)[0], "// maister-compatibility: side by side with Maister 3.x, v1")
        commands = sorted((self.bundle / "commands").rglob("*.md"))
        self.assertEqual(len(commands), 5)
        conv = load_converter()
        for path in commands:
            with self.subTest(command=path.stem):
                _, body = conv.parse_frontmatter(path.read_text(encoding="utf-8"))
                marker = body.splitlines()[0]
                self.assertEqual(marker, f"<!-- Maister 2.x command: {path.stem} -->")
                self.assertEqual(conv.MAISTER_ID_RE.findall(marker), [path.stem])
        scope = "This section applies to `maister-*` commands, skills and agents only."
        self.assertIn(scope, (self.bundle / "AGENTS.md").read_text(encoding="utf-8"))

    def test_plugin_root_placeholder_only_where_variable_stood(self):
        token = load_converter().PLUGIN_ROOT_PLACEHOLDER
        self.assertNotRegex(token, r"CLAUDE_PLUGIN_ROOT|CLAUDE_PROJECT_DIR")
        source = REPO / "plugins" / "maister"
        variable = re.compile(r"\$\{?CLAUDE_PLUGIN_ROOT\}?")
        expected = {}
        for path in sorted((source / "skills").rglob("*")):
            if path.is_file() and path.suffix in {".md", ".json", ".js", ".mjs", ".html", ".sh", ".yml"}:
                count = len(variable.findall(path.read_text(encoding="utf-8", errors="replace")))
                if count:
                    rel = path.relative_to(source / "skills")
                    skill_dir = rel.parts[0] if rel.parts[0].startswith("maister-") else "maister-" + rel.parts[0]
                    expected[str(Path("skills", skill_dir, *rel.parts[1:]))] = count
        self.assertTrue(expected, "the source no longer names the plugin-root variable; the check needs a new case")
        found, unquoted_args = {}, []
        for path in active_text_files(self.bundle):
            rel = path.relative_to(self.bundle)
            if rel.parts[0] not in {"skills", "agents", "commands", "AGENTS.md"}:
                continue
            for no, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                count = line.count(token)
                if count:
                    found[str(rel)] = found.get(str(rel), 0) + count
                # A token that opens a shell argument (after whitespace or `=`) must sit inside double quotes.
                if re.search(r"[\s=]" + re.escape(token), line):
                    unquoted_args.append(f"{rel}:{no}: {line.strip()[:140]}")
        self.assertEqual(found, expected, "placeholder appears somewhere the plugin-root variable did not stand")
        self.assertNone(unquoted_args, "placeholder opening a shell argument without double quotes")
        skill = (self.bundle / "skills" / "maister-mockup-studio" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn(f'node "{token}/skills/maister-mockup-studio/server/index.mjs" ', skill)


class ProbeConversionTest(unittest.TestCase):
    """Converts a copy of the source with probe lines added to one skill, and reads those lines back."""

    # (label, source line, converted line)
    PROBES = [
        *[(name,
           f"PROBE-{name} `{name}` maister:{name} maister-{name} ../{name}/references skills/{name}/SKILL.md",
           f"PROBE-{name} `maister-{name}` maister-{name} maister-{name} ../maister-{name}/references "
           f"skills/maister-{name}/SKILL.md") for name in BARE_NAMED],
        ("task folders and ordinary words",
         *["PROBE-words .maister/tasks/research/ .maister/tasks/development/ .maister/tasks/migrations/ "
           ".maister/tasks/performance/ .maister/tasks/product-design/ hold research, development, migration, "
           "performance and init work."] * 2),
        ("Explore agent value", 'PROBE-agent subagent_type: "Explore"', 'PROBE-agent agent: "explore"'),
        ("general-purpose agent value", 'PROBE-general subagent_type="general-purpose"', 'PROBE-general agent="general"'),
        ("Explore agents in prose", "PROBE-many launch 3 Explore agents and one built-in Explore subagent.",
         "PROBE-many launch 3 built-in `explore` subagents and one built-in `explore` subagent."),
        ("explore as a verb", *["PROBE-verb Explore the codebase first, then explore the tests."] * 2),
    ]

    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="maister-opencode-v2-probe-")
        source = Path(cls._tmp.name) / "src"
        shutil.copytree(REPO / "plugins" / "maister", source / "plugins" / "maister")
        skill = source / "plugins" / "maister" / "skills" / "development" / "SKILL.md"
        skill.write_text(skill.read_text(encoding="utf-8") + "\n"
                         + "\n\n".join(line for _, line, _ in cls.PROBES) + "\n", encoding="utf-8")
        cls.bundle = Path(cls._tmp.name) / "bundle"
        cls.result = subprocess.run(
            [sys.executable, "-I", str(CONVERTER), str(source), "--target", str(cls.bundle)],
            cwd=REPO, capture_output=True, text=True, timeout=300,
        )

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def test_each_written_form_is_converted_once_and_ordinary_text_is_kept(self):
        self.assertEqual(self.result.returncode, 0, self.result.stdout + self.result.stderr)
        skill = self.bundle / "skills" / "maister-development" / "SKILL.md"
        lines = skill.read_text(encoding="utf-8").splitlines()
        for label, source_line, expected in self.PROBES:
            with self.subTest(probe=label):
                marker = source_line.split(" ", 1)[0]
                self.assertEqual([line for line in lines if line.split(" ", 1)[0] == marker], [expected])


class ValidatorTest(unittest.TestCase):
    """validate() must refuse a bundle that holds a known defect."""

    @classmethod
    def setUpClass(cls):
        cls.conv = load_converter()
        cls._tmp = tempfile.TemporaryDirectory(prefix="maister-opencode-v2-validate-")
        cls.root = Path(cls._tmp.name)

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def converted(self, name: str) -> Path:
        bundle = self.root / name
        run = subprocess.run([sys.executable, "-I", str(CONVERTER), "--target", str(bundle)],
                             cwd=REPO, capture_output=True, text=True, timeout=300)
        if run.returncode != 0:
            self.skipTest("conversion fails; covered by ConvertedBundleTest")
        return bundle

    def counts(self, bundle: Path):
        return (len(list((bundle / "agents").glob("*.md"))),
                len(list((bundle / "skills").glob("*/SKILL.md"))),
                len(list((bundle / "commands").rglob("*.md"))))

    def inject(self, bundle: Path, text: str):
        skill = bundle / "skills" / "maister-development" / "SKILL.md"
        skill.write_text(skill.read_text(encoding="utf-8") + "\n" + text + "\n", encoding="utf-8")

    def assertRefused(self, text: str):
        bundle = self.converted(re.sub(r"\W+", "-", text)[:40])
        self.inject(bundle, text)
        errors = self.conv.validate(bundle, *self.counts(bundle))
        self.assertTrue(errors, f"validate() accepted a bundle holding: {text}")

    def test_refuses_doubled_prefix(self):
        self.assertRefused("Use the OpenCode skill tool - `maister-maister-implementation-verifier`")

    def test_refuses_task_tool(self):
        self.assertRefused("Use the Task tool to delegate.")

    def test_refuses_explore_agent(self):
        self.assertRefused('Use the OpenCode subagent tool with `agent="Explore"`')

    def test_refuses_plugin_root(self):
        self.assertRefused("node ${CLAUDE_PLUGIN_ROOT}/skills/x/server.mjs")

    def refusals_at_line(self, text: str):
        """Inject text as the last line of a copy of one clean bundle; return validate()'s errors
        and the `path:line` the errors must name."""
        if not hasattr(type(self), "_pristine"):
            type(self)._pristine = self.converted("pristine")
        bundle = self.root / ("copy-" + re.sub(r"\W+", "-", text)[:40])
        shutil.copytree(type(self)._pristine, bundle)
        self.inject(bundle, text)
        skill = bundle / "skills" / "maister-development" / "SKILL.md"
        lines = skill.read_text(encoding="utf-8").splitlines()
        line_no = max(i for i, line in enumerate(lines, 1) if line == text)
        return self.conv.validate(bundle, *self.counts(bundle)), f"skills/maister-development/SKILL.md:{line_no}"

    def test_refuses_a_command_or_a_plugin_without_its_version_marker(self):
        bundle = self.converted("version-markers")
        command = next((bundle / "commands").rglob("maister-reviews-code.md"))
        plugin = bundle / "plugins" / "maister-compatibility" / "index.ts"
        cases = {command: ("<!-- Maister 2.x command: maister-reviews-code -->",
                           "<!-- Maister 2.x command: maister-reviews-spec-audit -->"),
                 plugin: ("// maister-compatibility: side by side with Maister 3.x, v1", "// maister-compatibility")}
        for path, (marker, other) in cases.items():
            original = path.read_text(encoding="utf-8")
            for label, text in {"changed": original.replace(marker, other, 1),
                                "not the first line": original.replace(marker, "\n" + marker, 1)}.items():
                with self.subTest(file=path.name, marker=label):
                    path.write_text(text, encoding="utf-8")
                    errors = self.conv.validate(bundle, *self.counts(bundle))
                    self.assertTrue([e for e in errors if marker in e and path.name in e], errors)
            path.write_text(original, encoding="utf-8")
        self.assertEqual(self.conv.validate(bundle, *self.counts(bundle)), [])

    def test_refuses_unknown_maister_id_with_path_and_line(self):
        errors, where = self.refusals_at_line("Load the `maister-no-such-skill` skill with the skill tool.")
        self.assertTrue([e for e in errors if "maister-no-such-skill" in e and where in e],
                        f"no error names maister-no-such-skill at {where}: {errors}")

    def test_every_r5_defect_and_task_form_is_named_with_path_and_line(self):
        cases = [("Use the `maister-maister-development` skill.", "Doubled maister- prefix"),
                 ('Dispatch it with agent="Explore" now.', "Unknown agent 'Explore'"),
                 ("node ${CLAUDE_PLUGIN_ROOT}/skills/x/server.mjs", "Claude Code variable")]
        cases += [(form, "Task tool wording") for form in [
            "Use the `Task` tool now.", "Delegate via the Task tool.", "Launch parallel Task tools.",
            "Always use Skill/Task tools.", "Send N `Task` tool-use blocks.", "Make one Task tool call.",
            "One `Task` call per group.", "Then two Task calls.", "The Task prompt MUST include it.",
            "Keep one-Task-per-turn.", "Send `Task(G2)`, await the result."]]
        bundle = self.converted("every-defect")
        self.inject(bundle, "\n".join(text for text, _ in cases))
        lines = (bundle / "skills" / "maister-development" / "SKILL.md").read_text(encoding="utf-8").splitlines()
        errors = self.conv.validate(bundle, *self.counts(bundle))
        for text, message in cases:
            with self.subTest(text=text):
                where = f"skills/maister-development/SKILL.md:{lines.index(text) + 1}"
                self.assertTrue([e for e in errors if message in e and e.endswith(where)],
                                f"no {message!r} error at {where}: {errors}")

    def test_refuses_claude_only_leftovers_with_path_and_line(self):
        for text in ["Run it with `run_in_background: true` and read its output later.",
                     "cd ${CLAUDE_PROJECT_DIR} && npm test",
                     "subagent_type: maister-gap-analyzer"]:
            with self.subTest(text=text):
                errors, where = self.refusals_at_line(text)
                self.assertTrue([e for e in errors if where in e],
                                f"validate() did not refuse {text!r} at {where}: {errors}")


if __name__ == "__main__":
    unittest.main()
