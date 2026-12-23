import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const audit = path.resolve(here, '../..');
const repo = path.resolve(audit, '../..');
const json = (rel) => JSON.parse(fs.readFileSync(path.join(audit, rel), 'utf8'));
const CLASSES = ['contacted', 'documentation only', 'inert'];

test('every inventory URL is classified as contacted, documentation only or inert', () => {
  const { hits } = json('raw/own-checks/urls.json');
  const { urls } = json('data/findings.json');
  assert.ok(hits.length > 0);
  const key = (x, p) => `${x[p]}:${x.line}:${x.url}`;
  const classified = new Map(urls.map((u) => [key(u, 'file'), u]));
  const problems = [];
  for (const h of hits) {
    const u = classified.get(key(h, 'path'));
    if (!u) problems.push(`${h.path}:${h.line} ${h.url} is not classified`);
    else if (!CLASSES.includes(u.class)) problems.push(`${h.path}:${h.line} has class ${u.class}`);
    else if (!u.reason) problems.push(`${h.path}:${h.line} gives no reason`);
  }
  assert.equal(urls.length, hits.length, 'one classification per inventory hit');
  assert.deepEqual(problems, []);
});

test('every egress channel names trigger, data, destination, file and line, prompt, block and findings', () => {
  const fd = json('data/findings.json');
  const ids = new Set(fd.findings.map((f) => f.id));
  const plugin = path.join(repo, 'plugins/maister');
  const names = fd.egress.map((c) => `${c.name} ${c.id}`.toLowerCase()).join('\n');
  for (const need of ['model traffic', 'git push', 'git fetch', 'gh', 'issue tool', 'web search', 'web fetch', 'browser tool', 'package download',
    'environment or project', 'committed files', 'browser', 'hooks module', 'outward']) {
    assert.ok(names.includes(need), `no channel for ${need}`);
  }
  const problems = [];
  for (const c of fd.egress) {
    for (const k of ['id', 'name', 'trigger', 'leaves', 'to', 'file', 'block']) if (typeof c[k] !== 'string' || !c[k].trim()) problems.push(`${c.id} lacks ${k}`);
    if (typeof c.prompt_shows !== 'boolean') problems.push(`${c.id} lacks prompt_shows`);
    if (!Array.isArray(c.findings)) problems.push(`${c.id} lacks findings`);
    else for (const f of c.findings) if (!ids.has(f)) problems.push(`${c.id} names unknown ${f}`);
    let lines = 0;
    try { lines = fs.readFileSync(path.join(plugin, c.file), 'utf8').split('\n').length; } catch { problems.push(`${c.id} file ${c.file} is missing`); }
    if (!Number.isInteger(c.line) || c.line < 1 || c.line > lines) problems.push(`${c.id} line ${c.line} is outside ${c.file}`);
  }
  assert.deepEqual(problems, []);
});
