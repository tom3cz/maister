#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# gitleaks; use --redact so no secret value reaches the output. Usage: run-gitleaks.sh [arguments]   (default: version)
AUDIT_TOOL=gitleaks
AUDIT_ENV=()
[ $# -gt 0 ] || set -- version
audit_run "$GITLEAKS_IMAGE" "$@"
