#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# Patch trial in the pinned Node image (git, bash, make), on a throwaway clone given as AUDIT_PLUGIN.
# The throwaway project mount is a read-write copy the caller names in AUDIT_PROJECT.
# Usage: run-node-trial.sh <command...>   (default: node --version)
AUDIT_TOOL=node-trial
AUDIT_ENV=(NO_UPDATE_NOTIFIER=1)
AUDIT_MOUNTS=("${AUDIT_PROJECT:-$AUDIT_WORK/project}:/project:rw")
mkdir -p "${AUDIT_PROJECT:-$AUDIT_WORK/project}"; chmod 0777 "${AUDIT_PROJECT:-$AUDIT_WORK/project}"
[ $# -gt 0 ] || set -- node --version
audit_run "$IMG_TRIAL" "$@"
