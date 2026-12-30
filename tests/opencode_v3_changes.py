#!/usr/bin/env python3
"""Edit the hand-written changes of the Maister 3.x conversion. A developer helper, not part of the bundle.

    python3 tests/opencode_v3_changes.py open <dir>
    python3 tests/opencode_v3_changes.py save <dir> <path>...

The source is Maister 3.1.0 from this clone, or the release MAISTER31_SOURCE names: a folder or a ZIP of
3.1.0 or newer. `open` makes in <dir>:
    plugin/    the source as a throwaway git repository, with every change applied that fits it
    platform/  a copy of maister3_opencode/platform/
    unfit/     only when something does not fit: per source file, the changes left out of plugin/, and why
    opened/    what was stored and what was in the copy at that moment, for `save` to compare with

Edit plugin/ and platform/, test them with MAISTER3_WORKTREE=<dir>, then `save` the files you changed.
For each file in unfit/, make its changes in plugin/ by hand, or drop them, and delete that file; `save`
refuses the source file until then.

`save` writes diffs against the source the copy was opened with to maister3_opencode/changes/, or the
platform files themselves, and names the changed files it was not asked to save. A file is named by its
path in the plugin (lib/host-env.mjs), as platform/<file>, or by its path in the repository, a `.diff`
path included. New and deleted files are saved the same way; a change that was undone takes its diff away.
"""
from __future__ import annotations

import argparse
import dataclasses
import re
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import opencode_v3_support as support

PARTS = ("changes", "platform")  # the folders of the kit that `save` writes; a copy's `opened/` has them too
BASE = "released"  # the tag every diff is made against, so a commit made in the copy loses nothing
SAFE_CONFIG = ["-c", "core.autocrlf=false", "-c", "core.fileMode=false", "-c", "core.quotePath=false",
               "-c", "diff.noprefix=false", "-c", "diff.mnemonicPrefix=false"]
IGNORED = {".DS_Store", "__pycache__"}


class ChangesError(Exception):
    pass


def script_module():
    """The repository's script, also when the tests run on a working copy."""
    return support.load_script(support.SCRIPT)


def git(folder: Path, *args: str) -> bytes:
    done = subprocess.run(["git", "-C", str(folder), "--literal-pathspecs", *SAFE_CONFIG, *args], capture_output=True, env=support.git_env())
    if done.returncode != 0:
        raise ChangesError(f"git {args[0]} failed in {folder}: {done.stderr.decode(errors='replace').strip()}")
    return done.stdout


def files_in(folder: Path) -> dict[str, bytes]:
    if not folder.is_dir():
        return {}
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in sorted(folder.rglob("*"))
            if p.is_file() and not IGNORED.intersection(p.relative_to(folder).parts)}


def write_files(folder: Path, files: dict[str, bytes]) -> None:
    for name, data in files.items():
        path = folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)


def apply_what_fits(script, change, before: bytes | None) -> tuple[bytes | None, list[tuple[int, str]]]:
    """The file with every change applied that has a place in it, and the others by number, with the reason.
    A file to add or to remove is one change, number 0."""
    try:
        return script.apply_change(change, before), []
    except script.ConversionError as error:
        if change.kind != "modify":
            return before, [(0, str(error))]
    fitting, unfit = [], []
    for number, hunk in enumerate(change.hunks, 1):
        try:
            script.apply_change(dataclasses.replace(change, hunks=[*fitting, hunk]), before)
            fitting.append(hunk)
        except script.ConversionError as error:
            tried = f"change {len(fitting) + 1} of {len(fitting) + 1} ({hunk.header}) "
            reason = str(error).split(": ", 1)[1].removeprefix(tried)
            unfit.append((number, f"{change.where}, change {number} of {len(change.hunks)} ({hunk.header}): {reason}"))
    if fitting:
        before = script.apply_change(dataclasses.replace(change, hunks=fitting), before)
    return before, unfit


def unfit_text(diff: bytes, path: str, unfit: list[tuple[int, str]]) -> bytes:
    """What unfit/ holds for a source file: the changes as the diff has them, each below its reason."""
    text = diff.decode("utf-8").replace("\r\n", "\n")
    pieces = re.split(r"(?m)^(?=@@ )", text)  # a line of a change starts with a space, + or -
    lines = [f"Make these changes in plugin/{path}, or drop them, then delete this file.\n"]
    for number, reason in unfit:
        lines.append(f"\n{reason}\n{pieces[number] if number else text}")
    return "".join(lines).encode("utf-8")


def open_copy(folder: Path, kit: Path = support.KIT) -> tuple[str, int, list[str]]:
    """Make the working copy in `folder`: the source's version, the number of diffs, what does not fit."""
    script = script_module()
    parts = [folder / name for name in ("plugin", "platform", "unfit", "opened")]
    for part in parts:
        if part.exists():
            raise ChangesError(f"{part} is there already; open into a new folder")
    source, changes = script.read_source(support.source_31()), script.read_changes(kit)
    plugin, platform, unfit_folder, opened = parts
    reasons = []
    try:
        write_files(plugin, source.files)
        git(plugin, "init", "--quiet")
        git(plugin, "add", "--all", "--force")
        git(plugin, "-c", "user.name=maister3", "-c", "user.email=maister3@localhost",
            "commit", "--quiet", "--no-verify", "-m", f"Maister {source.version}")
        git(plugin, "tag", BASE)
        for change in changes:
            after, unfit = apply_what_fits(script, change, source.files.get(change.path))
            if after is not None:
                write_files(plugin, {change.path: after})
            else:
                (plugin / change.path).unlink(missing_ok=True)
            if unfit:
                write_files(unfit_folder, {f"{change.path}.diff": unfit_text((kit / change.where).read_bytes(), change.path, unfit)})
                reasons += [reason for _, reason in unfit]
        write_files(platform, files_in(kit / "platform"))
        for part in PARTS:
            write_files(opened / "stored" / part, files_in(kit / part))
            write_files(opened / "copy" / part, files_of_copy(folder)[part])
        return source.version, len(changes), reasons
    except BaseException:
        for part in parts:
            shutil.rmtree(part, ignore_errors=True)
        raise


def files_of_copy(folder: Path) -> dict[str, dict[str, bytes]]:
    """What the kit would hold if every change of the copy were saved, by part."""
    plugin = folder / "plugin"
    if not (plugin / ".git").is_dir():
        raise ChangesError(f"{folder} is not a working copy; make one with `open`")
    # Listed without git's ignore rules, so no new file is overlooked.
    new = [n for n in git(plugin, "ls-files", "--others", "-z").decode().split("\0")
           if n and not IGNORED.intersection(n.split("/"))]
    if new:
        git(plugin, "add", "--force", "-N", "--", *new)
    names = git(plugin, "diff", "--no-renames", "--name-only", "-z", BASE).decode().split("\0")
    return {"changes": {f"{n}.diff": git(plugin, "diff", "--no-renames", "--full-index", BASE, "--", n) for n in names if n},
            "platform": files_in(folder / "platform")}


def check_diff(folder: Path, stored_name: str, diff: bytes | None) -> None:
    """A diff is stored, or taken away, only when nothing of it is left in unfit/, and stored only when the
    script reads it back into exactly the file of the copy."""
    unfit = folder / "unfit" / stored_name
    if unfit.exists():
        raise ChangesError(f"{unfit} holds changes that did not fit; make them in the copy or drop them, then delete that file")
    if diff is None:
        return
    script = script_module()
    name = stored_name.removesuffix(".diff")
    path = folder / "plugin" / name
    known = git(folder / "plugin", "ls-tree", "--name-only", "-z", BASE, "--", name)
    before = git(folder / "plugin", "show", f"{BASE}:{name}") if known else None
    try:
        got = script.apply_change(script.parse_change(diff, name, stored_name), before)
    except script.ConversionError as error:
        raise ChangesError(f"{name} cannot be stored: {error}") from error
    if got != (path.read_bytes() if path.exists() else None):
        raise ChangesError(f"{name} cannot be stored as a diff; is it a text file with LF line ends?")


def stored_path(name: str) -> tuple[str, str]:
    """Where a path given to `save` is kept: the part of the kit, and the path below it."""
    name = name.replace("\\", "/").removeprefix("./").removeprefix(f"{support.KIT.name}/")
    for part in PARTS:
        if name.startswith(f"{part}/"):
            return part, name.removeprefix(f"{part}/")
    return "changes", name.removeprefix("plugin/") + ".diff"


def save(folder: Path, names: list[str], kit: Path = support.KIT) -> list[str]:
    """Store the named files and return the changed files that were not named. Writes all of them or none."""
    now = files_of_copy(folder)
    stored = {part: files_in(kit / part) for part in PARTS}
    stored_then = {part: files_in(folder / "opened/stored" / part) for part in PARTS}
    copy_then = {part: files_in(folder / "opened/copy" / part) for part in PARTS}
    source_files = set(git(folder / "plugin", "ls-tree", "-r", "--name-only", "-z", BASE).decode().split("\0"))

    chosen = list(dict.fromkeys(stored_path(name) for name in names))
    for part, name in chosen:
        data = now[part].get(name)
        if data is None and name not in stored_then[part] and not (part == "changes" and name.removesuffix(".diff") in source_files):
            raise ChangesError(f"no such file in the working copy: {name.removesuffix('.diff')}")
        if stored[part].get(name) not in (stored_then[part].get(name), data):
            raise ChangesError(f"{kit / part / name} was changed since this copy was opened; open a new copy")
        if part == "changes":
            check_diff(folder, name, data)

    for part, name in chosen:
        data = now[part].get(name)
        for root in (kit / part, folder / "opened/stored" / part, folder / "opened/copy" / part):
            path = root / name
            if data is not None:
                write_files(root, {name: data})
            elif path.exists():
                path.unlink()
                parent = path.parent
                while parent != root and not any(parent.iterdir()):
                    parent.rmdir()
                    parent = parent.parent

    left = []
    for part, files in now.items():
        for name in sorted(files.keys() | copy_then[part].keys()):
            if (part, name) not in chosen and files.get(name) != copy_then[part].get(name):
                left.append(f"platform/{name}" if part == "platform" else name.removesuffix(".diff"))
    return left


def write_kit(folder: Path, kit: Path) -> None:
    """The kit as it would be if every change of the working copy were saved."""
    files = files_of_copy(folder)
    for name in sorted(files["changes"].keys() | files_in(folder / "unfit").keys()):
        check_diff(folder, name, files["changes"].get(name))
    shutil.copytree(support.KIT, kit, ignore=lambda at, names: [
        n for n in names if n in IGNORED or Path(at, n) in [support.KIT / part for part in PARTS]])
    for part in PARTS:
        write_files(kit / part, files[part])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest="command", required=True)
    for command, text in (("open", "make a working copy"), ("save", "store the named files of a working copy")):
        sub = commands.add_parser(command, help=text)
        sub.add_argument("dir", type=Path)
        if command == "save":
            sub.add_argument("path", nargs="+")
    args = parser.parse_args()
    folder = args.dir.resolve()
    try:
        if args.command == "open":
            version, count, unfit = open_copy(folder)
            print(f"Working copy: {folder} (Maister {version}, {count} diffs)")
            if unfit:
                print("These changes do not fit this source and are not in the copy:")
                print("\n".join(f"  {reason}" for reason in unfit))
                print(f"Their text is in {folder / 'unfit'}. Make each in plugin/ by hand, delete its file there, then save.")
        else:
            left = save(folder, args.path)
            for name in args.path:
                part, stored = stored_path(name)
                kept = support.KIT / part / stored
                print(f"Saved: {kept}" if kept.exists() else f"No change to keep, so nothing is stored for {name}")
            if left:
                print("Changed but not saved, because not named: " + ", ".join(left))
            waiting = files_in(folder / "unfit")
            if waiting:
                print("Still to be made by hand: " + ", ".join(f"unfit/{name}" for name in waiting))
    except (ChangesError, OSError, ValueError, RuntimeError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
