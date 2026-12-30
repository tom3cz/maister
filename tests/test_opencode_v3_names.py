"""Generator, names and project folder of convert_maister3_to_opencode_v2.py.

Run from the repository root:

    python3 -m unittest discover -s tests -p "test_opencode_v3_names.py"

The tests of the plugin and the engine are in opencode_v3_names.test.mjs and run on the bundle.
"""
from __future__ import annotations

import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_support as support


def kit() -> Path:
    """The changes folder the bundle was made with, also when the tests run on a working copy."""
    return support.script().parent / support.KIT.name


class NamesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="maister3-names-")
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)

    def script_with(self, change) -> Path:
        """A copy of the script beside a changes folder that `change` has altered."""
        folder = self.tmp / "changed"
        shutil.copytree(kit(), folder / support.KIT.name)
        change(folder / support.KIT.name)
        return Path(shutil.copy(support.script(), folder / support.SCRIPT.name))

    def test_the_bundle(self):
        support.bundle()
        with mock.patch.dict(os.environ, MAISTER3_KIT=str(kit())):
            support.run_node_tests("names")

    def test_no_diff_names_the_project_folder_of_3x(self):
        diffs = sorted((kit() / "changes").rglob("*.diff"))
        self.assertTrue(diffs)
        self.assertEqual([p.name for p in diffs if ".maister3" in p.read_text(encoding="utf-8")], [])

    def test_the_source_is_reported_by_version_and_content_hash(self):
        source, converter = support.source_31(), support.converter()
        read = converter.read_source(source)
        done = support.run_script(source, "--target", self.tmp / "out")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertRegex(done.stdout, rf"Maister 3\.1\.0, content SHA-256 {converter.content_hash(read)}\b")
        other = converter.Source({**read.files, "lib/host.mjs": b"x"}, read.version, read.description)
        self.assertNotEqual(converter.content_hash(other), converter.content_hash(read))
        self.assertEqual([p.name for p in (self.tmp / "out/plugins").iterdir()], ["maister3"])

    def test_a_faulty_part_stops_the_conversion_and_the_target_stays_as_it_was(self):
        def leftover(folder):
            with (folder / "platform/README.md").open("a", encoding="utf-8") as readme:
                readme.write("\nType /maister-init.\n")

        def gone_passage(folder):
            path = folder / "platform/passages.json"
            path.write_text(path.read_text(encoding="utf-8").replace('"ordinal": 1,', '"ordinal": 9,', 1), encoding="utf-8")

        cases = {
            "a leftover name": (leftover, r"README\.md:\d+: .*maister-init"),
            "a passage that is gone": (gone_passage, r"passages\.json"),
            "no changes": (lambda folder: shutil.rmtree(folder / "changes"), r"changes holds no changes"),
        }
        target = self.tmp / "out"
        (target / "plugins/maister3").mkdir(parents=True)
        (target / "plugins/maister3/old.txt").write_text("earlier bundle")
        for why, (change, message) in cases.items():
            with self.subTest(why):
                result = support.run_script(support.source_31(), "--target", target, "--force", path=self.script_with(change))
                shutil.rmtree(self.tmp / "changed")
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertRegex(result.stderr, message)
                self.assertNotIn("Traceback", result.stderr)
                left = [p.relative_to(target).as_posix() for p in target.rglob("*") if p.is_file()]
                self.assertEqual(left, ["plugins/maister3/old.txt"])
                self.assertEqual([p.name for p in self.tmp.iterdir()], ["out"])


if __name__ == "__main__":
    unittest.main()
