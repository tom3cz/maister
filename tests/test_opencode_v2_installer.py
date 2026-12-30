"""Installer checks for the bundle convert_maister_to_opencode_v2.py writes.

Runs the bash installer against a temporary OpenCode configuration with HOME always
a temporary folder and XDG_CONFIG_HOME either a temporary folder or unset, and reads
the PowerShell installer statically. Run from the repository root:

    python3 -m unittest -v tests.test_opencode_v2_installer
"""
from __future__ import annotations

import importlib.util
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONVERTER = REPO / "convert_maister_to_opencode_v2.py"
BASH = shutil.which("bash")
NODE = shutil.which("node")
HARNESS = REPO / "tests" / "opencode_v2_plugin_harness.mjs"
BACKUP_RE = re.compile(r"^\.opencode-maister-backup-\d{8}-\d{6}(?:-\d+)?$")
RESTART_LINE = "close OpenCode, run `opencode service restart`, then start OpenCode"

FOREIGN_AGENT = b"---\ndescription: my own agent\nmode: subagent\n---\n\nKeep me.\n"
FOREIGN_SKILL = b"---\nname: my-skill\ndescription: mine\n---\n\nMine.\n"
OLD_COMMAND = b"---\ndescription: old work command\n---\n\nOld.\n"
USER_AGENTS_MD = "# My rules\n\nAlways be kind.\n"
FOREIGN_CONFIG = {
    "$schema": "https://opencode.ai/config.json",
    "theme": "my-theme",
    "mcp": {"servers": {"mine": {"type": "local", "command": ["my-server"]}}},
    "experimental": {"my_flag": 7},
}


def load_converter():
    spec = importlib.util.spec_from_file_location("converter_v2_installer", CONVERTER)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def snapshot(root: Path) -> dict[str, bytes | None]:
    """Every path under root, with a file's bytes (None for a folder)."""
    if not root.exists():
        return {}
    return {str(p.relative_to(root)): (p.read_bytes() if p.is_file() else None) for p in sorted(root.rglob("*"))}


def backups(home: Path) -> list[Path]:
    return sorted(p for p in home.iterdir() if BACKUP_RE.match(p.name))


@unittest.skipUnless(BASH, "bash is not available")
class BashInstallerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmp = tempfile.TemporaryDirectory(prefix="maister-opencode-v2-installer-")
        cls.bundle = Path(cls._tmp.name) / "bundle"
        result = subprocess.run(
            [sys.executable, "-I", str(CONVERTER), "--target", str(cls.bundle)],
            cwd=REPO, capture_output=True, text=True, timeout=300,
        )
        if result.returncode != 0:
            raise RuntimeError("conversion failed:\n" + result.stdout + result.stderr)
        cls.token = load_converter().PLUGIN_ROOT_PLACEHOLDER

    @classmethod
    def tearDownClass(cls):
        cls._tmp.cleanup()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="maister-installer-case-")
        self.addCleanup(tmp.cleanup)
        self.case = Path(tmp.name)
        self.home = self.case / "home"
        self.home.mkdir()

    def seed(self, config: Path, config_name: str = "opencode.json", config_text: str | None = None) -> None:
        """A configuration as a person has it: foreign files, an old Maister set and a foreign key."""
        (config / "agents").mkdir(parents=True)
        (config / "agents" / "my-agent.md").write_bytes(FOREIGN_AGENT)
        (config / "agents" / "maister-dropped-agent.md").write_bytes(b"old maister agent\n")
        (config / "skills" / "my-skill").mkdir(parents=True)
        (config / "skills" / "my-skill" / "SKILL.md").write_bytes(FOREIGN_SKILL)
        (config / "skills" / "maister-dropped-skill").mkdir()
        (config / "skills" / "maister-dropped-skill" / "SKILL.md").write_bytes(b"old\n")
        (config / "commands").mkdir()
        (config / "commands" / "maister-work.md").write_bytes(OLD_COMMAND)
        (config / "plugins").mkdir()
        (config / "plugins" / "maister-compatibility.ts").write_bytes(b"// old flat plugin\n")
        (config / "AGENTS.md").write_text(
            USER_AGENTS_MD + "\n<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->\nold section\n"
            "<!-- END MAISTER OPENCODE COMPATIBILITY -->\n\n## After\nKeep this too.\n", encoding="utf-8")
        text = config_text if config_text is not None else json.dumps(FOREIGN_CONFIG, indent=2) + "\n"
        (config / config_name).write_text(text, encoding="utf-8")

    def install(self, xdg: Path | None, path_env: str | None = None, *args: str) -> subprocess.CompletedProcess:
        env = {
            "HOME": str(self.home),
            "PATH": path_env if path_env is not None else os.environ.get("PATH", "/usr/bin:/bin"),
            "LANG": "C.UTF-8",
        }
        if xdg is not None:
            env["XDG_CONFIG_HOME"] = str(xdg)
        return subprocess.run([BASH, str(self.bundle / "install-maister.sh"), *args],
                              env=env, capture_output=True, text=True, timeout=120)

    def assertInstalled(self, config: Path, result: subprocess.CompletedProcess) -> None:
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        bundle_agents = {p.name for p in (self.bundle / "agents").glob("*.md")}
        bundle_skills = {p.name for p in (self.bundle / "skills").iterdir() if p.is_dir()}
        bundle_commands = {str(p.relative_to(self.bundle / "commands")) for p in (self.bundle / "commands").rglob("*.md")}
        self.assertEqual({p.name for p in (config / "agents").glob("maister-*.md")}, bundle_agents)
        self.assertEqual({p.name for p in (config / "skills").glob("maister-*")}, bundle_skills)
        self.assertEqual({str(p.relative_to(config / "commands")) for p in (config / "commands").rglob("maister-*.md")},
                         bundle_commands)
        self.assertEqual(sorted(p.name for p in (config / "plugins").iterdir()), ["maister-compatibility"])
        self.assertEqual((config / "plugins" / "maister-compatibility" / "index.ts").read_bytes(),
                         (self.bundle / "plugins" / "maister-compatibility" / "index.ts").read_bytes())
        # Foreign files are byte-identical.
        self.assertEqual((config / "agents" / "my-agent.md").read_bytes(), FOREIGN_AGENT)
        self.assertEqual((config / "skills" / "my-skill" / "SKILL.md").read_bytes(), FOREIGN_SKILL)
        # Foreign keys are unchanged; only the Maister keys are merged.
        cfg = json.loads((config / "opencode.json").read_text(encoding="utf-8"))
        self.assertEqual(cfg["theme"], FOREIGN_CONFIG["theme"])
        self.assertEqual(cfg["$schema"], FOREIGN_CONFIG["$schema"])
        self.assertEqual(cfg["mcp"]["servers"]["mine"], FOREIGN_CONFIG["mcp"]["servers"]["mine"])
        self.assertEqual(cfg["experimental"]["my_flag"], 7)
        self.assertIs(cfg["experimental"]["todo"], True)
        self.assertEqual(cfg["experimental"]["subagent_depth"], 2)
        incoming = json.loads((self.bundle / "opencode.json").read_text(encoding="utf-8"))
        for name, server in incoming["mcp"]["servers"].items():
            self.assertEqual(cfg["mcp"]["servers"][name], server)
        self.assertEqual(set(cfg), set(FOREIGN_CONFIG))
        # AGENTS.md: one marked section, holding the bundle's text; the rest of the file kept.
        agents_md = (config / "AGENTS.md").read_text(encoding="utf-8")
        self.assertTrue(agents_md.startswith(USER_AGENTS_MD))
        self.assertIn("## After\nKeep this too.\n", agents_md)
        self.assertEqual(agents_md.count("<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->"), 1)
        self.assertNotIn("old section", agents_md)
        self.assertIn((self.bundle / "AGENTS.md").read_text(encoding="utf-8").strip(), agents_md)
        # The placeholder is replaced by the configuration folder everywhere.
        leftovers = [str(p) for p in config.rglob("*") if p.is_file() and self.token.encode() in p.read_bytes()]
        self.assertEqual(leftovers, [], "placeholder token remains")
        skill = (config / "skills" / "maister-mockup-studio" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn(f'node "{config}/skills/maister-mockup-studio/server/index.mjs" ', skill)
        self.assertIn(RESTART_LINE, result.stdout)

    def test_install_replaces_maister_set_keeps_foreign_files_and_backs_up_in_home(self):
        xdg = self.case / "xdg"
        config = xdg / "opencode"
        self.seed(config)
        result = self.install(xdg)
        self.assertInstalled(config, result)
        self.assertFalse((config / "commands" / "maister-work.md").exists())
        self.assertFalse((config / "agents" / "maister-dropped-agent.md").exists())
        self.assertFalse((config / "skills" / "maister-dropped-skill").exists())
        self.assertFalse((config / "plugins" / "maister-compatibility.ts").exists())
        found = backups(self.home)
        self.assertEqual(len(found), 1, list(self.home.iterdir()))
        backup = found[0]
        self.assertIn(str(backup), result.stdout)
        self.assertEqual((backup / "commands" / "maister-work.md").read_bytes(), OLD_COMMAND)
        self.assertTrue((backup / "agents" / "maister-dropped-agent.md").is_file())
        self.assertTrue((backup / "skills" / "maister-dropped-skill" / "SKILL.md").is_file())
        self.assertTrue((backup / "plugins" / "maister-compatibility.ts").is_file())
        self.assertEqual(json.loads((backup / "opencode.json").read_text(encoding="utf-8")), FOREIGN_CONFIG)
        self.assertIn("old section", (backup / "AGENTS.md").read_text(encoding="utf-8"))
        self.assertFalse((backup / "agents" / "my-agent.md").exists(), "a foreign file was backed up as Maister's")

    @unittest.skipUnless(NODE, "Node.js is not installed; the plugin harness needs it")
    def test_after_the_install_the_plugin_rules_still_name_the_placeholder(self):
        xdg = self.case / "xdg"
        result = self.install(xdg)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        work = self.case / "harness"
        work.mkdir()
        scenario = {"steps": [
            {"op": "tool", "sessionID": "main", "tool": "skill", "input": {"id": "maister-mockup-studio"}},
            {"op": "context", "sessionID": "main", "agent": "build"},
        ]}
        plugin = xdg / "opencode" / "plugins" / "maister-compatibility" / "index.ts"
        run = subprocess.run([NODE, "--no-warnings", str(HARNESS), str(plugin), str(work)],
                             input=json.dumps(scenario), capture_output=True, text=True, timeout=60)
        self.assertEqual(run.returncode, 0, run.stderr)
        rules = json.loads(run.stdout)["results"][-1][0]
        self.assertIn(f"{self.token} stands for that folder", rules)

    def test_second_run_leaves_one_set_and_a_suffixed_second_backup(self):
        xdg = self.case / "xdg"
        config = xdg / "opencode"
        self.seed(config)
        self.assertInstalled(config, self.install(xdg))
        first = backups(self.home)
        self.assertEqual(len(first), 1)
        # Take the names the second run can pick in the next seconds, so it must add a numeric suffix.
        now = time.time()
        taken = [self.home / f".opencode-maister-backup-{time.strftime('%Y%m%d-%H%M%S', time.localtime(now + s))}"
                 for s in range(0, 8)]
        for path in taken:
            path.mkdir(exist_ok=True)
        result = self.install(xdg)
        self.assertInstalled(config, result)
        second = [p for p in backups(self.home) if p not in first and p not in taken]
        self.assertEqual(len(second), 1, [p.name for p in backups(self.home)])
        self.assertRegex(second[0].name, r"-\d{6}-\d+$")
        self.assertTrue(any(second[0].name.startswith(t.name + "-") for t in taken))
        self.assertIn(str(second[0]), result.stdout)
        self.assertTrue((second[0] / "agents" / "maister-code-reviewer.md").is_file())
        for path in taken:
            if path != first[0]:
                self.assertEqual(list(path.iterdir()), [], f"an existing folder was reused: {path}")

    def test_conflicting_values_need_force_which_keeps_the_other_keys(self):
        xdg = self.case / "xdg"
        config = xdg / "opencode"
        mine = FOREIGN_CONFIG["mcp"]["servers"]["mine"]
        conflicting = dict(FOREIGN_CONFIG,
                           mcp={"servers": {"mine": mine,
                                            "playwright": {"type": "local", "command": ["my-playwright"]}}},
                           experimental={"my_flag": 7, "subagent_depth": 1})
        self.seed(config, config_text=json.dumps(conflicting, indent=2) + "\n")
        before = snapshot(config)
        refused = self.install(xdg)
        self.assertNotEqual(refused.returncode, 0, refused.stdout)
        for named in ("playwright", "subagent_depth", "--force"):
            self.assertIn(named, refused.stderr)
        self.assertEqual(snapshot(config), before, "the configuration changed")
        self.assertEqual(backups(self.home), [], "a backup was made")
        self.assertInstalled(config, self.install(xdg, None, "--force"))
        backup = backups(self.home)[0]
        self.assertEqual(json.loads((backup / "opencode.json").read_text(encoding="utf-8")), conflicting)

    def test_without_xdg_config_home_a_comment_free_jsonc_is_merged_under_home(self):
        config = self.home / ".config" / "opencode"
        self.seed(config, "opencode.jsonc")
        result = self.install(None)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertFalse((config / "opencode.json").exists(), "a second configuration file was created")
        merged = json.loads((config / "opencode.jsonc").read_text(encoding="utf-8"))
        self.assertEqual(merged["theme"], FOREIGN_CONFIG["theme"])
        self.assertEqual(set(merged["mcp"]["servers"]), {"mine", "playwright"})
        self.assertEqual(merged["experimental"], {"my_flag": 7, "todo": True, "subagent_depth": 2})
        skill = (config / "skills" / "maister-mockup-studio" / "SKILL.md").read_text(encoding="utf-8")
        self.assertIn(f'node "{config}/skills/maister-mockup-studio/server/index.mjs" ', skill)
        found = backups(self.home)
        self.assertEqual(len(found), 1, list(self.home.iterdir()))
        self.assertEqual(json.loads((found[0] / "opencode.jsonc").read_text(encoding="utf-8")), FOREIGN_CONFIG)

    def test_installer_has_mode_0755_and_lf_endings(self):
        script = self.bundle / "install-maister.sh"
        self.assertEqual(stat.S_IMODE(script.stat().st_mode), 0o755)
        data = script.read_bytes()
        self.assertNotIn(b"\r", data)
        self.assertTrue(data.startswith(b"#!/usr/bin/env bash\n"))
        self.assertIn(b"set -euo pipefail", data)

    def test_refusals_happen_before_any_change(self):
        cases = {
            'double quote in the path': ('x"q', "opencode.json", None, '"'),
            "dollar in the path": ("x$q", "opencode.json", None, "$"),
            "backtick in the path": ("x`q", "opencode.json", None, "`"),
            "commented opencode.jsonc": ("xdg", "opencode.jsonc",
                                         '{\n  // my settings\n  "theme": "my-theme"\n}\n', "subagent_depth"),
            "invalid JSON": ("xdg", "opencode.json", '{"theme": "my-theme",,}\n', "JSON"),
        }
        for label, (folder, name, text, expected) in cases.items():
            with self.subTest(label):
                xdg = self.case / label.replace(" ", "-") / folder
                config = xdg / "opencode"
                self.seed(config, name, text)
                before = snapshot(config)
                result = self.install(xdg)
                self.assertNotEqual(result.returncode, 0, result.stdout)
                self.assertIn(expected, result.stdout + result.stderr)
                self.assertEqual(snapshot(config), before, "the configuration changed")
                self.assertEqual(backups(self.home), [], "a backup was made")
        # The commented file's refusal names the keys to add by hand.
        jsonc = self.install(self.case / "commented-opencode.jsonc" / "xdg")
        for key in ('"mcp"', '"servers"', '"playwright"', '"todo"', '"subagent_depth"'):
            self.assertIn(key, jsonc.stdout + jsonc.stderr)

    def test_missing_python3_stops_before_any_change(self):
        xdg = self.case / "xdg"
        config = xdg / "opencode"
        self.seed(config)
        before = snapshot(config)
        empty_path = self.case / "no-python-bin"
        empty_path.mkdir()
        result = self.install(xdg, str(empty_path))
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("python3", result.stderr)
        self.assertEqual(snapshot(config), before)
        self.assertEqual(backups(self.home), [])


class PowerShellInstallerTest(unittest.TestCase):
    def test_powershell_installer_statically(self):
        converter = load_converter()
        ps1 = converter.INSTALL_PS1
        literals = re.findall(r"'[^'\n]*'|\"[^\"\n]*\"", ps1)
        self.assertEqual([s for s in literals if "\\" in s], [], "backslash in a string literal")
        self.assertNotRegex(ps1, r"Test-Path[^\n]*-and -not \$Force", "skip-if-exists branch")
        self.assertNotIn("Skipping existing", ps1)
        self.assertNotIn("leaving it unchanged", ps1)
        self.assertIn("$env:XDG_CONFIG_HOME", ps1)
        self.assertIn(converter.PLUGIN_ROOT_PLACEHOLDER, ps1)
        self.assertIn("opencode.jsonc", ps1)
        self.assertIn(".opencode-maister-backup-", ps1)
        self.assertIn(RESTART_LINE, ps1)
        self.assertNotRegex(ps1, r"CLAUDE_PLUGIN_ROOT|CLAUDE_PROJECT_DIR|maister-maister-")
        # A failure part-way says where the backup is and exits non-zero, as the bash manager does (R21).
        before, changes = ps1.split("try {\n  New-Item -ItemType Directory -Force -Path $dst", 1)
        changes, handler = changes.split("\n} catch {\n", 1)
        self.assertNotRegex(before, r"(?m)^foreach .*\{ .*(Backup-Path|Remove-Managed) ", "a change outside the try block")
        for change in ("Backup-Path $path", "Remove-Managed $path", "Copy-Item", "WriteAllText($configTo"):
            self.assertIn(change, changes)
        handler = handler.split("\n}\n", 1)[0]
        self.assertIn("stopped part-way: $($_.Exception.Message)", handler)
        self.assertIn("if ($backup) { \" The replaced files are backed up in $backup.\" }", handler)
        self.assertIn("exit 1", handler)


if __name__ == "__main__":
    unittest.main()
