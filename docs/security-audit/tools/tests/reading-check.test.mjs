import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRecord, checkSentences } from '../own-checks/reading-check.mjs';

const manifest = {
  group: 'r99',
  files: [{ path: 'a.mjs', sha256: 'x', lines_total: 100, points: [{ id: 'p1', line: 5 }, { id: 'p2', line: 50 }] }],
};
const good = () => ({
  group: 'r99',
  files: [{ path: 'a.mjs', ranges_read: [[1, 60], [61, 100]], sentence: 'Reads one file.', points: [
    { id: 'p1', line: 5, cat: 'parse', disposition: 'clean', reason: 'fixed path' },
    { id: 'p2', line: 50, cat: 'write', disposition: 'clean', reason: 'own folder' }] }],
  candidates: [],
});

test('an uncovered line range fails the record', () => {
  assert.deepEqual(checkRecord(good(), manifest), []);
  const r = good();
  r.files[0].ranges_read = [[1, 40], [61, 100]];
  assert.deepEqual(checkRecord(r, manifest), ['a.mjs: lines 41-60 not read']);
});

test('a point without a disposition fails the record', () => {
  const r = good();
  r.files[0].points.pop();
  assert.deepEqual(checkRecord(r, manifest), ['a.mjs: point p2 (line 50) has no disposition']);
  const s = good();
  s.files[0].points[0].disposition = 'F-candidate r99-c1';
  assert.match(checkRecord(s, manifest)[0], /unknown candidate r99-c1/);
});

test('two identical file sentences fail', () => {
  const a = good();
  const b = { files: [{ path: 'b.mjs', sentence: ' reads  one FILE. ' }] };
  assert.deepEqual(checkSentences([a, b]), ['b.mjs: same sentence as a.mjs']);
  assert.deepEqual(checkSentences([a, { files: [{ path: 'b.mjs', sentence: 'Other.' }] }]), []);
});
