import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { consolidate, undisposed, twoWayProblems, readRecords, DEFAULT_READING } from '../consolidate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const audit = path.resolve(here, '../..');
const repo = path.resolve(audit, '../..');
const json = (rel) => JSON.parse(fs.readFileSync(path.join(audit, rel), 'utf8'));
const arr = (x, key) => (Array.isArray(x) ? x : (x && x[key]) || []);

test('every scanner result and reading candidate ends in a finding id, a duplicate or a rejection with a reason', () => {
  const scanners = arr(json('data/scanner-results.json'), 'tools');
  const findings = json('data/findings.json');
  const { candidates } = json('data/candidates.json');
  const records = readRecords(path.join(repo, DEFAULT_READING));
  assert.equal(records.length, 38, 'all 38 reading records are read');
  assert.deepEqual(undisposed({ scanners, findings, candidates, records }), []);

  // The check itself catches an untriaged result, a reason-less rejection, a dangling finding id and a lost candidate.
  const planted = structuredClone(scanners);
  const results = planted.flatMap((t) => t.results);
  results[0].disposition = null;
  results[1].disposition = 'rejected'; results[1].reason = '';
  results[2].disposition = 'duplicate of F-999';
  const ledger = structuredClone(candidates);
  const lost = ledger.pop();
  const without = structuredClone(findings);
  for (const f of without.findings) f.sources = (f.sources || []).filter((s) => s !== lost.id);
  const problems = undisposed({ scanners: planted, findings: without, candidates: ledger, records });
  assert.equal(problems.length, 4, problems.join('\n'));
  assert.ok(problems.some((p) => p.includes(lost.id)));
});

test('file rows and finding locations name each other both ways', () => {
  const files = arr(json('data/files.json'), 'files');
  const { findings } = json('data/findings.json');
  assert.equal(files.length, 250);
  assert.deepEqual(twoWayProblems(files, findings), []);

  const rows = structuredClone(files);
  const withFinding = rows.find((r) => r.findings.length);
  const extra = rows.find((r) => !r.findings.length);
  const dropped = withFinding.findings.shift();
  extra.findings.push(dropped);
  const problems = twoWayProblems(rows, findings);
  assert.ok(problems.some((p) => p.includes(withFinding.path) && p.includes(dropped)), problems.join('\n'));
  assert.ok(problems.some((p) => p.includes(extra.path) && p.includes(dropped)), problems.join('\n'));
});

test('consolidate writes its own files and leaves its inputs as they are', () => {
  const root = path.join(repo, '.maister', 'scratch', 'consolidate-tests');
  fs.mkdirSync(root, { recursive: true });
  const copy = fs.mkdtempSync(path.join(root, 'audit-'));
  for (const d of ['data', 'raw']) fs.cpSync(path.join(audit, d), path.join(copy, d), { recursive: true });
  const read = (rel) => fs.readFileSync(path.join(copy, rel), 'utf8');
  const inputs = ['data/findings.json', 'data/report.json', 'raw/tools.json', 'raw/scanner-results.json', 'raw/skillspector-ai/record.json'];
  const outputs = ['data/files.json', 'data/scanner-results.json', 'data/candidates.json'];
  const before = new Map([...inputs, ...outputs].map((rel) => [rel, read(rel)]));
  for (const rel of outputs) fs.writeFileSync(path.join(copy, rel), '{}');
  const run = () => assert.deepEqual(consolidate({ audit: copy, repo, reading: path.join(repo, DEFAULT_READING) }).problems, []);
  run();
  run();
  for (const [rel, text] of before) assert.ok(read(rel) === text, `${rel} is the delivered file`);

  // A finding that lacks the location of a candidate it names is reported, and nothing is added to it.
  const fd = JSON.parse(read('data/findings.json'));
  const f = fd.findings.find((x) => (x.sources || []).some((s) => /^r\d\d-c\d+$/.test(s)));
  f.locations = [];
  fs.writeFileSync(path.join(copy, 'data/findings.json'), JSON.stringify(fd));
  const { problems } = consolidate({ audit: copy, repo, reading: path.join(repo, DEFAULT_READING) });
  assert.ok(problems.some((p) => p.startsWith(`${f.id} lacks the location of its candidate`)), problems.join('\n'));
  assert.equal(read('data/findings.json'), JSON.stringify(fd));
});
