// Group 52: the install check compares an installed plugin folder with the reviewed folder file by file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareFolders } from '../verify-install.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const scratch = path.resolve(here, '../../../../.maister/tasks/development/2026-12-16-maister-3-security-audit/scratch/group-52/tests');

function make(name, files) {
  const dir = path.join(scratch, `${name}-${process.pid}-${Date.now()}`);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

test('an identical folder is reported equal', () => {
  const files = { 'a.md': 'one\n', 'skills/x/SKILL.md': 'two\n' };
  const r = compareFolders(make('inst', files), make('rev', files));
  assert.equal(r.equal, true);
  assert.deepEqual(r.differing, []);
  assert.equal(r.compared, 2);
});

test('a differing, a missing and an extra file are each named', () => {
  const inst = make('inst', { 'a.md': 'one\n', 'b.md': 'x\n', 'extra.md': 'e\n' });
  const rev = make('rev', { 'a.md': 'ONE\n', 'b.md': 'x\n', 'gone.md': 'g\n' });
  const r = compareFolders(inst, rev);
  assert.equal(r.equal, false);
  assert.deepEqual(r.differing, ['a.md']);
  assert.deepEqual(r.onlyInInstalled, ['extra.md']);
  assert.deepEqual(r.onlyInReviewed, ['gone.md']);
});
