import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findHidden } from '../own-checks/unicode.mjs';
import { findUrls } from '../own-checks/urls.mjs';
import { pointsFor } from '../own-checks/points.mjs';
import { checkGroups } from '../own-checks/prepare.mjs';

// Planted samples are built from escapes so that this file holds no hidden character itself.
test('bidirectional and invisible Unicode is reported with its line', () => {
  const hits = findHidden('plain\nabc \u202E def\nx\u200By\n');
  assert.deepEqual(hits.map((h) => [h.line, h.codepoint]), [[2, 'U+202E'], [3, 'U+200B']]);
});

test('every URL is listed with its line', () => {
  const hits = findUrls('see https://example.com/a.\nand git@example.org:o/r.git or http://127.0.0.1:80\n[x](https://b.example.net/p)');
  assert.deepEqual(hits.map((h) => [h.line, h.url]), [
    [1, 'https://example.com/a'],
    [2, 'git@example.org:o/r.git'],
    [2, 'http://127.0.0.1:80'],
    [3, 'https://b.example.net/p'],
  ]);
});

test('process start, write and network call are points of interest', () => {
  const code = "const a = spawnSync('git');\nfs.writeFileSync(p, x);\nawait fetch(url);\nconst m = re.exec(s);\n";
  const cats = pointsFor('lib/x.mjs', code).map((p) => `${p.line}:${p.cat}`);
  assert.deepEqual(cats, ['1:process', '2:write', '3:network']);
});

test('groups keep the byte and line limits and place each file once', () => {
  const files = { a: { bytes: 100_001, lines: 10 }, b: { bytes: 10, lines: 2000 }, c: { bytes: 10, lines: 1001 } };
  assert.deepEqual(checkGroups([{ id: 'r01', files: ['a'] }, { id: 'r02', files: ['b'] }, { id: 'r03', files: ['c'] }], files), []);
  const bad = checkGroups([{ id: 'r01', files: ['a', 'b'] }, { id: 'r02', files: ['b', 'c'] }], files);
  for (const word of ['large file', 'more than once', 'lines']) {
    assert.ok(bad.some((p) => p.includes(word)), word);
  }
  assert.ok(checkGroups([{ id: 'r01', files: ['a'] }], files).some((p) => p.includes('no group')));
});
