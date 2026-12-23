// Group 50: the fix patches under docs/security-audit/patches/.
//   1. each patch applies to the audited commit with `git apply --check` alone, and all apply in the
//      order report.json lists them (which is also their NN- file order);
//   2. no two patches change overlapping lines, and every patch touches only plugins/maister.
// Work happens in throwaway exports under the repository's git-ignored .maister/scratch/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const audit = path.resolve(here, '../..');
const repo = path.resolve(audit, '../..');
const COMMIT = '2e432e77bc85e6f4522e2b78f734e7ae1c4ff2e9';
const patchDir = path.join(audit, 'patches');
const scratchRoot = path.join(repo, '.maister', 'scratch', 'patches-test');

function listed() {
  const rep = JSON.parse(fs.readFileSync(path.join(audit, 'data/report.json'), 'utf8'));
  return [...(rep.patches || [])].sort((a, b) => a.order - b.order);
}
function patchFiles() {
  return fs.existsSync(patchDir) ? fs.readdirSync(patchDir).filter((f) => f.endsWith('.patch')).sort() : [];
}
function exportAt() {
  fs.mkdirSync(scratchRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratchRoot, 'export-'));
  const tar = execFileSync('git', ['archive', '--format=tar', COMMIT, 'plugins'], { cwd: repo, maxBuffer: 1 << 29 });
  execFileSync('tar', ['-x', '-C', dir], { input: tar });
  return dir;
}
function apply(cwd, file, check) {
  try {
    execFileSync('git', ['apply', ...(check ? ['--check'] : []), path.join(patchDir, file)], { cwd, stdio: 'pipe' });
    return null;
  } catch (e) { return String(e.stderr || e.message).trim(); }
}

// The old-side positions a patch changes, per file: a removed old line n is 2n, an insertion
// before old line n is 2n-1, so two patches that insert at the same place also collide.
export function changedPositions(text) {
  const out = new Map();
  let file = null; let old = 0; let inHunk = false;
  for (const line of text.split('\n')) {
    let m;
    if ((m = /^diff --git a\/(\S+) b\/(\S+)/.exec(line))) { file = m[1]; inHunk = false; if (!out.has(file)) out.set(file, new Set()); continue; }
    if ((m = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/.exec(line))) { old = Number(m[1]); if (m[2] === '0') old += 1; inHunk = true; continue; }
    if (!inHunk || file === null) continue;
    if (line.startsWith('-')) { out.get(file).add(2 * old); old += 1; }
    else if (line.startsWith('+')) out.get(file).add(2 * old - 1);
    else if (line.startsWith(' ')) old += 1;
    else if (line.startsWith('\\')) { /* no newline marker */ }
    else inHunk = false;
  }
  return out;
}

test('each patch applies to 2e432e7 alone and all apply in the listed order', () => {
  const files = patchFiles();
  const plan = listed();
  assert.ok(files.length > 0, 'no patch under docs/security-audit/patches/');
  assert.deepEqual(plan.map((p) => p.file), files, 'report.json lists every patch file once, in NN- order');
  plan.forEach((p, i) => assert.equal(p.order, i + 1, `${p.file} has order ${p.order}`));
  for (const p of plan) assert.match(p.file, new RegExp(`^${String(p.order).padStart(2, '0')}-[a-z0-9-]+\\.patch$`), `${p.file} is not named NN-short-name.patch`);
  const problems = [];
  for (const p of plan) { const err = apply(exportAt(), p.file, true); if (err) problems.push(`${p.file} alone: ${err}`); }
  const all = exportAt();
  for (const p of plan) { const err = apply(all, p.file, false); if (err) problems.push(`${p.file} in order: ${err}`); }
  assert.deepEqual(problems, []);
});

test('no two patches change overlapping lines, and each touches only plugins/maister', () => {
  const files = patchFiles();
  assert.ok(files.length > 0, 'no patch under docs/security-audit/patches/');
  const problems = [];
  const seen = new Map();
  for (const f of files) {
    const text = fs.readFileSync(path.join(patchDir, f), 'utf8');
    for (const m of text.matchAll(/^(?:diff --git a\/(\S+) b\/(\S+)|--- (?:a\/)?(\S+)|\+\+\+ (?:b\/)?(\S+)|rename (?:from|to) (\S+)|copy (?:from|to) (\S+))$/gm)) {
      for (const p of m.slice(1).filter(Boolean)) if (p !== '/dev/null' && !p.startsWith('plugins/maister/')) problems.push(`${f} touches ${p}, outside plugins/maister`);
    }
    if (/^(?:GIT binary patch|Binary files )/m.test(text)) problems.push(`${f} holds a binary change`);
    for (const [file, pos] of changedPositions(text)) {
      if (pos.size === 0) problems.push(`${f} changes no line of ${file}`);
      for (const [other, otherPos] of seen.get(file) || []) {
        const both = [...pos].filter((x) => otherPos.has(x));
        if (both.length) problems.push(`${f} and ${other} both change ${file} near old line ${Math.ceil(both[0] / 2)}`);
      }
      if (!seen.has(file)) seen.set(file, []);
      seen.get(file).push([f, pos]);
    }
  }
  assert.deepEqual(problems, []);
});
