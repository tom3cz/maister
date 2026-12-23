#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# ESLint with the security plugins and the audit's config (/opt/eslint/eslint.config.mjs).
# Usage: run-eslint.sh [eslint arguments]   (default: --version)
AUDIT_TOOL=eslint
AUDIT_ENV=(NO_UPDATE_NOTIFIER=1)
[ $# -gt 0 ] || set -- --version
audit_run "$IMG_ESLINT" eslint "$@"
