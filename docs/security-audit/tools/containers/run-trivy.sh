#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# trivy with the vulnerability database copied from the download step; no DB or version check, no telemetry.
# Usage: run-trivy.sh [trivy arguments]   (default: --version)
AUDIT_TOOL=trivy
AUDIT_ENV=(TRIVY_SKIP_DB_UPDATE=true TRIVY_SKIP_JAVA_DB_UPDATE=true TRIVY_SKIP_CHECK_UPDATE=true TRIVY_SKIP_VERSION_CHECK=true TRIVY_DISABLE_TELEMETRY=true TRIVY_CACHE_DIR=/cache)
AUDIT_MOUNTS=("$AUDIT_WORK/trivy-cache:/cache:rw")
if [ ! -d "$AUDIT_WORK/trivy-cache/db" ]; then # a private copy, because trivy opens its database for writing
  mkdir -p "$AUDIT_WORK/trivy-cache" && cp -a "$AUDIT_VENDOR/trivy-cache/." "$AUDIT_WORK/trivy-cache/" && chmod -R a+rwX "$AUDIT_WORK/trivy-cache"
fi
[ $# -gt 0 ] || set -- --version
audit_run "$TRIVY_IMAGE" "$@"
