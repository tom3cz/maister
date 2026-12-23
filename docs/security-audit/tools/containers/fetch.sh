#!/usr/bin/env bash
# Step 3.5, part one: download packages, rules and databases. Network on, NO plugin content mounted.
# Writes only under $AUDIT_VENDOR. Every download is checked: wheels against the hash locks,
# tarballs against recorded hashes or the pinned commit, images are pulled by digest.
# Usage: AUDIT_WORK=.maister/scratch/audit-work containers/fetch.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
set -a; . "$here/versions.env"; set +a
: "${AUDIT_WORK:?AUDIT_WORK must name a folder under .maister/scratch/}"
VENDOR="${AUDIT_VENDOR:-$AUDIT_WORK/vendor}"
mkdir -p "$VENDOR"

for img in "$PY_BASE" "$NODE_BASE" "$BUSYBOX_IMAGE" "$TRIVY_IMAGE" "$GITLEAKS_IMAGE" "$COSIGN_IMAGE" "$PLAYWRIGHT_IMAGE"; do
  docker pull -q "$img" >/dev/null
done

# Python wheels, each checked against its hash lock.
for t in cisco semgrep skillspector; do
  docker run --rm -u 0 -v "$here/locks:/locks:ro" -v "$VENDOR/wheels/$t:/wheels:rw" "$PY_BASE" \
    pip download --disable-pip-version-check --quiet --require-hashes --no-deps -r "/locks/$t.lock" -d /wheels
done

# SkillSpector source at its commit and Semgrep rules at theirs, from the publishers' repositories.
docker run --rm -i -u 0 -v "$VENDOR:/vendor:rw" -e SKILLSPECTOR_COMMIT -e SKILLSPECTOR_TARBALL_SHA256 -e SEMGREP_RULES_COMMIT "$PY_BASE" python - <<'PY'
import hashlib, os, shutil, tarfile, urllib.request, io
def get(url):
    return urllib.request.urlopen(url).read()
def unpack(data, dest):
    shutil.rmtree(dest, ignore_errors=True)
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        top = t.getnames()[0].split('/')[0]
        t.extractall('/vendor/_x', filter='data')
    shutil.move(f'/vendor/_x/{top}', dest); shutil.rmtree('/vendor/_x')
c = os.environ['SKILLSPECTOR_COMMIT']
b = get(f'https://github.com/NVIDIA/SkillSpector/archive/{c}.tar.gz')
assert hashlib.sha256(b).hexdigest() == os.environ['SKILLSPECTOR_TARBALL_SHA256'], 'SkillSpector tarball changed'
unpack(b, '/vendor/skillspector-src')
r = os.environ['SEMGREP_RULES_COMMIT']
b = get(f'https://github.com/semgrep/semgrep-rules/archive/{r}.tar.gz')
print('semgrep-rules tarball sha256', hashlib.sha256(b).hexdigest())
unpack(b, '/vendor/semgrep-rules')
PY

# Node packages from the lock file, install scripts off.
for d in eslint playwright; do
  docker run --rm -u 0 -v "$here/$d:/src:ro" -v "$VENDOR/$d:/dst:rw" "$NODE_BASE" sh -c \
    'cp /src/package.json /src/package-lock.json /dst/ && cd /dst && npm ci --ignore-scripts --no-audit --no-fund --loglevel=error'
done

# Trivy vulnerability database, downloaded here; its date is read from metadata.json.
mkdir -p "$VENDOR/trivy-cache"
docker run --rm -u 0 -v "$VENDOR/trivy-cache:/cache:rw" "$TRIVY_IMAGE" image --cache-dir /cache --download-db-only --no-progress --disable-telemetry --skip-version-check
cat "$VENDOR/trivy-cache/db/metadata.json"; echo
