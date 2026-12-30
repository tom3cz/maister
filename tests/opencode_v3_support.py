"""Shared support for the tests of convert_maister3_to_opencode_v2.py.

What it offers a test file:

    source_31()             the Maister 3.1.0 source: a folder, or what MAISTER31_SOURCE names
    converter()             the script as a module
    run_script(...)         one run of the script's command line
    bundle()                the bundle of 3.1.0; converted once per test process
    run_node_tests(area)    tests/opencode_v3_<area>.test.mjs on that bundle, its path in MAISTER3_BUNDLE

Environment variables:

    MAISTER31_SOURCE   a Maister 3.1.0 folder or ZIP. Without it the source is commit 2e432e7 of this
                       clone; with neither, a test that needs it is skipped with a message. Only
                       tests/opencode_v3_changes.py takes a newer release here.
    MAISTER3_WORKTREE  a working copy made by tests/opencode_v3_changes.py from the same source. The
                       tests then convert that copy, through the diffs `save` would write, instead of
                       the stored changes.

Every temporary folder is removed when the test process ends.
"""
from __future__ import annotations

import atexit
import functools
import importlib.util
import io
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
SCRIPT = REPO / "convert_maister3_to_opencode_v2.py"
KIT = REPO / "maister3_opencode"
TESTS = REPO / "tests"
COMMIT_31 = "2e432e77bc85e6f4522e2b78f734e7ae1c4ff2e9"  # Maister 3.1.0
PLUGIN = "plugins/maister"


def git_env() -> dict[str, str]:
    """This process's environment without git settings of the machine or of a surrounding git command."""
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    return env


@functools.cache
def workspace() -> Path:
    """The process's own temporary folder."""
    folder = Path(tempfile.mkdtemp(prefix="maister3-tests-"))
    atexit.register(shutil.rmtree, folder, ignore_errors=True)
    return folder


def has_commit(commit: str) -> bool:
    if not shutil.which("git"):
        return False
    return subprocess.run(["git", "-C", str(REPO), "cat-file", "-e", commit + "^{commit}"],
                          capture_output=True, env=git_env()).returncode == 0


@functools.cache
def commit_folder(commit: str) -> Path:
    """The marketplace file and the plugin folder of a commit of this clone, as a repository folder."""
    if not has_commit(commit):
        raise unittest.SkipTest(f"commit {commit[:7]} is not in this clone")
    archive = subprocess.run(
        ["git", "-C", str(REPO), "archive", "--format=zip", commit, ".claude-plugin", PLUGIN],
        capture_output=True, check=True, env=git_env()).stdout
    folder = workspace() / commit[:7]
    with zipfile.ZipFile(io.BytesIO(archive)) as z:
        z.extractall(folder)
    return folder


def source_31() -> Path:
    """The Maister 3.1.0 source, or a skipped test."""
    named = os.environ.get("MAISTER31_SOURCE")
    if named:
        path = Path(named).expanduser().resolve()
        if not path.exists():
            raise RuntimeError(f"MAISTER31_SOURCE names nothing: {path}")
        return path
    if not has_commit(COMMIT_31):
        raise unittest.SkipTest(
            "no Maister 3.1.0 source: commit 2e432e7 is not in this clone and MAISTER31_SOURCE is not set")
    return commit_folder(COMMIT_31)


@functools.cache
def script() -> Path:
    """The script under test: the repository's, or a copy beside the changes of MAISTER3_WORKTREE."""
    worktree = os.environ.get("MAISTER3_WORKTREE")
    if not worktree:
        return SCRIPT
    import opencode_v3_changes as changes  # it imports this module

    folder = workspace() / "worktree"
    folder.mkdir()
    changes.write_kit(Path(worktree).resolve(), folder / KIT.name)
    return Path(shutil.copy(SCRIPT, folder / SCRIPT.name))


def load_script(path: Path):
    spec = importlib.util.spec_from_file_location("converter_v3", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses look their module up
    spec.loader.exec_module(module)
    return module


@functools.cache
def converter():
    return load_script(script())


def run_script(*args, path: Path | None = None, env: dict[str, str] | None = None) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, "-I", "-B", str(path or script()), *map(str, args)],
                          capture_output=True, text=True, encoding="utf-8", timeout=600, env=env)


@functools.cache
def _conversion() -> tuple[Path, subprocess.CompletedProcess]:
    target = workspace() / "bundle"
    return target, run_script(source_31(), "--target", target)


def bundle() -> Path:
    """The bundle folder of 3.1.0, the one that holds plugins/maister3/. Converted once per test process."""
    if not shutil.which("node"):
        raise unittest.SkipTest("Node.js is not installed")
    target, result = _conversion()
    if result.returncode != 0:
        raise AssertionError(f"the conversion failed ({result.returncode}):\n{result.stdout}{result.stderr}")
    return target


def run_node_tests(area: str) -> str:
    """Run tests/opencode_v3_<area>.test.mjs on the bundle and return its output; an AssertionError when one
    fails, and also when none ran."""
    test_file = TESTS / f"opencode_v3_{area}.test.mjs"
    if not test_file.is_file():
        raise AssertionError(f"no such test file: {test_file}")
    env = {**os.environ, "MAISTER3_BUNDLE": str(bundle())}
    result = subprocess.run(["node", "--test", "--test-reporter=tap", str(test_file)], cwd=REPO,
                            capture_output=True, text=True, encoding="utf-8", timeout=900, env=env)
    output = result.stdout + result.stderr
    passed = re.search(r"^# pass (\d+)$", result.stdout, re.M)
    # Node reports a file without a test as one passed test, under the file's own name.
    tests = [name for name in re.findall(r"^\s*# Subtest: (.*)$", result.stdout, re.M) if not name.endswith(test_file.name)]
    if result.returncode != 0 or not tests or not passed or passed.group(1) == "0":
        raise AssertionError(f"{test_file.name} (exit code {result.returncode}):\n{output}")
    return output
