#!/usr/bin/env bash
# Starts each tool in its container (no network, all isolation flags) and prints its version.
# Usage: AUDIT_WORK=.maister/scratch/audit-work containers/check-tools.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${AUDIT_WORK:?AUDIT_WORK must name a folder under .maister/scratch/}"
export AUDIT_PLUGIN="$AUDIT_WORK/empty-plugin"; mkdir -p "$AUDIT_PLUGIN"
for t in cisco-skill-scanner skillspector semgrep eslint gitleaks trivy playwright node-trial; do
  printf '%-22s' "$t"
  "$here/run-$t.sh" 2>&1 | grep -v "^$" | head -1 || true
done
