#!/usr/bin/env bash
# Regenerates the hash-locked lists in locks/ and eslint/package-lock.json.
# Network on, no plugin content mounted: only locks/ and eslint/ are.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
set -a; . "$here/versions.env"; set +a
docker run --rm -u 0 -v "$here/locks:/locks:rw" -e SKILLSPECTOR_COMMIT -e SKILLSPECTOR_TARBALL_SHA256 \
  "$PY_BASE" sh -c '
set -e
python -m venv /tmp/v
/tmp/v/bin/pip install -q --disable-pip-version-check --require-hashes -r /locks/uv-bootstrap.txt
cd /locks
for t in cisco semgrep; do
  /tmp/v/bin/uv pip compile --generate-hashes --python-version 3.13 --python-platform x86_64-manylinux_2_28 --no-header -q $t.in -o $t.lock
done
mkdir /tmp/s && cd /tmp/s
python - <<PY
import urllib.request, hashlib, os
b = urllib.request.urlopen("https://github.com/NVIDIA/SkillSpector/archive/%s.tar.gz" % os.environ["SKILLSPECTOR_COMMIT"]).read()
assert hashlib.sha256(b).hexdigest() == os.environ["SKILLSPECTOR_TARBALL_SHA256"], "SkillSpector tarball changed"
open("s.tgz", "wb").write(b)
PY
tar xzf s.tgz && cd SkillSpector-*
/tmp/v/bin/uv export --frozen --no-dev --no-emit-project --format requirements-txt --no-header -o /locks/skillspector.lock
chown -R 0:0 /locks'
for d in eslint playwright; do
  docker run --rm -u 0 -v "$here/$d:/e:rw" "$NODE_BASE" sh -c 'cd /e && npm install --package-lock-only --ignore-scripts --no-audit --no-fund --loglevel=error && chown -R 0:0 /e'
done
