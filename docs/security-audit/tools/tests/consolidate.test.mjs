import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { undisposed, twoWayProblems, readRecords, DEFAULT_READING } from '../consolidate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const audit = path.resolve(here, '../..');
const repo = path.resolve(audit, '../..');
const json = (rel) => JSON.parse(fs.readFileSync(path.join(audit, rel), 'utf8'));
const arr = (x, key) => (Array.isArray(x) ? x : (x && x[key]) || []);

test('every scanner result and reading candidate ends in a finding id, a duplicate or a rejection with a reason', () => {
  const scanners = arr(json('data/scanner-results.json'), 'tools');
  const findings = json('data/findings.json');
  const records = readRecords(path.join(repo, DEFAULT_READING));
  assert.equal(records.length, 38, 'all 38 reading records are read');
  assert.deepEqual(undisposed({ scanners, findings, records }), []);

  // The check itself catches an untriaged result, a reason-less rejection, a dangling finding id and a lost candidate.
  const planted = structuredClone(scanners);
  const results = planted.flatMap((t) => t.results);
  results[0].disposition = null;
  results[1].disposition = 'rejected'; results[1].reason = '';
  results[2].disposition = 'duplicate of F-999';
  const ledger = structuredClone(findings);
  const lost = ledger.candidates.pop();
  for (const f of ledger.findings) f.sources = (f.sources || []).filter((s) => s !== lost.id);
  const problems = undisposed({ scanners: planted, findings: ledger, records });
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
