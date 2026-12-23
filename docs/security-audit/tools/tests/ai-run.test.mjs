// Tests of the AI scan runner: the gate precondition and the "unchecked" mark on AI results.
// Run: node --test docs/security-audit/tools/tests/ai-run.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AiRunRefused, markUnchecked, requireGatePass, runAiScan } from '../containers/run-skillspector-ai.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');
const scratchRoot = path.join(repoRoot, '.maister', 'scratch');

function gateFile(gate) {
  fs.mkdirSync(scratchRoot, { recursive: true });
  const dir = fs.mkdtempSync(path.join(scratchRoot, 'ai-run-test-'));
  const file = path.join(dir, 'gate.json');
  fs.writeFileSync(file, JSON.stringify(gate));
  return file;
}
const six = (passed = true) => Array.from({ length: 6 }, (_, i) => ({ id: `c${i}`, passed }));

test('the run refuses to start unless the gate record shows a full pass', async () => {
  const bad = [
    { passed: false, checks: six() },
    { passed: true, checks: six().map((c, i) => (i === 3 ? { ...c, passed: false } : c)) },
    { passed: true, checks: six().slice(0, 5) },
    {},
  ];
  for (const g of bad) {
    assert.throws(() => requireGatePass(gateFile(g)), AiRunRefused);
    // runAiScan stops at the gate before it starts a bridge or a container
    await assert.rejects(runAiScan({ gate: gateFile(g), work: os.tmpdir(), name: 'x', plugin: '.', scanPath: '/plugin', model: 'm', maxCalls: 1 }), AiRunRefused);
  }
  assert.throws(() => requireGatePass(path.join(scratchRoot, 'no-such-gate.json')), AiRunRefused);
  assert.equal(requireGatePass(gateFile({ passed: true, checks: six() })).passed, true);
});

test('AI results are stored as unchecked until a reader verifies them against the file', () => {
  const out = markUnchecked([{ id: 'a', verification: 'verified' }, { id: 'b' }]);
  assert.deepEqual(out.map((r) => r.verification), ['unchecked', 'unchecked']);
  assert.ok(out.every((r) => r.analyzer === 'ai'));
});
