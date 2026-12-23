#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# Semgrep with the rules baked into the image at the pinned commit; metrics and version check off.
# Usage: run-semgrep.sh [semgrep arguments]   (default: --version)
AUDIT_TOOL=semgrep
AUDIT_ENV=(SEMGREP_SEND_METRICS=off SEMGREP_ENABLE_VERSION_CHECK=0 SEMGREP_FORCE_COLOR=0 PYTHONDONTWRITEBYTECODE=1)
[ $# -gt 0 ] || set -- --version
audit_run "$IMG_SEMGREP" semgrep "$@"
