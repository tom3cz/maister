"""AGENTS.md sections of the Maister 3.x bundle: each version's documentation section, and what its agents do with it.

Run from the repository root:

    PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests -p "test_opencode_v3_agents_md.py"

The tests read the text of the generated bundle. They need the 3.1.0 source (commit 2e432e7, or the
folder or ZIP named by MAISTER31_SOURCE) and Node.js, as the other bundle tests do.
"""
from __future__ import annotations

import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_support as support

REPO = support.REPO
PLUGIN_3X = "plugins/maister3"
TEMPLATE = "skills/docs-manager/references/claude-md-template.md"
DOC_HEADING = "## Maister 3 Documentation & Standards"
WORKFLOW_HEADING = "## Maister 3 Workflows"
PATH_3X = "@.maister3/docs/INDEX.md"
OTHER_HEADINGS = ("## Project Documentation & Standards", "## Maister Workflows")
OTHER_MARKERS = (*OTHER_HEADINGS, "another Maister version", "another version's section")
REPLACING_WORDS = re.compile(r"\b(replace|replaces|replacing|merge|merges|merging|overwrite|overwrites|"
                             r"rewrite|rewrites|fold|folds|folding|migrate|migrates|take over)\b", re.I)


def bundle_text(relative: str) -> str:
    return (support.bundle() / PLUGIN_3X / relative).read_text(encoding="utf-8")


def fenced_block(text: str) -> str:
    """The body of the first ```markdown block: the section the template tells the agent to add."""
    match = re.search(r"```markdown\n(.*?)\n```", text, re.S)
    if match is None:
        raise AssertionError("the template holds no ```markdown block")
    return match.group(1)


def level_two_sections(block: str) -> dict[str, str]:
    """Each `## ` heading of the block with the text under it, up to the next `## ` heading."""
    sections: dict[str, str] = {}
    heading = None
    for line in block.splitlines():
        if line.startswith("## "):
            heading = line
            sections[heading] = ""
        elif heading is not None:
            sections[heading] += line + "\n"
    return sections


def operation(text: str, heading: str) -> str:
    """The text of one `### ` operation of docs-manager, from its heading to the next `---` rule."""
    start = text.index(heading)
    end = text.find("\n---", start)
    return text[start:end if end != -1 else None]


class AgentsMdTest(unittest.TestCase):
    def test_the_template_has_the_two_headings_and_each_section_names_its_own_path(self):
        block = fenced_block(bundle_text(TEMPLATE))
        sections = level_two_sections(block)
        self.assertEqual(list(sections), [DOC_HEADING, WORKFLOW_HEADING])
        documentation = sections[DOC_HEADING]
        self.assertIn(PATH_3X, documentation)
        self.assertIn("/maister3-", documentation, "the section must say which commands' work it governs")
        self.assertNotIn(PATH_3X, sections[WORKFLOW_HEADING])
        # The 2.x template of this repository, which the other version's sections come from.
        source_template = (REPO / "plugins" / "maister" / TEMPLATE).read_text(encoding="utf-8")
        other = level_two_sections(fenced_block(source_template))
        self.assertTrue(set(other).isdisjoint(sections), f"headings shared by both versions: {set(other) & set(sections)}")
        self.assertIn("@.maister/docs/INDEX.md", "".join(other.values()))
        self.assertNotIn("@.maister/docs/INDEX.md", "".join(sections.values()))

    def test_the_operations_and_the_init_and_update_recognize_the_section_by_its_path(self):
        docs = bundle_text("skills/docs-manager/SKILL.md")
        self.assertRegex(docs, r"(?m)^name: maister3-docs-manager$")
        # The generator writes AGENTS.md for CLAUDE.md in headings too.
        for heading in ("### 6. Manage AGENTS.md Integration", "### 7. Validate Documentation Consistency"):
            text = operation(docs, heading)
            self.assertIn(PATH_3X, text, heading)
            self.assertIn(DOC_HEADING, text, heading)
            self.assertIn("never counted", text, f"{heading}: the other version's section must not count")
        for skill in ("skills/init/SKILL.md", "skills/standards-update/SKILL.md"):
            checked = [line for line in bundle_text(skill).splitlines()
                       if "AGENTS.md" in line and re.search(r"integrat|pointer", line)]
            self.assertTrue(checked, f"{skill}: no line names the AGENTS.md integration")
            for line in checked:
                self.assertIn(PATH_3X, line, f"{skill}: {line[:120]}")

    def test_no_text_tells_an_agent_to_replace_or_merge_the_other_versions_section(self):
        checked = 0
        for path in sorted((support.bundle() / PLUGIN_3X).rglob("*.md")):
            for block in path.read_text(encoding="utf-8").split("\n\n"):
                if not any(marker in block for marker in OTHER_MARKERS):
                    continue
                checked += 1
                found = REPLACING_WORDS.search(block)
                self.assertIsNone(found, f"{path.relative_to(support.bundle())}: {found and found.group(0)!r} in {block[:160]!r}")
        self.assertGreater(checked, 0, "no block names the other version's section, so nothing was checked")


if __name__ == "__main__":
    unittest.main()
