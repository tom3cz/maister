"""Models of the Maister 3.x bundle: its own models.yml, the order of the layers and the hidden copies.

Run from the repository root:

    python3 -m unittest discover -s tests -p "test_opencode_v3_models.py"

The tests are in opencode_v3_models.test.mjs and run on the generated bundle.
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_support as support


class ModelsTest(unittest.TestCase):
    def test_the_bundle(self):
        support.run_node_tests("models")


if __name__ == "__main__":
    unittest.main()
