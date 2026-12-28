import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const containers = join(here, '..', 'containers');
const toolsFile = join(here, '..', '..', 'raw', 'tools.json');
const aiRecord = join(here, '..', '..', 'raw', 'skillspector-ai', 'record.json');

const REQUIRED = ['id', 'publisher', 'publisher_url', 'package', 'version', 'pin', 'advisory_check'];

test('every tool entry carries publisher URL, exact package or image, version, digest or hash and advisory check', () => {
  const tools = [...JSON.parse(readFileSync(toolsFile, 'utf8')).tools, JSON.parse(readFileSync(aiRecord, 'utf8')).tool];
  assert.ok(tools.length >= 9, 'all scanner tools are listed');
  for (const t of tools) {
    // A host check is the installed Claude Code's own command, not a downloaded package: it has no publisher page, package or advisory check.
    if (t.kind === 'host check') { assert.ok(t.id && t.version && t.pin, `${t.id ?? '?'}: a host check names its version and pin`); continue; }
    for (const k of REQUIRED) assert.ok(t[k], `${t.id ?? '?'}: missing ${k}`);
    assert.match(t.publisher_url, /^https:\/\//, `${t.id}: publisher_url`);
    assert.match(String(t.version), /^v?\d+\.\d+/, `${t.id}: version is exact`);
    if (t.status === 'unavailable') {
      assert.ok(t.reason, `${t.id}: an unavailable tool names its reason`);
      continue;
    }
    assert.match(t.pin, /sha256:[0-9a-f]{64}|^[0-9a-f]{40}$|lock/, `${t.id}: pin is a digest, a commit or a hash lock`);
    const a = t.advisory_check;
    assert.ok(a.checked_on && a.sources?.length && Array.isArray(a.affecting), `${t.id}: advisory check recorded`);
    assert.equal(a.pin_postdates_all_affecting, true, `${t.id}: pin postdates every affecting advisory`);
  }
});

test('every run script passes the isolation flags and nothing that weakens them', () => {
  const common = readFileSync(join(containers, 'common.sh'), 'utf8');
  for (const flag of ['--network none', '--read-only', '--cap-drop ALL', '--security-opt no-new-privileges',
    '--memory ', '--pids-limit ', '--user ', ':/plugin:ro', '--tmpfs /tmp']) {
    assert.ok(common.includes(flag), `common.sh lacks ${flag}`);
  }
  const runs = readdirSync(containers).filter((f) => /^run-.*\.sh$/.test(f));
  assert.ok(runs.length >= 8, 'one run script per tool');
  for (const f of runs) {
    const s = readFileSync(join(containers, f), 'utf8');
    assert.match(s, /\.\s+"?\$\(dirname "\$0"\)\/common\.sh|source .*common\.sh/, `${f} sources common.sh`);
    assert.match(s, /audit_run\b/, `${f} starts its container through audit_run`);
    for (const bad of [/docker\.sock/, /--privileged/, /--network[ =](?!none)/, /--env-file/, /\$HOME|~\//, /--cap-add/,
      /--pid[ =]host/, /--userns[ =]host/, /\s-e\s+[A-Za-z_]+(\s|$)/, /--read-only=false/]) {
      assert.ok(!bad.test(s), `${f} matches forbidden ${bad}`);
    }
    assert.ok(!/docker run/.test(s), `${f} calls docker run directly instead of audit_run`);
  }
});
