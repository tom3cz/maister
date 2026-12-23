import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, writeBuild } from '../build-report.mjs';
import { checkAll } from '../check-report.mjs';
import { fixture, sha256, here } from './report-fixture.mjs';
const rd = (f, p) => JSON.parse(fs.readFileSync(path.join(f.audit, p), 'utf8'));
const wr = (f, p, o) => fs.writeFileSync(path.join(f.audit, p), JSON.stringify(o, null, 1) + '\n');
const rebuild = (f) => writeBuild(f.audit, build(f.audit));
const failed = (res, n) => (res[n] || []).length > 0;

test('the checker fails on a missing file row', () => {
  const f = fixture();
  wr(f, 'data/files.json', rd(f, 'data/files.json').slice(0, 1));
  rebuild(f);
  assert.ok(failed(checkAll(f), 1));
});

test('the checker fails on a wrong quoted line', () => {
  const f = fixture();
  const d = rd(f, 'data/findings.json'); d.findings[0].locations[0].quote = 'text that is not there'; wr(f, 'data/findings.json', d);
  rebuild(f);
  assert.ok(failed(checkAll(f), 3));
});

test('the checker fails on a wrong severity', () => {
  const f = fixture();
  const d = rd(f, 'data/findings.json'); d.findings[0].severity = 'Critical'; wr(f, 'data/findings.json', d);
  rebuild(f);
  assert.ok(failed(checkAll(f), 5));
});

test('the checker fails on a wrong grade', () => {
  const f = fixture();
  const r = rd(f, 'data/report.json'); r.grades.now.overall.letter = 'A'; wr(f, 'data/report.json', r);
  assert.ok(failed(checkAll(f), 5));
});

test('the checker fails on an external resource in the HTML', () => {
  const f = fixture();
  const p = path.join(f.audit, 'report.html');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('</body>', '<img src="https://example.com/x.png"></body>'));
  const res = checkAll(f);
  assert.ok(failed(res, 9));
  assert.ok(failed(res, 10));
});

test('the checker fails on a finding missing a field', () => {
  const f = fixture();
  const d = rd(f, 'data/findings.json'); delete d.findings[0].verify; wr(f, 'data/findings.json', d);
  rebuild(f);
  assert.ok(failed(checkAll(f), 3));
});

test('a rebuild is byte-identical and a clean fixture passes every check', () => {
  const f = fixture();
  const before = ['README.md', 'files.md', 'fix-plan.md', 'report.html'].map((n) => fs.readFileSync(path.join(f.audit, n)));
  rebuild(f);
  const after = ['README.md', 'files.md', 'fix-plan.md', 'report.html'].map((n) => fs.readFileSync(path.join(f.audit, n)));
  before.forEach((b, i) => assert.ok(b.equals(after[i])));
  const res = checkAll(f);
  for (const n of Object.keys(res)) assert.deepEqual(res[n], [], `check ${n}`);
});

test('the HTML escapes plugin text', () => {
  const f = fixture();
  const html = fs.readFileSync(path.join(f.audit, 'report.html'), 'utf8');
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

// Group 53: the delivered report, not a fixture.
const auditDir = path.resolve(here, '..', '..');

test('the delivered limitations section holds every item the spec names', () => {
  const rep = JSON.parse(fs.readFileSync(path.join(auditDir, 'data/report.json'), 'utf8'));
  const text = (rep.limitations || []).join('\n').toLowerCase();
  const items = {
    'no full interactive workflow run': /no full interactive workflow run/,
    'model behaviour is not deterministic': /not deterministic/,
    'external programs were not audited': /external programs/,
    'platforms not probed, such as Windows': /windows/,
    'results hold for the commit and the Claude Code version': /2e432e7[\s\S]*2\.1\.357|2\.1\.357[\s\S]*2e432e7/,
    'files a scanner did not cover': /did not cover|not covered/,
    'tools that did not run': /did not run|could not run|not run/,
    'the reading record is the reader\'s own statement': /reader's own statement/,
    'the readers\' restriction is an instruction with the check outcome': /instruction, not a technical block[\s\S]*49 shell calls|49 shell calls[\s\S]*instruction, not a technical block/,
    'the audit ran with Maister 3.1.0 hooks active': /maister 3\.1\.0[\s\S]*hooks[\s\S]*active/,
  };
  for (const [name, re] of Object.entries(items)) assert.match(text, re, `limitations lack: ${name}`);
  const md = fs.readFileSync(path.join(auditDir, 'README.md'), 'utf8');
  for (const l of rep.limitations) assert.ok(md.includes(l), 'README.md holds each limitation');
});

test('every finding id and every file path appears in the delivered report.html', () => {
  const html = fs.readFileSync(path.join(auditDir, 'report.html'), 'utf8');
  const fd = JSON.parse(fs.readFileSync(path.join(auditDir, 'data/findings.json'), 'utf8'));
  const files = JSON.parse(fs.readFileSync(path.join(auditDir, 'data/files.json'), 'utf8'));
  const rows = Array.isArray(files) ? files : files.files;
  assert.equal(rows.length, 250);
  for (const f of fd.findings) assert.ok(html.includes(`id="${f.id}"`) || html.includes(f.id), `missing ${f.id}`);
  const escHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  for (const r of rows) assert.ok(html.includes(escHtml(r.path)), `missing ${r.path}`);
});
