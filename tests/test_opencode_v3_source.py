"""Source, changes folder and diff applier of convert_maister3_to_opencode_v2.py.

Run from the repository root:

    python3 -m unittest discover -s tests -p "test_opencode_v3_source.py"
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_changes as changes
import opencode_v3_support as support


def tree(folder: Path) -> dict[str, bytes]:
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


def write_tree(folder: Path, files: dict[str, bytes]) -> Path:
    for name, data in files.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return folder


def write_zip(path: Path, files: dict[str, bytes], top: str = "") -> Path:
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(top + name, data)
    return path


def diff_of(name: str, *lines: str) -> bytes:
    """A diff of one existing file; `lines` start at the first @@ line."""
    return "\n".join([f"diff --git a/{name} b/{name}", "index 1111111..2222222 100644",
                      f"--- a/{name}", f"+++ b/{name}", *lines, ""]).encode()


class SourceTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(prefix="maister3-source-")
        self.addCleanup(tmp.cleanup)
        self.tmp = Path(tmp.name)
        self.converter = support.converter()

    def patched(self, source: Path, name: str = "patched") -> dict[str, bytes]:
        """The tree the script generates from: the source with every change applied."""
        folder = self.tmp / f"patched-{name}"
        self.converter.patched_tree(self.converter.read_source(source), folder)
        return tree(folder)

    def plugin_31(self) -> dict[str, bytes]:
        return dict(self.converter.read_source(support.source_31()).files)

    def apply(self, name: str, diff: bytes, before: bytes | None) -> bytes | None:
        return self.converter.apply_change(self.converter.parse_change(diff, name, f"changes/{name}.diff"), before)

    def assertSameTree(self, got: dict[str, bytes], want: dict[str, bytes]):
        self.assertEqual(sorted(got), sorted(want))
        self.assertEqual([name for name in want if got[name] != want[name]], [], "files with other content")

    # The diff applier --------------------------------------------------------------------------
    def test_a_moved_passage_applies_at_the_nearest_match_and_a_changed_one_stops(self):
        change = diff_of("x.mjs", "@@ -4,3 +4,3 @@ function f() {", " same", "-old", "+new", " end")
        block, filler = "same\nold\nend\n", "filler\n"
        for before, after, why in (
            (filler * 9 + block, filler * 9 + block.replace("old", "new"), "moved down"),
            (block + filler * 2 + block + filler * 9 + block,
             block + filler * 2 + block.replace("old", "new") + filler * 9 + block, "the second of three is nearest"),
        ):
            with self.subTest(why):
                self.assertEqual(self.apply("x.mjs", change, before.encode()), after.encode())
        with self.subTest("two matches equally far"):
            with self.assertRaisesRegex(self.converter.ConversionError, "x.mjs.*change 1 of 1.*equally"):
                self.apply("x.mjs", change, (block + filler * 3 + block).encode())

        # On the real source, through the command line: a newer release that moved one passage and changed another.
        moved = self.plugin_31()
        name = "lib/host.mjs"
        want = self.patched(support.source_31(), "plain")[name]
        moved[name] = b"// moved\n" * 7 + moved[name]
        self.assertEqual(self.patched(write_tree(self.tmp / "moved", moved), "moved-out")[name],
                         b"// moved\n" * 7 + want)

        changed = self.plugin_31()
        diff = (support.KIT / "changes" / f"{name}.diff").read_text(encoding="utf-8")
        removed = next(line[1:] for line in diff.split("\n")[4:] if line.startswith("-"))
        self.assertIn(removed.encode(), changed[name])
        changed[name] = changed[name].replace(removed.encode(), b"rewritten by a later release")
        target = self.tmp / "changed-out"
        result = support.run_script(write_tree(self.tmp / "changed", changed), "--target", target)
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertRegex(result.stderr, r"changes/lib/host\.mjs\.diff.*change \d of \d")
        self.assertIn(removed.strip(), result.stderr)
        self.assertFalse(target.exists())

    def test_blank_lines_new_files_missing_line_ends_and_windows_line_ends(self):
        hunk = ("@@ -1,4 +1,5 @@", " a", "", "-b", "+B", "+", " c")
        change, before, after = diff_of("x.md", *hunk), b"a\n\nb\nc\n", b"a\n\nB\n\nc\n"
        cases = {
            "a blank context line without its space": (change, before, after),
            "a diff with Windows line ends": (change.replace(b"\n", b"\r\n"), before, after),
            "a blank context line at the end": (
                diff_of("x.md", "@@ -1,3 +1,3 @@", "-a", "+A", " b", ""), b"a\nb\n\nmore\n", b"A\nb\n\nmore\n"),
            "a line end removed": (
                diff_of("x.md", "@@ -1,2 +1,2 @@", " a", "-b", "+b", "\\ No newline at end of file"), b"a\nb\n", b"a\nb"),
            "a line end added": (
                diff_of("x.md", "@@ -1,2 +1,2 @@", " a", "-b", "\\ No newline at end of file", "+b"), b"a\nb", b"a\nb\n"),
            "no line end before and after": (
                diff_of("x.md", "@@ -1,2 +1,2 @@", "-a", "+A", " b", "\\ No newline at end of file"), b"a\nb", b"A\nb"),
            "a line that reads like a header": (
                diff_of("x.md", "@@ -1,2 +1,2 @@", "--- a/x.md", "+++ b/x.md", " b"), b"-- a/x.md\nb\n", b"++ b/x.md\nb\n"),
            "a new file": (
                b"diff --git a/x.md b/x.md\nnew file mode 100644\nindex 0000000..1111111\n"
                b"--- /dev/null\n+++ b/x.md\n@@ -0,0 +1,2 @@\n+a\n+b\n\\ No newline at end of file\n", None, b"a\nb"),
            "an empty new file": (
                b"diff --git a/x.md b/x.md\nnew file mode 100644\nindex 0000000..e69de29\n", None, b""),
            "a deleted file": (
                b"diff --git a/x.md b/x.md\ndeleted file mode 100644\nindex 1111111..0000000\n"
                b"--- a/x.md\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n", b"a\n", None),
        }
        for why, (diff, old, new) in cases.items():
            with self.subTest(why):
                self.assertEqual(self.apply("x.md", diff, old), new)

        new_file, mode = cases["a new file"][0], b"diff --git a/x.md b/x.md\nold mode 100644\nnew mode 100755\n"
        for why, diff, old in (
            ("cut short", change[:-len(b" c\n")], before),
            ("text after the last change", change + b"left over\n", before),
            ("no change at all", b"", before),
            ("a change the applier does not know", mode, before),
            ("written for another file", diff_of("y.md", *hunk), before),
            ("a new file that is there already", new_file, before),
            ("a file that is gone", change, None),
        ):
            with self.subTest(why), self.assertRaisesRegex(self.converter.ConversionError, r"x\.md"):
                self.apply("x.md", diff, old)

        with self.subTest("a source checked out with Windows line ends"):
            windows = {name: data.replace(b"\n", b"\r\n") for name, data in self.plugin_31().items()}
            self.assertSameTree(self.patched(write_tree(self.tmp / "windows", windows), "windows"),
                                self.patched(support.source_31(), "unix"))

    # The source --------------------------------------------------------------------------------
    def test_every_form_of_the_source_gives_the_same_tree(self):
        plugin = self.plugin_31()
        marketplace = {".claude-plugin/marketplace.json": json.dumps({"name": "maister-plugins", "plugins": [
            {"name": "maister", "source": "./plugins/maister"},
            {"name": "maister-copilot", "source": "./plugins/maister-copilot"}]}).encode()}
        repository = {**marketplace, **{f"plugins/maister/{n}": d for n, d in plugin.items()},
                      "plugins/maister-copilot/.claude-plugin/plugin.json": b'{"name": "maister-copilot"}'}
        folder = write_tree(self.tmp / "repository", repository)
        # Outside the plugin folder nothing is read, whatever lies there; inside, no leftover of a tool counts.
        deep = folder / ".maister" / "tasks"
        write_tree(deep, {"plugins/maister/.claude-plugin/plugin.json": b'{"name": "maister", "version": "9.9.9"}'})
        (deep / "loop").symlink_to(folder, target_is_directory=True)
        write_tree(folder / "plugins/maister", {"lib/__pycache__/x.pyc": b"\0", ".DS_Store": b"\0"})
        unpacked = {f"maister-3.1.0/{n}": d for n, d in repository.items()}
        unpacked[".old/.claude-plugin/plugin.json"] = plugin[".claude-plugin/plugin.json"]
        forms = {
            "repository": folder,
            "plugin folder": folder / "plugins" / "maister",
            "unpacked archive": write_tree(self.tmp / "unpacked", unpacked),
            "repository ZIP": write_zip(self.tmp / "repository.zip", repository, "maister-3.1.0/"),
            "repository ZIP without a top folder": write_zip(self.tmp / "flat.zip", repository),
            "plugin ZIP": write_zip(self.tmp / "plugin.ZIP", plugin),
            "plugin ZIP with a top folder": write_zip(self.tmp / "plugin-top.zip", plugin, "maister/"),
        }
        want = self.patched(support.source_31(), "want")
        self.assertIn("lib/host-env.mjs", want)
        for form, path in forms.items():
            with self.subTest(form):
                self.assertSameTree(self.patched(path, form), want)

    def test_an_unsuitable_source_or_setup_is_refused_without_a_target(self):
        plugin = self.plugin_31()
        manifest = json.loads(plugin[".claude-plugin/plugin.json"])

        def variant(folder, extra=None, **changes):
            files = {**plugin, ".claude-plugin/plugin.json": json.dumps({**manifest, **changes}).encode(), **(extra or {})}
            return write_tree(self.tmp / folder, files)

        good, target = variant("good"), self.tmp / "out"
        old_node, no_node = self.tmp / "old-node", self.tmp / "no-node"
        old_node.mkdir(), no_node.mkdir()
        (old_node / "node").write_text("#!/bin/sh\necho v18.20.4\n")
        (old_node / "node").chmod(0o755)
        full = self.tmp / "full"
        write_tree(full, {"mine.txt": b"mine"})
        unsafe = write_zip(self.tmp / "unsafe.zip", {**plugin, "../outside.md": b"x"})
        damaged = write_zip(self.tmp / "damaged.zip", plugin)
        data = bytearray(damaged.read_bytes())
        data[len(data) // 3:len(data) // 3 + 64] = b"\xff" * 64
        damaged.write_bytes(data)
        cases = {
            "older": ([variant("older", version="3.0.9")], {}, r"3\.0\.9.*3\.1\.0 or newer"),
            "a preview of 3.1.0": ([variant("preview", version="3.1.0-beta.2")], {}, r"3\.1\.0-beta\.2.*3\.1\.0 or newer"),
            "2.2.6 in this repository": ([], {"path": support.SCRIPT}, r"2\.2\.6.*3\.1 (folder|repository).*ZIP"),
            "the port": ([variant("port", {"lib/host-env.mjs": b"x"})], {}, r"already holds the OpenCode changes"),
            "another plugin": ([variant("other", name="maister-copilot")], {}, r"maister-copilot.*not 'maister'"),
            "no plugin": ([write_tree(self.tmp / "none", {"a.txt": b""})], {}, r"no Maister plugin"),
            "nothing there": ([self.tmp / "missing"], {}, r"does not exist"),
            "an unsafe ZIP": ([unsafe], {}, r"unsafe path"),
            "a damaged ZIP": ([damaged], {}, r"cannot read .*damaged\.zip"),
            "no Node.js": ([good], {"env": {"PATH": str(no_node)}}, r"Node\.js 20 or newer is needed.*not found"),
            "old Node.js": ([good], {"env": {"PATH": str(old_node)}}, r"Node\.js 20 or newer is needed.*v18\.20\.4"),
            "a target in the source": ([good, "--target", good / "out"], {}, r"inside the source"),
            "a target that is not empty": ([good, "--target", full], {}, r"not empty.*--force"),
        }
        before, messages = tree(self.tmp), set()
        for why, (args, options, message) in cases.items():
            with self.subTest(why):
                if "--target" not in args:
                    args = [*args, "--target", target]
                result = support.run_script(*args, **options)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertRegex(result.stderr, message)
                self.assertNotIn("Traceback", result.stderr)
                self.assertFalse(target.exists())
                self.assertSameTree(tree(self.tmp), before)
                messages.add(result.stderr)
        self.assertEqual(len(messages), len(cases))

    def test_the_source_stays_as_it_was_and_no_temporary_folder_is_left(self):
        def state(folder):
            return {p.relative_to(folder).as_posix(): (p.stat().st_mtime_ns, p.read_bytes() if p.is_file() else None)
                    for p in folder.rglob("*")}

        plugin = self.plugin_31()
        good = write_tree(self.tmp / "sources/good", plugin)
        broken = write_tree(self.tmp / "sources/broken", {**plugin, "lib/host.mjs": b"another file\n"})
        out = self.tmp / "out"
        out.mkdir()
        before = state(self.tmp / "sources")

        failed = support.run_script(broken, "--target", out / "deeper" / "bundle")
        self.assertEqual(failed.returncode, 2, failed.stdout + failed.stderr)
        self.assertIn("lib/host.mjs", failed.stderr)
        self.assertEqual(list(out.iterdir()), [], "left behind after a failure")

        done = support.run_script(good, "--target", out / "bundle")
        if (support.script().parent / support.KIT.name / "platform" / "build.mjs").is_file():
            self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
            self.assertEqual([p.name for p in out.iterdir()], ["bundle"])
        else:  # The changes fit, but there is no generator step yet: the script says so and writes nothing.
            self.assertEqual(done.returncode, 2, done.stdout + done.stderr)
            self.assertRegex(done.stderr, r"no generator step yet .*platform/build\.mjs")
            self.assertEqual(list(out.iterdir()), [])

        with self.converter.work_folder(out / "deeper" / "bundle") as work:
            self.assertEqual(work.parent, out, "the work belongs beside the target, in its nearest existing folder")
        self.assertNotIn(work, list(out.iterdir()))
        self.assertEqual(state(self.tmp / "sources"), before)

    # The developer helper ----------------------------------------------------------------------
    def kit_of(self, *names: str) -> Path:
        """A kit that holds only the stored diffs of the named source files."""
        return write_tree(self.tmp / "kit", {f"changes/{n}.diff": (support.KIT / "changes" / f"{n}.diff").read_bytes() for n in names})

    def edit(self, path: Path, old: str, new: str):
        text = path.read_text(encoding="utf-8")
        self.assertIn(old, text)
        path.write_text(text.replace(old, new, 1), encoding="utf-8", newline="\n")

    def test_the_helper_makes_every_stored_diff_again(self):
        if not shutil.which("git"):
            self.skipTest("git is not installed")
        work = self.tmp / "copy"
        version, count, unfit = changes.open_copy(work)
        self.assertEqual((version, unfit), ("3.1.0", []))
        self.assertFalse((work / "unfit").exists())
        stored = {name: data.replace(b"\r\n", b"\n") for name, data in tree(support.KIT / "changes").items()}
        self.assertEqual(count, len(stored))
        self.assertSameTree(changes.files_of_copy(work)["changes"], stored)

    def test_the_helper_saves_the_named_files_and_nothing_else(self):
        if not shutil.which("git"):
            self.skipTest("git is not installed")
        kit = self.kit_of("lib/host-env.mjs", "lib/host.mjs")
        work = self.tmp / "copy"
        self.assertEqual(changes.open_copy(work, kit), ("3.1.0", 2, []))
        edits = work / "plugin"
        self.edit(edits / "lib/host-env.mjs", "\n", "\n// edited\n")
        self.edit(edits / "LICENSE", "\n", "\n\n")
        write_tree(edits, {"lib/maister2.mjs": b"export const A = 1;", "lib/empty.mjs": b""})
        (edits / "lib/stdin.mjs").unlink()
        write_tree(work / "platform", {"build.mjs": b"// build\n"})
        self.assertEqual(changes.save(work, [
            "lib/host-env.mjs", "maister3_opencode/changes/lib/maister2.mjs.diff", "lib/empty.mjs",
            "lib/stdin.mjs", "maister3_opencode/platform/build.mjs"], kit), ["LICENSE"],
            "a changed file that was not named is reported")
        stored = tree(kit / "changes")
        self.assertEqual(sorted(stored), [f"lib/{n}.mjs.diff" for n in ("empty", "host-env", "host", "maister2", "stdin")])
        self.assertEqual(tree(kit / "platform"), {"build.mjs": b"// build\n"})

        # Opened again, the copy is what was saved; saving it unchanged leaves the kit as it was.
        again, before = self.tmp / "again", tree(kit)
        self.assertEqual(changes.open_copy(again, kit), ("3.1.0", 5, []))
        want = tree(edits)
        want["LICENSE"] = tree(again / "plugin")["LICENSE"]
        drop_git = lambda files: {n: d for n, d in files.items() if not n.startswith(".git/")}
        self.assertSameTree(drop_git(tree(again / "plugin")), drop_git(want))
        self.assertEqual(changes.save(again, ["lib/host-env.mjs", "README.md", "platform/build.mjs"], kit), [])
        self.assertSameTree(tree(kit), before)

        # Undone changes and deleted files leave the kit; a wrong name or a file that another copy saved in
        # the meantime stops, and nothing is written.
        (again / "plugin/lib/maister2.mjs").unlink()
        (again / "platform/build.mjs").unlink()
        changes.save(again, ["lib/maister2.mjs", "platform/build.mjs"], kit)
        self.assertNotIn("lib/maister2.mjs.diff", tree(kit / "changes"))
        self.assertFalse((kit / "platform/build.mjs").exists())
        before = tree(kit)
        write_tree(edits, {"lib/maister2.mjs": b"export const A = 2;"})
        for names, message in ((["lib/host-env.mjs", "lib/no-such.mjs"], "no-such"), (["lib/maister2.mjs"], "since")):
            with self.assertRaisesRegex(changes.ChangesError, message):
                changes.save(work, names, kit)
        self.assertEqual(tree(kit), before)

    def test_the_helper_repairs_a_diff_for_a_newer_release(self):
        """One change of a file no longer fits, one file is gone and one the kit adds is there already."""
        if not shutil.which("git"):
            self.skipTest("git is not installed")
        kit = self.kit_of("lib/host.mjs", "lib/stdin.mjs", "skills/workflow-engine/scripts/lib/items.mjs", "lib/maister2.mjs")
        items = "skills/workflow-engine/scripts/lib/items.mjs"
        files = self.plugin_31()
        files[".claude-plugin/plugin.json"] = files[".claude-plugin/plugin.json"].replace(b'"3.1.0"', b'"3.2.0"')
        files["lib/host.mjs"] = b"// moved\n" + files["lib/host.mjs"]
        files["lib/maister2.mjs"] = b"// the release has its own\n"
        del files[items]
        first = self.converter.parse_change((kit / "changes/lib/stdin.mjs.diff").read_bytes(), "lib/stdin.mjs", "").hunks[0]
        self.assertIn("".join(first.old).encode(), files["lib/stdin.mjs"])
        files["lib/stdin.mjs"] = files["lib/stdin.mjs"].replace(first.old[0].encode(), b" * Said another way.\n")
        newer = write_tree(self.tmp / "newer", files)
        read = self.converter.read_source(newer)

        work = self.tmp / "copy"
        with mock.patch.dict(os.environ, MAISTER31_SOURCE=str(newer)):
            version, count, unfit = changes.open_copy(work, kit)
        self.assertEqual((version, count), ("3.2.0", 4))
        self.assertEqual(sorted(tree(work / "unfit")), ["lib/maister2.mjs.diff", "lib/stdin.mjs.diff", f"{items}.diff"])
        self.assertEqual(len(unfit), 3, unfit)
        self.assertRegex("\n".join(unfit), r"changes/lib/stdin\.mjs\.diff, change 1 of \d \(@@ .*this line is gone")
        left_out = (work / "unfit/lib/stdin.mjs.diff").read_text(encoding="utf-8")
        for line in first.new:
            self.assertIn(line, left_out)
        self.assertNotIn("+export function isMainModule", left_out, "that change fits")
        half = (work / "plugin/lib/stdin.mjs").read_text(encoding="utf-8")
        self.assertIn("export function isMainModule", half)
        self.assertNotIn(first.new[4], half)
        self.assertEqual((work / "plugin/lib/maister2.mjs").read_bytes(), files["lib/maister2.mjs"])

        # Nothing is stored for a file while its changes wait, also beside one that could be stored.
        before = tree(kit)
        for names in (["lib/host.mjs", "lib/stdin.mjs"], [items]):
            with self.assertRaisesRegex(changes.ChangesError, r"unfit/.*did not fit"):
                changes.save(work, names, kit)
        with self.assertRaisesRegex(changes.ChangesError, "did not fit"):
            changes.write_kit(work, self.tmp / "written")
        self.assertEqual(tree(kit), before)

        self.edit(work / "plugin/lib/stdin.mjs", " * Said another way.\n", " * Said another way.\n * By hand.\n")
        write_tree(work / "plugin", {"lib/maister2.mjs": b"// the release has its own\n// and ours\n"})
        shutil.rmtree(work / "unfit")
        self.assertEqual(changes.save(work, ["lib/stdin.mjs", items], kit), ["lib/maister2.mjs"])
        changes.save(work, ["lib/maister2.mjs"], kit)
        self.assertEqual(sorted(tree(kit / "changes")), [f"lib/{n}.mjs.diff" for n in ("host", "maister2", "stdin")])
        folder = self.tmp / "repaired"
        self.converter.patched_tree(read, folder, kit)
        self.assertSameTree(tree(folder), {n: d for n, d in tree(work / "plugin").items() if not n.startswith(".git/")})


if __name__ == "__main__":
    unittest.main()
