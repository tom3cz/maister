#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# Cisco skill-scanner in its container: no network, so only its static analyzers can run.
# Usage: run-cisco-skill-scanner.sh [skill-scanner arguments]   (default: --version)
AUDIT_TOOL=cisco-skill-scanner
AUDIT_ENV=(PYTHONDONTWRITEBYTECODE=1)
[ $# -gt 0 ] || set -- --version
audit_run "$IMG_CISCO" skill-scanner "$@"
