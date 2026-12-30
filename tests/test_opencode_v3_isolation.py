"""Maister 3.x beside Maister 2.x in one OpenCode: sessions by version, questions and answers.

Run from the repository root:

    python3 -m unittest discover -s tests -p "test_opencode_v3_isolation.py"

The tests are in opencode_v3_isolation.test.mjs. They load the plugin of the generated 3.x bundle
together with the plugin of the 2.2.6 conversion, both the one the 2.x script makes now
(MAISTER2_PLUGIN) and the one it made before the two could tell sessions apart
(MAISTER2_PLUGIN_OLD, from commit 3bcb718; without that commit its test is skipped). One test copies
the whole bundle of the 2.2.6 conversion (MAISTER2_BUNDLE) beside the 3.x one.
"""
from __future__ import annotations

import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_support as support

SCRIPT_2X = "convert_maister_to_opencode_v2.py"
COMMIT_OLD_2X = "3bcb718"


class IsolationTest(unittest.TestCase):
    def plugin_of(self, script: Path, name: str) -> str:
        """The path of a file holding the plugin that a 2.x conversion script writes."""
        path = self.tmp / name
        path.write_text(support.load_script(script).PLUGIN_TS, encoding="utf-8")
        return str(path)

    def test_the_bundle(self):
        tmp = tempfile.TemporaryDirectory(prefix="maister3-isolation-")
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        support.bundle()
        whole = self.tmp / "bundle-2x"
        made = subprocess.run([sys.executable, "-I", "-B", str(support.REPO / SCRIPT_2X), "--target", str(whole)],
                              capture_output=True, text=True, timeout=600)
        self.assertEqual(made.returncode, 0, made.stdout + made.stderr)
        env = {"MAISTER2_PLUGIN": self.plugin_of(support.REPO / SCRIPT_2X, "corrected.ts"), "MAISTER2_PLUGIN_OLD": "",
               "MAISTER2_BUNDLE": str(whole)}
        if support.has_commit(COMMIT_OLD_2X):
            old = self.tmp / "old_converter.py"
            old.write_bytes(subprocess.run(["git", "-C", str(support.REPO), "show", f"{COMMIT_OLD_2X}:{SCRIPT_2X}"],
                                           capture_output=True, check=True, env=support.git_env()).stdout)
            env["MAISTER2_PLUGIN_OLD"] = self.plugin_of(old, "old.ts")
        with mock.patch.dict(os.environ, env):
            support.run_node_tests("isolation")


if __name__ == "__main__":
    unittest.main()
