#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# SkillSpector, static checks. The AI scan is a different script (the bridge's) and is not started here.
# Usage: run-skillspector.sh [skillspector arguments]   (default: --version)
AUDIT_TOOL=skillspector
AUDIT_ENV=(PYTHONDONTWRITEBYTECODE=1)
[ $# -gt 0 ] || set -- --version
audit_run "$IMG_SKILLSPECTOR" skillspector "$@"
