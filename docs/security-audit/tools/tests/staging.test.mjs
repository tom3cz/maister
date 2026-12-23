import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const mod = await import(join(here, '..', 'containers', 'stage-skills.mjs'));
const scratch = process.env.AUDIT_TEST_SCRATCH || join(here, '..', '..', '..', '..', '.maister', 'scratch');

function fixture() {
  mkdirSync(scratch, { recursive: true });
  const root = mkdtempSync(join(scratch, 'staging-test-'));
  const src = join(root, 'plugin');
  mkdirSync(join(src, 'skills', 'a'), { recursive: true });
  mkdirSync(join(src, 'hooks'), { recursive: true });
  writeFileSync(join(src, 'skills', 'a', 'SKILL.md'), '---\nname: a\n---\nbody\n');
  writeFileSync(join(src, 'hooks', 'guard.mjs'), 'line1\nline2\neval(x)\n');
  writeFileSync(join(src, 'README.md'), 'readme\n');
  return { root, src, dest: join(root, 'staged') };
}

test('a result in the staged copy maps back to the real file and line', () => {
  const { src, dest } = fixture();
  const map = mod.stage(src, dest);
  const entry = map.entries.find((e) => e.real === 'hooks/guard.mjs');
  assert.ok(entry, 'the file outside skill folders is staged');
  assert.equal(readFileSync(join(dest, entry.staged), 'utf8'), 'line1\nline2\neval(x)\n');
  const r = mod.mapResult(map, { file: entry.staged, line: 3 });
  assert.deepEqual([r.file, r.line, r.rejected, r.staged], ['hooks/guard.mjs', 3, false, true]);
  const own = mod.mapResult(map, { file: 'skills/a/SKILL.md', line: 2 });
  assert.deepEqual([own.file, own.rejected], ['skills/a/SKILL.md', false]);
});

test('a result caused by the generated wrapper is marked rejected', () => {
  const { src, dest } = fixture();
  const map = mod.stage(src, dest);
  const entry = map.entries.find((e) => e.real === 'README.md');
  const wrapper = entry.wrapper;
  assert.ok(existsSync(join(dest, wrapper)));
  const r = mod.mapResult(map, { file: wrapper, line: 1 });
  assert.equal(r.rejected, true);
  assert.match(r.reason, /generated wrapper/);
});
