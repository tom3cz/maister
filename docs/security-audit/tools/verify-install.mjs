#!/usr/bin/env node
// Compares an installed plugin folder with the reviewed plugin folder, file by file (sha256), and names each file that differs.
// Usage: node verify-install.mjs <installed folder> <reviewed folder>   (exit 0 equal, 1 different, 2 usage)
// The host's own bookkeeping folder `.in_use` in the installed copy is not plugin content and is left out.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const SKIP = new Set(['.in_use']);

function walk(root, rel = '', out = new Map()) {
  for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    if (!rel && SKIP.has(e.name)) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) walk(root, r, out);
    else if (e.isFile()) out.set(r, crypto.createHash('sha256').update(fs.readFileSync(path.join(root, r))).digest('hex'));
    else out.set(r, `non-file:${e.isSymbolicLink() ? 'link' : 'other'}`);
  }
  return out;
}

export function compareFolders(installed, reviewed) {
  const a = walk(installed), b = walk(reviewed);
  const differing = [], onlyInInstalled = [], onlyInReviewed = [];
  for (const [f, h] of a) { if (!b.has(f)) onlyInInstalled.push(f); else if (b.get(f) !== h) differing.push(f); }
  for (const f of b.keys()) if (!a.has(f)) onlyInReviewed.push(f);
  for (const l of [differing, onlyInInstalled, onlyInReviewed]) l.sort();
  const compared = [...a.keys()].filter((f) => b.has(f)).length;
  return { equal: !differing.length && !onlyInInstalled.length && !onlyInReviewed.length, compared, differing, onlyInInstalled, onlyInReviewed };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [installed, reviewed] = process.argv.slice(2);
  if (!installed || !reviewed) { console.error('usage: node verify-install.mjs <installed folder> <reviewed folder>'); process.exit(2); }
  const r = compareFolders(installed, reviewed);
  console.log(`Files compared: ${r.compared}; equal: ${r.equal}`);
  for (const f of r.differing) console.log(`  differs: ${f}`);
  for (const f of r.onlyInInstalled) console.log(`  only in installed copy: ${f}`);
  for (const f of r.onlyInReviewed) console.log(`  only in reviewed copy: ${f}`);
  process.exit(r.equal ? 0 : 1);
}
