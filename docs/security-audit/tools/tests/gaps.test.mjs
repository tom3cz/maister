// Group 54: gaps left by the other groups' tests. Acceptance checks without a planted fault
// (2, 4, 6, 7, 8), the privacy check, the redaction of home paths and the staging map's pass-through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { build, writeBuild } from '../build-report.mjs';
import { checkAll, checkPrivacy } from '../check-report.mjs';
import { redact } from '../containers/trial.mjs';
import { fixture, here } from './report-fixture.mjs';

const rd = (f, p) => JSON.parse(fs.readFileSync(path.join(f.audit, p), 'utf8'));
const wr = (f, p, o) => fs.writeFileSync(path.join(f.audit, p), JSON.stringify(o, null, 1) + '\n');
const rebuild = (f) => writeBuild(f.audit, build(f.audit));
const failed = (res, n) => (res[n] || []).length > 0;
// A home-style path is built from parts so that no file of the audit holds one whole.
const homePath = (...rest) => ['', 'home', 'someone', ...rest].join('/');

test('check 2 fails when a line is not covered by the ranges read', () => {
  const f = fixture();
  const rows = rd(f, 'data/files.json'); rows[0].ranges_read = [[1, 2]]; wr(f, 'data/files.json', rows);
  rebuild(f);
  assert.ok(failed(checkAll(f), 2));
});

test('check 2 fails when a file row shares its sentence with another row', () => {
  const f = fixture();
  const rows = rd(f, 'data/files.json'); rows[1].sentence = rows[0].sentence; wr(f, 'data/files.json', rows);
  rebuild(f);
  assert.ok(failed(checkAll(f), 2));
});

test('check 4 fails when a file row lists a finding that does not exist', () => {
  const f = fixture();
  const rows = rd(f, 'data/files.json'); rows[1].findings = ['F-099']; wr(f, 'data/files.json', rows);
  rebuild(f);
  assert.ok(failed(checkAll(f), 4));
});

test('check 6 fails when a rejected lead has no evidence', () => {
  const f = fixture();
  const d = rd(f, 'data/findings.json'); d.leads[5].evidence = ''; wr(f, 'data/findings.json', d);
  rebuild(f);
  assert.ok(failed(checkAll(f), 6));
});

test('check 7 fails when a scanner result is rejected without a reason', () => {
  const f = fixture();
  const s = rd(f, 'data/scanner-results.json'); s[0].results[0].disposition = 'rejected'; s[0].results[0].reason = ''; wr(f, 'data/scanner-results.json', s);
  rebuild(f);
  assert.ok(failed(checkAll(f), 7));
});

test('check 7 fails when a tool requirement R1 names has no record', () => {
  const f = fixture();
  assert.deepEqual(checkAll(f)[7], []);
  const t = rd(f, 'raw/tools.json'); wr(f, 'raw/tools.json', t.filter((x) => x.name !== 'gitleaks'));
  assert.deepEqual(checkAll(f)[7], ['R1 tool gitleaks has no tool record']);
  wr(f, 'raw/tools.json', t);
  fs.rmSync(path.join(f.audit, 'raw/skillspector-ai/record.json'));
  assert.deepEqual(checkAll(f)[7], ['R1 tool NVIDIA SkillSpector, AI scan has no tool record']);
});

test('check 8 fails when a URL has no valid class', () => {
  const f = fixture();
  const d = rd(f, 'data/findings.json'); d.urls[0].class = 'probably fine'; wr(f, 'data/findings.json', d);
  rebuild(f);
  assert.ok(failed(checkAll(f), 8));
});

test('the privacy check flags a home path and passes a clean folder', () => {
  const f = fixture();
  const clean = checkPrivacy({ audit: f.audit }).filter((m) => /absolute home path/.test(m));
  assert.deepEqual(clean, []);
  fs.writeFileSync(path.join(f.audit, 'note.txt'), `opened ${homePath('project', 'x.md')} here\n`);
  assert.ok(checkPrivacy({ audit: f.audit }).some((m) => m.startsWith('note.txt') && /absolute home path/.test(m)));
});

test('redact writes home paths and this host name as placeholders', () => {
  const out = redact(`at ${homePath('work', 'a b')} and ${['', 'Users', 'someone', 'x'].join('/')}`);
  assert.equal(out, 'at ~/work/a b and ~/x');
  const host = os.hostname();
  if (host && host.length > 2) assert.equal(redact(`on ${host} now`), 'on <host> now');
});

test('the staging map passes a file it never staged through untouched', async () => {
  const mod = await import(path.join(here, '..', 'containers', 'stage-skills.mjs'));
  const r = mod.mapResult({ entries: [] }, { file: './skills/z/SKILL.md', line: 7 });
  assert.deepEqual([r.file, r.line, r.rejected, r.staged], ['skills/z/SKILL.md', 7, false, false]);
});
