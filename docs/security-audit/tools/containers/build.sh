#!/usr/bin/env bash
# Step 3.5, part two: build the images from the downloaded files. The build has no network
# and no plugin content; the vendor folder is its only extra context.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
set -a; . "$here/versions.env"; set +a
: "${AUDIT_WORK:?AUDIT_WORK must name a folder under .maister/scratch/}"
VENDOR="${AUDIT_VENDOR:-$AUDIT_WORK/vendor}"
b() { # name tag base-arg-name base-value
  docker build -q --network none --build-context "vendor=$VENDOR" --build-arg "$3=$4" -f "$here/Dockerfile.$1" -t "$2" "$here" >/dev/null
  echo "built $2 $(docker image inspect --format '{{.Id}}' "$2")"
}
b cisco "$IMG_CISCO" PY_BASE "$PY_BASE"
b semgrep "$IMG_SEMGREP" PY_BASE "$PY_BASE"
b skillspector "$IMG_SKILLSPECTOR" PY_BASE "$PY_BASE"
b eslint "$IMG_ESLINT" NODE_BASE "$NODE_BASE"
# The trial image is the pinned glibc Node image (it ships git, bash and make); give it the audit tag.
docker tag "$NODE_BASE" "$IMG_TRIAL"
