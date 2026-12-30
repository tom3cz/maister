"""The finished bundle of the Maister 3.x conversion: determinism, the checks before the target is
written, --force and --models, the install scripts and the guide.

Run from the repository root:

    python3 -m unittest discover -s tests -p "test_opencode_v3_bundle.py"

The install tests use a home folder of their own, with HOME and XDG_CONFIG_HOME set there or HOME alone.
"""
from __future__ import annotations

import contextlib
import datetime
import hashlib
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_support as support

BASH = shutil.which("bash")
BACKUPS = ".opencode-maister3-backup-*"
FOREIGN = {
    "opencode/opencode.json": b'{"theme": "mine"}\n',
    "opencode/AGENTS.md": b"# My rules\n",
    "opencode/plugins/other/plugin.mjs": b"// theirs\n",
    "opencode/plugins/maister-compatibility/index.ts": b"// 2.x\n",
}


def tree(root: Path) -> dict[str, bytes | None]:
    """Every path under root, with a file's bytes (None for a folder)."""
    if not root.exists():
        return {}
    return {p.relative_to(root).as_posix(): (p.read_bytes() if p.is_file() else None) for p in sorted(root.rglob("*"))}


class CaseFolder(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory(prefix="maister3-bundle-case-")
        self.addCleanup(folder.cleanup)
        self.case = Path(folder.name).resolve()

    def convert(self, *args, path: Path | None = None) -> subprocess.CompletedProcess:
        return support.run_script(*args, path=path)


class ConversionTest(CaseFolder):
    def test_a_folder_and_a_zip_give_the_same_bytes_and_nothing_of_this_machine(self):
        first = support.bundle()
        source = support.source_31()
        archive = source
        if source.is_dir():
            archive = self.case / "maister.zip"
            with zipfile.ZipFile(archive, "w") as z:
                for path in sorted(source.rglob("*")):
                    if path.is_file():
                        z.write(path, path.relative_to(source).as_posix())
        for given, target in ((source, "again"), (archive, "zipped")):
            result = self.convert(given, "--target", self.case / target)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual(tree(self.case / target), tree(first), target)
        self.assertIn(str(self.case / "zipped"), result.stdout)

        names = {p.name for p in first.iterdir()}
        self.assertEqual(names, {"plugins", "install-maister3.sh", "Install-Maister3.ps1", "README-INSTALL.md",
                                 "VALIDATION-REPORT.md"})
        converter = support.converter()
        digest = converter.content_hash(converter.read_source(source))
        report = (first / "VALIDATION-REPORT.md").read_text(encoding="utf-8")
        changed = len(list((support.script().parent / support.KIT.name / "changes").rglob("*.diff")))
        for expected in ("Maister 3.1.0", digest, "21 commands, 22 skills, 29 agents", f"Changes applied: {changed} files"):
            self.assertIn(expected, report)
        self.assertNotIn("newer", report)

        machine = [str(Path.home()), str(support.REPO), str(source), tempfile.gettempdir(), str(first.parent)]
        given_text = b"".join(converter.read_source(source).files.values())
        today = datetime.date.today().isoformat().encode()
        for path in first.rglob("*"):
            if not path.is_file():
                continue
            data = path.read_bytes()
            for text in machine:
                # A short folder such as /tmp or /root can be part of a text of the source.
                if len(Path(text).parts) > 2:
                    self.assertNotIn(text.encode(), data, f"{path.name} names {text}")
            if today not in given_text:
                self.assertNotIn(today, data, f"{path.name} holds today's date")

    def test_a_planted_fault_leaves_no_target_and_no_temporary_folder(self):
        faults = {
            "a broken script": ("platform/jobs.mjs", lambda t: t + "\nfunction (\n", "syntax check"),
            "a broken install script": ("bundle/install-maister3.sh", lambda t: t + "\nif\n", "install-maister3.sh"),
            "a leftover name": ("platform/README.md", lambda t: t + "\nRun maister-work.\n", "a name of another Maister"),
            "an unfilled path": ("platform/jobs.mjs",
                                 lambda t: t.replace("fillPluginRoot(splitFrontmatter(fs.readFileSync(fileOf(record), 'utf8')).body, root)",
                                                     "splitFrontmatter(fs.readFileSync(fileOf(record), 'utf8')).body"),
                                 "unfilled path"),
        }
        source = support.source_31()
        for number, (fault, (name, change, said)) in enumerate(faults.items()):
            with self.subTest(fault):
                base = self.case / str(number)
                base.mkdir()
                shutil.copytree(support.script().parent / support.KIT.name, base / support.KIT.name)
                script = Path(shutil.copy(support.script(), base / support.SCRIPT.name))
                planted = base / support.KIT.name / name
                before = planted.read_text(encoding="utf-8")
                after = change(before)
                self.assertNotEqual(before, after, "the fault was not planted")
                planted.write_text(after, encoding="utf-8")
                out = base / "out"
                out.mkdir()
                result = self.convert(source, "--target", out / "deeper" / "bundle", path=script)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertIn(said, result.stderr)
                self.assertIn("Nothing was written.", result.stderr)
                self.assertEqual(list(out.iterdir()), [])

    def test_force_replaces_only_what_the_script_generates(self):
        target = self.case / "bundle"
        shutil.copytree(support.bundle(), target)
        (target / "notes.txt").write_bytes(b"mine\n")
        (target / "plugins" / "other").mkdir()
        (target / "plugins" / "other" / "plugin.mjs").write_bytes(b"// theirs\n")
        (target / "README-INSTALL.md").write_bytes(b"old\n")
        (target / "plugins" / "maister3" / "stale.md").write_bytes(b"old\n")
        refused = self.convert(support.source_31(), "--target", target)
        self.assertEqual(refused.returncode, 2, refused.stdout + refused.stderr)
        result = self.convert(support.source_31(), "--target", target, "--force")
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        expected = tree(support.bundle())
        expected.update({"notes.txt": b"mine\n", "plugins/other": None, "plugins/other/plugin.mjs": b"// theirs\n"})
        self.assertEqual(tree(target), expected)
        self.assertEqual([p.name for p in self.case.iterdir()], ["bundle"])

    def test_the_models_file_is_checked_and_put_in_byte_for_byte(self):
        models = self.case / "my-models.yml"
        # A comment may name the other version's folder: the file is the person's own text.
        given = (b"# was .maister/config.yml of maister-init\r\nsubagents:\r\n  tiers:\r\n"
                 b"    light: { opencode: qwen/qwen3-coder-flash }\r\n")
        models.write_bytes(given)
        target = self.case / "bundle"
        result = self.convert(support.source_31(), "--target", target, "--models", models)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual((target / "plugins" / "maister3" / "models.yml").read_bytes(), given)
        self.assertIn(hashlib.sha256(given).hexdigest(), (target / "VALIDATION-REPORT.md").read_text(encoding="utf-8"))

        models.write_bytes(b"subagents:\n  tiers:\n    light: { opencode: no-slash }\nprojects: {}\n")
        wrong = self.convert(support.source_31(), "--target", self.case / "wrong", "--models", models)
        self.assertEqual(wrong.returncode, 2, wrong.stdout + wrong.stderr)
        for said in (str(models), "projects", "light", "Nothing was written."):
            self.assertIn(said, wrong.stderr)
        absent = self.convert(support.source_31(), "--target", self.case / "wrong", "--models", self.case / "none.yml")
        self.assertIn("is not there", absent.stderr)
        self.assertEqual(sorted(p.name for p in self.case.iterdir()), ["bundle", "my-models.yml"])

    def test_a_move_that_fails_and_cannot_be_undone_keeps_the_replaced_files(self):
        converter = support.converter()
        real = Path.rename

        def staged(work: Path) -> Path:
            bundle = work / "bundle"
            (bundle / "plugins" / "maister3").mkdir(parents=True)
            (bundle / "plugins" / "maister3" / "plugin.mjs").write_bytes(b"new\n")
            (bundle / "README-INSTALL.md").write_bytes(b"new guide\n")
            return bundle

        def failing(*refused):
            def rename(path, to):
                if any(test(Path(path), Path(to)) for test in refused):
                    raise OSError("refused by the test")
                return real(path, to)
            return mock.patch.object(Path, "rename", rename)

        # The plugin folder, moved after the guide, cannot be placed: everything is put back.
        placing = lambda path, to: path.name == "maister3" and "bundle" in path.parts
        target = self.case / "one" / "two" / "target"
        with self.assertRaises(OSError), converter.work_folder(target) as work, failing(placing):
            converter.write_target(staged(work), target)
        self.assertEqual(list(self.case.iterdir()), [], "folders made for the target are removed again")

        # Putting the earlier guide back fails too: it stays, and the message says where.
        target = self.case / "target"
        target.mkdir()
        (target / "README-INSTALL.md").write_bytes(b"old guide\n")
        returning = lambda path, to: path.name == "README-INSTALL.md" and "maister3-replaced-" in str(path)
        with self.assertRaises(converter.PartlyWritten) as raised:
            with converter.work_folder(target) as work, failing(placing, returning):
                converter.write_target(staged(work), target)
        kept = [p for p in self.case.iterdir() if p.name.startswith("maister3-replaced-")]
        self.assertEqual(len(kept), 1)
        self.assertEqual((kept[0] / "README-INSTALL.md").read_bytes(), b"old guide\n")
        self.assertIn(str(kept[0]), str(raised.exception))
        self.assertEqual(sorted(p.name for p in self.case.iterdir()), sorted([kept[0].name, "target"]))

        errors = io.StringIO()
        with mock.patch.object(converter, "convert", side_effect=raised.exception), \
                mock.patch.object(sys, "argv", ["convert"]), contextlib.redirect_stderr(errors):
            self.assertEqual(converter.main(), 2)
        self.assertIn(str(kept[0]), errors.getvalue())
        self.assertNotIn("Nothing was written", errors.getvalue())


@unittest.skipUnless(BASH, "bash is not available")
class BashInstallerTest(CaseFolder):
    def setUp(self):
        super().setUp()
        self.home = self.case / "home"
        self.home.mkdir()
        self.script = support.bundle() / "install-maister3.sh"
        self.plugin = tree(support.bundle() / "plugins" / "maister3")

    def install(self, xdg: Path | None, *args: str) -> subprocess.CompletedProcess:
        env = {"HOME": str(self.home), "PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LANG": "C.UTF-8"}
        if xdg is not None:
            env["XDG_CONFIG_HOME"] = str(xdg)
        return subprocess.run([BASH, str(self.script), *args], env=env, capture_output=True, text=True, timeout=120)

    def seed(self, config: Path) -> None:
        for name, data in FOREIGN.items():
            (config / name).parent.mkdir(parents=True, exist_ok=True)
            (config / name).write_bytes(data)

    def assertForeignKept(self, config: Path) -> None:
        for name, data in FOREIGN.items():
            self.assertEqual((config / name).read_bytes(), data, name)

    def test_it_copies_the_plugin_and_moves_an_earlier_copy_to_a_backup(self):
        for xdg in (self.case / "x dg", None):
            with self.subTest(xdg=xdg):
                config = xdg or self.home / ".config"
                self.seed(config)
                installed = config / "opencode" / "plugins" / "maister3"
                before = set(self.home.glob(BACKUPS))
                first = self.install(xdg)
                self.assertEqual(first.returncode, 0, first.stdout + first.stderr)
                self.assertEqual(tree(installed), self.plugin)
                self.assertEqual(set(self.home.glob(BACKUPS)), before, "a first install needs no backup")
                self.assertIn("opencode service restart", first.stdout)

                (installed / "mine.txt").write_bytes(b"added by hand\n")
                again = self.install(xdg)
                self.assertEqual(again.returncode, 0, again.stdout + again.stderr)
                self.assertEqual(tree(installed), self.plugin)
                made = sorted(set(self.home.glob(BACKUPS)) - before)
                self.assertEqual(len(made), 1, again.stdout)
                self.assertEqual((made[0] / "maister3" / "mine.txt").read_bytes(), b"added by hand\n")
                self.assertIn(str(made[0]), again.stdout)
                self.assertEqual(sorted(p.name for p in (config / "opencode" / "plugins").iterdir()),
                                 ["maister-compatibility", "maister3", "other"])
                self.assertEqual(sorted(p.name for p in (config / "opencode").iterdir()),
                                 ["AGENTS.md", "opencode.json", "plugins"])
                self.assertForeignKept(config)

    def test_remove_moves_the_folder_away_and_a_second_run_says_there_is_nothing(self):
        config = self.case / "xdg"
        self.seed(config)
        installed = config / "opencode" / "plugins" / "maister3"
        self.assertEqual(self.install(config).returncode, 0)
        removed = self.install(config, "--remove")
        self.assertEqual(removed.returncode, 0, removed.stdout + removed.stderr)
        self.assertFalse(installed.exists())
        made = list(self.home.glob(BACKUPS))
        self.assertEqual(len(made), 1)
        self.assertEqual(tree(made[0] / "maister3"), self.plugin)
        after = tree(self.case)
        second = self.install(config, "--remove")
        self.assertEqual(second.returncode, 0, second.stdout + second.stderr)
        self.assertIn("nothing to remove", second.stdout)
        self.assertEqual(tree(self.case), after)
        wrong = self.install(config, "--force")
        self.assertEqual(wrong.returncode, 2)
        self.assertEqual(tree(self.case), after)
        self.assertForeignKept(config)


class TextTest(CaseFolder):
    def test_the_powershell_script_uses_the_same_places_and_literal_paths(self):
        text = (support.bundle() / "Install-Maister3.ps1").read_text(encoding="utf-8")
        code = "\n".join(line for line in text.splitlines() if not line.lstrip().startswith("#"))
        for place in ("XDG_CONFIG_HOME", "'.config'", "'opencode'", "'plugins'", "'maister3'",
                      ".opencode-maister3-backup-", "[switch]$Remove", "nothing to remove",
                      "opencode service restart"):
            self.assertIn(place, code)
        commands = re.compile(r"\b(Test-Path|Get-Item|Get-ChildItem|Move-Item|Copy-Item|Remove-Item)\b(?!\s+-LiteralPath)")
        self.assertEqual(commands.findall(code), [])
        self.assertNotRegex(code, r"New-Item|Set-Content|Out-File|WriteAllText")
        for configuration in ("opencode.json", "AGENTS.md", "config.yml"):
            self.assertNotIn(configuration, text)

    def test_the_guide_holds_what_a_person_needs(self):
        guide = (support.bundle() / "README-INSTALL.md").read_text(encoding="utf-8")
        flat = " ".join(guide.split())
        for expected in (
                "plugins/maister3/", "~/.config/opencode/plugins/", "XDG_CONFIG_HOME",
                "bash install-maister3.sh", "--remove", "./Install-Maister3.ps1", "-Remove",
                "~/.opencode-maister3-backup-", "opencode service restart", "Maister 2.x", ".maister3/",
                "--models", "qwen/", "project-analyzer", "test-suite-runner", "spec-auditor",
                "task-group-implementer", "`explore`", "`general`", '"agents"', "`cmd`", "PowerShell",
                "`rules:`", "`--at=", "gpt-5-1", "Pause here", "2.2.6", "Claude Code",
                "Check an install on Windows by hand"):
            self.assertIn(expected, flat)
        for agent in ("html-companion-writer", "question-reader", "task-classifier", "spec-conformance-review",
                      "code-risk-review", "simplicity-review"):
            self.assertIn(f"`{agent}`", guide)


if __name__ == "__main__":
    unittest.main()
