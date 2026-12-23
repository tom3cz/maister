#!/usr/bin/env bash
# Shared by every run script. Defines audit_run, the one place that starts a scanner container.
#
# Inputs, set by the caller before audit_run:
#   AUDIT_TOOL         short name; output folder is $AUDIT_WORK/out/$AUDIT_TOOL
#   AUDIT_PLUGIN       folder holding the exported plugin; mounted read-only at /plugin
#   AUDIT_WORK         work folder under the scratch folder (never a home folder)
#   AUDIT_ENV          array of NAME=value pairs passed in; nothing else reaches the container
#   AUDIT_MOUNTS       array of extra `-v` specs (read-only unless a script says otherwise)
#   AUDIT_ENTRYPOINT   optional entrypoint override
#   AUDIT_MEMORY       optional memory limit, default 2g
# Rootless Docker: the container user maps to a sub-uid the host user cannot read, so the
# output folder is made world-writable up front and emptied or copied out through a container.
set -euo pipefail
AUDIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
set -a; . "$AUDIT_DIR/versions.env"; set +a
: "${AUDIT_WORK:?AUDIT_WORK must name a folder under .maister/scratch/}"
: "${AUDIT_VENDOR:=$AUDIT_WORK/vendor}"

audit_run() {
  local image="$1"; shift
  local out="$AUDIT_WORK/out/$AUDIT_TOOL"
  local args=() kv m
  mkdir -p "$out"; chmod 0777 "$out"
  for kv in ${AUDIT_ENV[@]+"${AUDIT_ENV[@]}"}; do args+=(-e "$kv"); done
  for m in ${AUDIT_MOUNTS[@]+"${AUDIT_MOUNTS[@]}"}; do args+=(-v "$m"); done
  [ -n "${AUDIT_ENTRYPOINT:-}" ] && args+=(--entrypoint "$AUDIT_ENTRYPOINT")
  docker run --rm --name "audit-$AUDIT_TOOL-$$" \
    --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
    --memory "${AUDIT_MEMORY:-2g}" --memory-swap "${AUDIT_MEMORY:-2g}" --pids-limit 512 --cpus 2 \
    --user 10001:10001 --tmpfs /tmp:rw,nosuid,size=512m -e HOME=/tmp \
    -v "${AUDIT_PLUGIN:?AUDIT_PLUGIN must name the exported plugin}:/plugin:ro" -v "$out:/out:rw" \
    ${args[@]+"${args[@]}"} "$image" "$@"
}

# A helper container as the namespace's root: the only way to reach files the scanner user wrote.
audit_root_helper() {
  docker run --rm --network none --read-only --cap-drop ALL \
    --cap-add CHOWN --cap-add DAC_OVERRIDE --cap-add FOWNER --security-opt no-new-privileges \
    --memory 256m --pids-limit 64 --user 0:0 -v "$AUDIT_WORK:/w:rw" "$BUSYBOX_IMAGE" "$@"
}

# Copies regular files only (no links, devices or sockets) from the output folder to $1, redacting secrets.
audit_collect() {
  local dest="$1" out="$AUDIT_WORK/out/$AUDIT_TOOL"
  audit_root_helper chown -R 0:0 "/w/out/$AUDIT_TOOL"
  mkdir -p "$dest"
  (cd "$out" && find . -type f ! -type l -print0) | while IFS= read -r -d '' f; do
    mkdir -p "$dest/$(dirname "$f")"; cp "$out/$f" "$dest/$f"
    audit_redact "$dest/$f"
  done
}

# Secret values and home paths written as placeholders; text files only.
audit_redact() {
  grep -Iq . "$1" 2>/dev/null || return 0
  sed -E -i \
    -e 's/-----BEGIN [A-Z ]*PRIVATE KEY-----.*/[REDACTED PRIVATE KEY]/' \
    -e 's/(AKIA|ASIA)[0-9A-Z]{16}/[REDACTED AWS KEY]/g' \
    -e 's/(ghp|gho|ghs|ghu|ghr)_[A-Za-z0-9]{30,}/[REDACTED GITHUB TOKEN]/g' \
    -e 's/github_pat_[A-Za-z0-9_]{30,}/[REDACTED GITHUB TOKEN]/g' \
    -e 's/xox[baprs]-[A-Za-z0-9-]{10,}/[REDACTED SLACK TOKEN]/g' \
    -e 's/sk-[A-Za-z0-9_-]{20,}/[REDACTED API KEY]/g' \
    -e 's/AIza[0-9A-Za-z_-]{35}/[REDACTED API KEY]/g' \
    -e 's#/home/[A-Za-z0-9._-]+#~#g' "$1"
}

# Removes a tool's output folder through a container (its files belong to the scanner user).
audit_cleanup() {
  audit_root_helper find "/w/out/$AUDIT_TOOL" -mindepth 0 -delete
}
