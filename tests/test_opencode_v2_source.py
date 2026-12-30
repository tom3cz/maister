"""Source search check for convert_maister_to_opencode_v2.py.

The plugin folder is found first and only that folder is listed and read. Each case builds its
own source folder in a temporary directory from the repository's plugin. Run from the repository root:

    python3 -m unittest discover -s tests -p "test_opencode_v2_source.py"
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
CONVERTER = REPO / "convert_maister_to_opencode_v2.py"
PLUGIN = REPO / "plugins" / "maister"
# Holds the source path and the plugin's place in it, so it differs from one layout to another.
REPORT = "VALIDATION-REPORT.md"


def copy_plugin(to: Path) -> None:
    shutil.copytree(PLUGIN, to, ignore=shutil.ignore_patterns("__pycache__"))


def write_marketplace(repository: Path, source: str) -> None:
    manifest = repository / ".claude-plugin" / "marketplace.json"
    manifest.parent.mkdir(parents=True)
    manifest.write_text(json.dumps({"plugins": [{"name": "maister", "source": source}]}), encoding="utf-8")


def make_very_deep_folder(parent: Path) -> None:
    """A folder whose full path is longer than the system accepts, made one level at a time."""
    parent.mkdir(parents=True)
    handle = os.open(parent, os.O_RDONLY)
    try:
        for _ in range(30):
            name = "d" * 200
            os.mkdir(name, dir_fd=handle)
            below = os.open(name, os.O_RDONLY, dir_fd=handle)
            os.close(handle)
            handle = below
        os.close(os.open("leaf.txt", os.O_WRONLY | os.O_CREAT, dir_fd=handle))
    finally:
        os.close(handle)


class SourceSearchTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="maister-source-")
        self.addCleanup(temporary.cleanup)
        self.tmp = Path(temporary.name)

    def convert(self, source: Path, name: str = "bundle"):
        bundle = self.tmp / "out" / name
        result = subprocess.run(
            [sys.executable, "-I", "-B", str(CONVERTER), str(source), "--target", str(bundle)],
            capture_output=True, text=True, timeout=300,
        )
        return result, bundle

    def bundle_files(self, bundle: Path, root: str) -> dict[str, bytes]:
        """The bundle's files, with the plugin's place taken out of the converted-source/ paths."""
        mirror = "converted-source/" + root
        files = {}
        for path in bundle.rglob("*"):
            relative = path.relative_to(bundle).as_posix()
            if not path.is_file() or relative == REPORT:
                continue
            if relative.startswith("converted-source/"):
                self.assertTrue(relative.startswith(mirror), f"{relative} is not below {mirror}")
                relative = "converted-source/" + relative[len(mirror):]
            files[relative] = path.read_bytes()
        return files

    def test_a_very_deep_folder_under_dot_maister_does_not_stop_the_conversion(self):
        repository = self.tmp / "repository"
        write_marketplace(repository, "./plugins/maister")
        copy_plugin(repository / "plugins" / "maister")
        make_very_deep_folder(repository / ".maister" / "tasks")
        result, bundle = self.convert(repository)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((bundle / "converted-source" / "plugins" / "maister" / "agents").is_dir())

    def test_every_layout_gives_the_same_bundle(self):
        marketplace = self.tmp / "marketplace"
        write_marketplace(marketplace, "./elsewhere/claude")
        copy_plugin(marketplace / "elsewhere" / "claude")
        itself = self.tmp / "itself"
        copy_plugin(itself)
        repository = self.tmp / "repository"
        copy_plugin(repository / "plugins" / "maister")
        unpacked = self.tmp / "unpacked"
        copy_plugin(unpacked / "maister-main" / "plugins" / "maister")
        layouts = {
            "marketplace": (marketplace, "elsewhere/claude/"),
            "itself": (itself, ""),
            "repository": (repository, "plugins/maister/"),
            "unpacked": (unpacked, "maister-main/plugins/maister/"),
        }
        bundles = {}
        for name, (source, root) in layouts.items():
            result, bundle = self.convert(source, name)
            self.assertEqual(result.returncode, 0, f"{name}: {result.stdout}{result.stderr}")
            bundles[name] = self.bundle_files(bundle, root)
        for name, files in bundles.items():
            self.assertEqual(sorted(files), sorted(bundles["itself"]), name)
            differing = [path for path in files if files[path] != bundles["itself"][path]]
            self.assertEqual(differing, [], name)

    def test_a_plugin_below_a_dot_folder_is_never_considered(self):
        source = self.tmp / "source"
        copy_plugin(source / "maister-main")
        copy_plugin(source / ".copy")
        copy_plugin(source / ".cache" / "plugins" / "maister")
        result, bundle = self.convert(source)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertTrue((bundle / "converted-source" / "maister-main" / "agents").is_dir())
        self.assertFalse((bundle / "converted-source" / ".copy").exists())
        self.assertFalse((bundle / "converted-source" / ".cache").exists())

    def test_a_folder_with_no_plugin_stops_with_a_message(self):
        source = self.tmp / "source"
        (source / "docs").mkdir(parents=True)
        (source / "docs" / "README.md").write_text("Not a plugin.\n", encoding="utf-8")
        result, bundle = self.convert(source)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Could not identify exactly one Maister Claude Code plugin", result.stdout + result.stderr)
        self.assertFalse(bundle.exists())


if __name__ == "__main__":
    unittest.main()
