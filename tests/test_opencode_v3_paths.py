"""Paths of the Maister 3.x bundle: how the plugin and the engine put their own folder into every text.

Run from the repository root:

    python3 -m unittest discover -s tests -p "test_opencode_v3_paths.py"

The tests are in opencode_v3_paths.test.mjs and run on the generated bundle.
"""
from __future__ import annotations

import os
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_support as support


class PathsTest(unittest.TestCase):
    def test_the_bundle(self):
        support.bundle()
        # The changes folder the bundle was made with, also when the tests run on a working copy.
        with mock.patch.dict(os.environ, MAISTER3_KIT=str(support.script().parent / support.KIT.name)):
            support.run_node_tests("paths")


if __name__ == "__main__":
    unittest.main()
