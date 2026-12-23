#!/bin/sh
# SkillSpector run from its pinned source tree; same entry point its pyproject declares.
exec python -c 'import sys; from skillspector.cli_entry import app; sys.argv[0] = "skillspector"; app()' "$@"
