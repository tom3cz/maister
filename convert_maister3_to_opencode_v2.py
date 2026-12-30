#!/usr/bin/env python3
"""Convert a released Maister 3.1 plugin (folder or ZIP) to a bundle for OpenCode V2.

The source is a Maister repository, its plugin folder, or a ZIP of either, version 3.1.0 or newer.
The OpenCode changes lie beside this script in maister3_opencode/. They are applied to a copy in a
temporary folder next to the target; the source is only read, and the target is written only when
every step has passed. Without a source, the script looks in the repository that holds it.

The bundle holds plugins/maister3/, the two install scripts, README-INSTALL.md and
VALIDATION-REPORT.md.
"""
from __future__ import annotations

import argparse
import contextlib
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

HERE = Path(__file__).resolve().parent
KIT = HERE / "maister3_opencode"  # the changes folder; ORIGIN.md in it says where each part comes from
PLUGIN_NAME = "maister3"  # the plugin's folder in the bundle and its id in OpenCode
BASE_VERSION = "3.1.0"  # the release the changes were made for
MIN_NODE = 20
# Copied from KIT/bundle to the top of the bundle, with their file modes.
BUNDLE_FILES = {"install-maister3.sh": 0o755, "Install-Maister3.ps1": 0o644, "README-INSTALL.md": 0o644}
REPORT = "VALIDATION-REPORT.md"
SCRIPT_SUFFIXES = (".mjs", ".js", ".cjs")
# Left behind by tools; never part of a source.
EXCLUDED_PARTS = {".git", ".venv", "venv", "node_modules", "__pycache__", ".mypy_cache", ".pytest_cache",
                  ".DS_Store", "Thumbs.db"}


class ConversionError(ValueError):
    """The conversion stops; the message names the cause."""


class PartlyWritten(ConversionError):
    """The target was changed and could not be put back as it was."""


def lf(data: bytes) -> bytes:
    """Line ends as LF, so a Windows checkout converts the same. A file that is not text is left alone."""
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return data
    return data.replace(b"\r\n", b"\n")


# The source ----------------------------------------------------------------------------------------

@dataclass(frozen=True)
class Source:
    files: dict[str, bytes]  # path in the plugin folder -> content, sorted, line ends LF
    version: str
    description: str


def content_hash(source: Source) -> str:
    """SHA-256 over the names and contents of the source, the same for a folder and a ZIP of it."""
    digest = hashlib.sha256()
    for name, data in source.files.items():
        digest.update(f"{name}\0{len(data)}\0".encode("utf-8") + data)
    return digest.hexdigest()


class FolderReader:
    """A folder, listed one directory at a time, so nothing beside the plugin folder is walked through."""

    def __init__(self, base: Path):
        self.base = base

    def __enter__(self) -> FolderReader:
        return self

    def __exit__(self, *_) -> None:
        pass

    def folders(self) -> list[str]:
        return sorted(p.name for p in self.base.iterdir() if p.is_dir())

    def has(self, name: str) -> bool:
        return (self.base / name).is_file()

    def files(self, root: str) -> list[str]:
        """Every file below `root`, by its path from `root`."""
        top = (self.base / root).resolve()
        if top != self.base and self.base not in top.parents:
            raise ConversionError(f"the plugin folder {root!r} lies outside the source {self.base}")
        found, pending = [], [top]
        while pending:
            for path in pending.pop().iterdir():
                if path.name in EXCLUDED_PARTS:
                    continue
                if path.is_symlink():
                    raise ConversionError(f"the source holds a link, which is not read: {path}")
                if path.is_dir():
                    pending.append(path)
                else:
                    found.append(path.relative_to(top).as_posix())
        return found

    def read(self, name: str) -> bytes:
        return (self.base / name).read_bytes()


class ZipReader:
    """A ZIP archive, read in place and never unpacked to disk."""

    def __init__(self, path: Path):
        self.path = path
        try:
            self.zip = zipfile.ZipFile(path)
        except zipfile.BadZipFile as error:
            raise ConversionError(f"cannot read the ZIP {path}: {error}") from error
        self.entries: dict[str, zipfile.ZipInfo] = {}
        for info in self.zip.infolist():
            if info.is_dir() or info.filename.endswith("\\"):
                continue
            name = info.filename.replace("\\", "/")  # some Windows tools write backslashes
            parts = PurePosixPath(name).parts
            if name.startswith("/") or ".." in parts or re.match(r"[A-Za-z]:", name):
                raise ConversionError(f"the ZIP holds an unsafe path: {info.filename!r}")
            if self.entries.setdefault(PurePosixPath(name).as_posix(), info) is not info:
                raise ConversionError(f"the ZIP holds {name!r} twice")

    def __enter__(self) -> ZipReader:
        return self

    def __exit__(self, *_) -> None:
        self.zip.close()

    def folders(self) -> list[str]:
        return sorted({name.split("/", 1)[0] for name in self.entries if "/" in name})

    def has(self, name: str) -> bool:
        return name in self.entries

    def files(self, root: str) -> list[str]:
        found = []
        for name, info in self.entries.items():
            inside = name.removeprefix(root)
            if not name.startswith(root) or EXCLUDED_PARTS.intersection(inside.split("/")):
                continue
            if (info.external_attr >> 16) & 0o170000 == 0o120000:
                raise ConversionError(f"the source holds a link, which is not read: {name}")
            found.append(inside)
        return found

    def read(self, name: str) -> bytes:
        try:
            return self.zip.read(self.entries[name])  # checks the entry's checksum
        except (zipfile.BadZipFile, zlib.error, EOFError, RuntimeError) as error:  # RuntimeError: encrypted
            raise ConversionError(f"cannot read {name} of the ZIP {self.path}: {error}") from error


def read_json(reader: FolderReader | ZipReader, name: str) -> dict:
    try:
        value = json.loads(reader.read(name).decode("utf-8-sig"))
    except ValueError as error:
        raise ConversionError(f"cannot read {name} of the source: {error}") from error
    if not isinstance(value, dict):
        raise ConversionError(f"cannot read {name} of the source: not a JSON object")
    return value


def plugin_root_in(reader: FolderReader | ZipReader, base: str) -> str | None:
    """The plugin folder of a repository or plugin at `base` ("" or a path ending in /), or None."""
    marketplace, manifest = ".claude-plugin/marketplace.json", ".claude-plugin/plugin.json"
    if reader.has(base + marketplace):
        plugins = read_json(reader, base + marketplace).get("plugins")
        entries = [e for e in plugins if isinstance(e, dict) and e.get("name") == "maister"] if isinstance(plugins, list) else []
        path = entries[0].get("source") if len(entries) == 1 else None
        if not isinstance(path, str):
            raise ConversionError(f"{base + marketplace} does not name one folder for a plugin 'maister'")
        parts = PurePosixPath(path.replace("\\", "/")).parts
        if ".." in parts or path.startswith(("/", "\\")) or ":" in path:
            raise ConversionError(f"unsafe plugin folder in {base + marketplace}: {path!r}")
        root = "".join(part + "/" for part in parts)
        if not reader.has(base + root + manifest):
            raise ConversionError(f"{base + marketplace} names {path!r}, and there is no plugin there")
        return base + root
    for root in (base, base + "plugins/maister/"):
        if reader.has(root + manifest):
            return root
    return None


def find_plugin(reader: FolderReader | ZipReader, description: str) -> str:
    """The plugin folder: of the source itself, or one level down, as in an unpacked archive."""
    root = plugin_root_in(reader, "")
    if root is not None:
        return root
    found = []
    for folder in reader.folders():
        if not folder.startswith(".") and folder not in EXCLUDED_PARTS:
            root = plugin_root_in(reader, folder + "/")
            if root is not None:
                found.append(root)
    if not found:
        raise ConversionError(f"no Maister plugin found in {description}")
    if len(found) > 1:
        raise ConversionError(f"several plugins found in {description}: {', '.join(found)}; name one of them")
    return found[0]


def version_key(version: str) -> tuple[int, int, int, bool]:
    match = re.fullmatch(r"(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?", version)
    if not match:
        raise ConversionError(f"the source's version cannot be read: {version!r}")
    return int(match[1]), int(match[2]), int(match[3]), match[4] is None  # a preview comes before its release


def read_source(path: Path | None) -> Source:
    """Find the plugin in a folder or ZIP, refuse what cannot be converted and read its files."""
    wanted = f"Give a Maister 3.1 folder or a ZIP of it: python3 {Path(__file__).name} PATH"
    base = HERE if path is None else path.expanduser().resolve()
    if base.is_dir():
        reader = FolderReader(base)
    elif not base.exists():
        raise ConversionError(f"the source does not exist: {base}")
    elif zipfile.is_zipfile(base):
        reader = ZipReader(base)
    else:
        raise ConversionError(f"the source is neither a folder nor a ZIP: {base}")
    with reader:
        try:
            root = find_plugin(reader, str(base))
        except ConversionError as error:
            if path is None:
                raise ConversionError(f"{error}. {wanted}") from error
            raise
        manifest = read_json(reader, root + ".claude-plugin/plugin.json")
        name, version = manifest.get("name"), str(manifest.get("version"))
        where = f"{base}" + (f", folder {root}" if root else "")
        if name != "maister":
            raise ConversionError(f"the source is the plugin {name!r}, not 'maister': {where}")
        names = reader.files(root)
        if "lib/host-env.mjs" in names:
            raise ConversionError(f"the source already holds the OpenCode changes (lib/host-env.mjs), so it is "
                                  f"no released Maister: {where}")
        if version_key(version) < version_key(BASE_VERSION):
            found = f"this repository holds Maister {version}" if path is None else f"the source is Maister {version}: {where}"
            raise ConversionError(f"{found}. This script converts {BASE_VERSION} or newer. {wanted}")
        files = {name: lf(reader.read(root + name)) for name in sorted(names)}
    for folder in ("agents/", "skills/", "commands/"):
        if not any(name.startswith(folder) for name in files):
            raise ConversionError(f"the source holds no {folder} folder: {where}")
    return Source(files, version, where)


# The changes folder --------------------------------------------------------------------------------
# Read by git's own rules for a unified diff, because neither git nor patch can be expected on every
# machine that converts. A line is kept with its line end, so a missing one at a file's end is a
# difference like any other.

@dataclass(frozen=True)
class Hunk:
    header: str
    start: int  # the recorded place: index of its first line in the original file
    old: list[str]  # context and removed lines
    new: list[str]  # context and added lines


@dataclass(frozen=True)
class Change:
    where: str  # the diff's path from KIT, for messages
    path: str  # the source file
    kind: str  # "modify", "new" or "delete"
    hunks: list[Hunk]


HUNK_RE = re.compile(r"@@ -(\d+)(?:,(\d+))? \+\d+(?:,(\d+))? @@")


def split_lines(text: str) -> list[str]:
    # str.splitlines would also split at form feeds and Unicode line separators.
    lines = [line + "\n" for line in text.split("\n")]
    last = lines.pop()[:-1]
    return lines + [last] if last else lines


def parse_change(data: bytes, path: str, where: str) -> Change:
    """Read the diff of the one source file `path`; anything not understood stops."""
    def stop(problem: str):
        raise ConversionError(f"{where} cannot be read: {problem} (source file {path})")

    try:
        lines = lf(data).decode("utf-8").split("\n")
    except UnicodeDecodeError:
        stop("it is not text")
    if lines[-1] == "":
        lines.pop()
    if not lines or lines[0] != f"diff --git a/{path} b/{path}":
        stop("it does not start with git's header for this file")
    kind, at = "modify", 1
    while at < len(lines) and not lines[at].startswith("@@ "):
        line = lines[at].rstrip("\t")  # git ends a name that holds a space with a tab
        if line.startswith("new file mode "):
            kind = "new"
        elif line.startswith("deleted file mode "):
            kind = "delete"
        elif not line.startswith("index ") and line not in (f"--- a/{path}", f"+++ b/{path}", "--- /dev/null", "+++ /dev/null"):
            stop(f"unknown header line {line!r}")
        at += 1

    hunks = []
    while at < len(lines):
        header = lines[at]
        match = HUNK_RE.match(header)
        if not match:
            stop(f"unexpected line after change {len(hunks)}: {header!r}")
        old_left, new_left = (int(match[g]) if match[g] is not None else 1 for g in (2, 3))
        old: list[str] = []
        new: list[str] = []
        at += 1
        while old_left or new_left:
            line = lines[at] if at < len(lines) else "end of file"
            sign, text = (line[0], line[1:]) if line else (" ", "")  # an editor may strip a blank context line
            if sign not in " +-" or (sign != "+" and not old_left) or (sign != "-" and not new_left):
                stop(f"change {len(hunks) + 1} ({header}) does not have the length it names")
            sides = [side for side, signs in ((old, " -"), (new, " +")) if sign in signs]
            old_left, new_left = old_left - (sign != "+"), new_left - (sign != "-")
            at += 1
            ended = at < len(lines) and lines[at].startswith("\\")  # "\ No newline at end of file"
            at += ended
            for side in sides:
                side.append(text if ended else text + "\n")
        hunks.append(Hunk(header, int(match[1]) - 1, old, new))
    if kind == "modify" and not hunks:
        stop("it holds no change")
    return Change(where, path, kind, hunks)


def apply_change(change: Change, before: bytes | None) -> bytes | None:
    """The file with the change applied; None stands for a file that does not exist.

    A hunk applies where its context and removed lines are found whole; of several places, the one
    nearest the recorded place counts. Every hunk is looked up in the file as it was, so the text one
    hunk adds is never taken for the place of another.
    """
    def stop(problem: str):
        raise ConversionError(f"{change.where} does not fit the source file {change.path}: {problem}")

    if change.kind == "new":
        if before is not None:
            stop("the file it adds is there already")
        return "".join(line for hunk in change.hunks for line in hunk.new).encode("utf-8")
    if before is None:
        stop("the file is missing")
    try:
        lines = split_lines(before.decode("utf-8"))
    except UnicodeDecodeError:
        stop("the file is not text")

    places: list[int] = []
    several = False
    for number, hunk in enumerate(change.hunks, 1):
        name, size = f"change {number} of {len(change.hunks)} ({hunk.header})", len(hunk.old)
        if size:
            found = [i for i in range(len(lines) - size + 1) if lines[i:i + size] == hunk.old]
        else:  # git writes a hunk without old lines only for an empty file
            found = [] if lines else [0]
        if not found:
            missing = next((line for line in hunk.old if line not in lines), None)
            stop(f"{name} has no place in it; " + (
                "its lines are there, but no longer together" if missing is None else f"this line is gone: {missing.strip()!r}"))
        found.sort(key=lambda i: abs(i - hunk.start))
        if len(found) > 1:
            several = True
            if abs(found[0] - hunk.start) == abs(found[1] - hunk.start):
                stop(f"{name} fits at lines {found[0] + 1} and {found[1] + 1}, equally far from its recorded place")
        places.append(found[0])

    # git writes hunks in the order of the file. Out of that order, a nearest match among several is a guess.
    if several and places != sorted(places):
        stop(f"its {len(change.hunks)} changes fit at several places and not in their order")
    in_file = sorted(zip(places, change.hunks), key=lambda pair: pair[0])
    for (first, hunk), (second, _) in zip(in_file, in_file[1:]):
        if first + len(hunk.old) > second:
            stop(f"two of its changes meet at line {second + 1}")
    for place, hunk in reversed(in_file):
        lines[place:place + len(hunk.old)] = hunk.new
    if change.kind == "delete":
        if lines:
            stop("the file it removes holds more than the change knows")
        return None
    return "".join(lines).encode("utf-8")


def read_changes(kit: Path = KIT) -> list[Change]:
    """Every diff of the changes folder, one per source file and each at that file's own path."""
    folder, changes = kit / "changes", []
    for file in sorted(folder.rglob("*")):
        if file.is_dir() or file.name in EXCLUDED_PARTS:
            continue
        name, where = file.relative_to(folder).as_posix(), file.relative_to(kit).as_posix()
        if not name.endswith(".diff"):
            raise ConversionError(f"{where} is no .diff file; the changes folder holds nothing else")
        changes.append(parse_change(file.read_bytes(), name.removesuffix(".diff"), where))
    if not changes:
        raise ConversionError(f"the changes folder is incomplete: {folder} holds no changes")
    return changes


def patched_tree(source: Source, tree: Path, kit: Path = KIT) -> int:
    """Write the source to `tree` with every change applied; the number of changed files."""
    changes = read_changes(kit)
    for name, data in source.files.items():
        path = tree / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    for change in changes:
        path = tree / change.path
        after = apply_change(change, path.read_bytes() if path.is_file() else None)
        if after is None:
            path.unlink()
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(after)
    return len(changes)


# The conversion ------------------------------------------------------------------------------------

def check_node() -> None:
    needed = f"Node.js {MIN_NODE} or newer is needed"
    node = shutil.which("node")
    if not node:
        raise ConversionError(f"{needed} to convert, and node was not found on the PATH")
    try:
        version = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=60).stdout.strip()
    except (OSError, subprocess.TimeoutExpired) as error:
        raise ConversionError(f"{needed}, and {node} does not run: {error}") from error
    match = re.match(r"v(\d+)\.", version)
    if not match or int(match[1]) < MIN_NODE:
        raise ConversionError(f"{needed}, and {node} is {version or 'of an unknown version'}")


def check_target(target: Path, source: Path | None, force: bool) -> None:
    source = HERE if source is None else source.expanduser().resolve()
    # The script's own repository may hold the target, which is the default; a given source may not.
    if source.is_dir() and source != HERE and (target == source or source in target.parents):
        raise ConversionError(f"the target lies inside the source, which is only read: {target}")
    if target.exists() and not target.is_dir():
        raise ConversionError(f"the target is a file: {target}")
    if target.is_dir() and any(target.iterdir()) and not force:
        raise ConversionError(f"the target is not empty: {target}. Use another folder, or --force to replace "
                              "what this script generated there")


@contextlib.contextmanager
def work_folder(target: Path):
    """A temporary folder beside the target, removed at the end. While the target's own parents do not
    exist it lies in the nearest folder that does, so a failure leaves none of them behind."""
    parent = next(p for p in target.resolve().parents if p.is_dir())
    with tempfile.TemporaryDirectory(prefix=".maister3-work-", dir=parent) as folder:
        yield Path(folder)


def run_tool(what: str, command: list, **options) -> subprocess.CompletedProcess:
    """Run a program to its end; what it says when it fails is the reason the conversion stops."""
    try:
        done = subprocess.run([str(part) for part in command], capture_output=True, text=True, encoding="utf-8",
                              errors="replace", timeout=300, **options)
    except subprocess.TimeoutExpired as error:
        raise ConversionError(f"{what} did not finish within {error.timeout:.0f} seconds") from error
    if done.returncode:
        said = (done.stdout + done.stderr).strip() or f"exit code {done.returncode}"
        raise ConversionError(f"{what} stopped the conversion:\n{said}")
    return done


def run_node(script: str, *args, **options) -> None:
    """Run a script of KIT/platform."""
    path = KIT / "platform" / script
    if not path.is_file():
        raise ConversionError(f"the changes folder is incomplete: {path} is missing")
    run_tool(script, ["node", path, *args], **options)


def check_models(plugin: Path, models: Path) -> None:
    """Judge the models.yml of the built plugin with the engine's own check; `models` is what the person gave."""
    engine = (plugin / "skills" / "workflow-engine" / "scripts" / "lib" / "subagents.mjs").resolve().as_uri()
    call = ("const engine = await import(process.argv[1]);"
            "process.stdout.write(JSON.stringify(engine.checkModelsFile(process.argv[2])));")
    said = run_tool("the check of the models file",
                    ["node", "--input-type=module", "-e", call, engine, (plugin / "models.yml").resolve()]).stdout
    result = json.loads(said)
    built = str((plugin / "models.yml").resolve())
    if result["errors"]:
        lines = [f"  {each['path']}: {each['message']}" if each.get("path") else f"  {each['message']}"
                 for each in result["errors"]]
        raise ConversionError(f"the models file {models} is wrong:\n" + "\n".join(lines).replace(built, str(models)))
    for warning in result["warnings"]:
        print(f"Warning: {warning.replace(built, str(models))}")


def check_syntax(bundle: Path) -> None:
    """Every script file of the bundle parses."""
    for path in sorted(bundle.rglob("*")):
        if path.suffix in SCRIPT_SUFFIXES and path.is_file():
            run_tool(f"the syntax check of {path.relative_to(bundle).as_posix()}", ["node", "--check", path])
    if os.name == "nt":
        shell = shutil.which("pwsh") or shutil.which("powershell")
        parse = ("$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseFile("
                 "$env:MAISTER3_PS1, [ref]$null, [ref]$errors); if ($errors) { $errors | Out-String; exit 1 }")
        if shell:
            run_tool("the syntax check of Install-Maister3.ps1", [shell, "-NoProfile", "-Command", parse],
                     env={**os.environ, "MAISTER3_PS1": str(bundle / "Install-Maister3.ps1")})
        else:
            print("Note: PowerShell was not found, so the syntax of Install-Maister3.ps1 was not checked")
    else:
        shell = shutil.which("bash")
        if shell:
            run_tool("the syntax check of install-maister3.sh", [shell, "-n", bundle / "install-maister3.sh"])
        else:
            print("Note: bash was not found, so the syntax of install-maister3.sh was not checked")


def check_registration(plugin: Path, scratch: Path) -> None:
    """Register a copy of the plugin against a stand-in for OpenCode and run one engine command from it."""
    home = scratch / "home"
    home.mkdir(parents=True)
    # A home of its own and no variable of a surrounding session, so only the bundle is judged.
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("CLAUDE", "MAISTER", "OPENCODE"))}
    env.update(HOME=str(home), USERPROFILE=str(home), XDG_CONFIG_HOME=str(home / "config"))
    run_node("stand-in.mjs", plugin, scratch, env=env)


def report(source: Source, plugin: Path, changed: int, models: bytes | None) -> str:
    """VALIDATION-REPORT.md. It names the source by version and content hash, never by its path or a date."""
    registry = json.loads((plugin / "registry.json").read_text(encoding="utf-8"))
    files = sum(1 for path in plugin.rglob("*") if path.is_file())
    lines = [
        "# Maister 3.x for OpenCode V2: validation report", "",
        f"- Source: Maister {source.version}, content SHA-256 `{content_hash(source)}`",
    ]
    if version_key(source.version) > version_key(BASE_VERSION):
        lines.append(f"- Note: the changes were made for Maister {BASE_VERSION}. {source.version} is newer: every "
                     "change found its place, and what the newer release added has not been looked at.")
    lines += [
        f"- Plugin folder: `plugins/{PLUGIN_NAME}/`, {files} files",
        f"- Registered: {len(registry['commands'])} commands, {len(registry['skills'])} skills, "
        f"{len(registry['agents'])} agents",
        f"- Changes applied: {changed} files",
        "- Models: nothing is set" if models is None else
        f"- Models: `models.yml` is the file given with `--models`, SHA-256 `{hashlib.sha256(models).hexdigest()}`",
        "",
        "## Checked before the bundle was written", "",
        "- No name, project folder or machine path that does not belong in the plugin folder",
        "- The syntax of every script file: `node --check`, and the install script of the converting machine's "
        "shell (`bash -n`, or PowerShell's parser on Windows) when that shell is installed",
        "- A copy of the plugin folder in a path with a space registers every command, skill and agent against a "
        "stand-in for OpenCode",
        "- No registered text and no session rule holds an unfilled path, the line that explains `<plugin root>` "
        "excepted",
        "- One engine command (`validate` of the development workflow) runs from that copy",
        "",
        "## Not checked", "",
        "- No OpenCode was started and no model was called. Made for OpenCode 2.5.1.",
        "",
    ]
    return "\n".join(lines)


def generate(source: Source, work: Path, changed: int, models: Path | None) -> Path:
    """Turn the patched plugin in `work` into the bundle folder, check it, and return that folder."""
    plugin, bundle = work / "plugin", work / "bundle"
    made = bundle / "plugins" / PLUGIN_NAME
    run_node("build.mjs", "--source", plugin, "--out", made)
    machine = {str(path) for path in (Path.home(), HERE, plugin.parent, plugin.parent.resolve())}
    run_node("bundle-check.mjs", made, *(f"--machine-path={path}" for path in sorted(machine)))
    given = None
    if models is not None:
        # Byte for byte, after the folder pass and the bundle check: the file is the person's own text.
        given = models.read_bytes()
        (made / "models.yml").write_bytes(given)
        check_models(made, models)
    for name, mode in BUNDLE_FILES.items():
        stored = KIT / "bundle" / name
        if not stored.is_file():
            raise ConversionError(f"the changes folder is incomplete: {stored} is missing")
        (bundle / name).write_bytes(lf(stored.read_bytes()))
        (bundle / name).chmod(mode)
    check_syntax(bundle)
    check_registration(made, work / "check")
    (bundle / REPORT).write_bytes(report(source, made, changed, given).encode("utf-8"))
    return bundle


def write_target(bundle: Path, target: Path) -> None:
    """Move the finished bundle to the target. What it replaces there is set aside first and comes back
    when a move fails; everything else in the target stays. When putting it back fails too, the folder
    that holds it is kept and named."""
    entries = [path.relative_to(bundle) for path in sorted([*bundle.glob("plugins/*"), *bundle.glob("*")])
               if path != bundle / "plugins"]
    # Beside the work folder, not inside it: it must outlive that folder when something goes wrong.
    replaced = Path(tempfile.mkdtemp(prefix="maister3-replaced-", dir=bundle.resolve().parent.parent))
    undo: list[tuple[Path, Path]] = []
    made: list[Path] = []  # folders created here, outermost first
    try:
        for entry in entries:
            new, old = target / entry, replaced / entry
            missing = [folder for folder in new.parents if not folder.exists()]
            made += reversed(missing)
            new.parent.mkdir(parents=True, exist_ok=True)
            if new.exists() or new.is_symlink():
                old.parent.mkdir(parents=True, exist_ok=True)
                new.rename(old)
                undo.append((old, new))
            (bundle / entry).rename(new)
            undo.append((new, bundle / entry))
    except BaseException as error:  # an interrupt leaves a half-written target too
        stuck = []
        for now, before in reversed(undo):
            try:
                now.rename(before)
            except OSError as failure:
                stuck.append(failure)
        for folder in reversed(made):
            with contextlib.suppress(OSError):  # not empty: it holds something that stays
                folder.rmdir()
        kept = any(path.is_symlink() or not path.is_dir() for path in replaced.rglob("*"))
        if not kept:
            shutil.rmtree(replaced, ignore_errors=True)
        if not stuck:
            raise
        raise PartlyWritten(
            f"the bundle could not be written to {target}: {error!r}. Putting the earlier files back failed too "
            f"({stuck[0]}), so the target is not as it was. " + (
                f"The files that could not be put back are kept in {replaced}; move them into the target by hand."
                if kept else "No earlier file is lost; files of the new bundle are still there.")) from error
    shutil.rmtree(replaced, ignore_errors=True)


def convert(source_path: Path | None, target: Path, force: bool, models: Path | None = None) -> None:
    check_node()
    check_target(target, source_path, force)
    if models is not None:
        models = models.expanduser().resolve()
        if not models.is_file():
            raise ConversionError(f"the models file is not there: {models}")
    source = read_source(source_path)
    print(f"Source: Maister {source.version}, content SHA-256 {content_hash(source)}\n  {source.description}")
    if version_key(source.version) > version_key(BASE_VERSION):
        print(f"Note: the changes were made for Maister {BASE_VERSION}; {source.version} is newer and is tried")
    with work_folder(target) as work:
        changed = patched_tree(source, work / "plugin")
        print(f"Changes applied: {changed} files")
        write_target(generate(source, work, changed, models), target)
    print(f"Bundle written: {target}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("source", nargs="?", type=Path,
                        help="Maister 3.1 repository, plugin folder or ZIP (default: the repository of this script)")
    parser.add_argument("--target", type=Path, default=HERE / "maister3-opencode-v2",
                        help="folder for the bundle (default: maister3-opencode-v2 beside this script)")
    parser.add_argument("--force", action="store_true", help="write into a target that is not empty")
    parser.add_argument("--models", type=Path, metavar="FILE",
                        help="a models.yml for the bundle, checked and then copied byte for byte")
    args = parser.parse_args()
    try:
        convert(args.source, args.target.expanduser().resolve(), args.force, args.models)
    except PartlyWritten as error:
        print(f"ERROR: {error}", file=sys.stderr)
        return 2
    except (ConversionError, OSError) as error:
        print(f"ERROR: {error}\nNothing was written.", file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
