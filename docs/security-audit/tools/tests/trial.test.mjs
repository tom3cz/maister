// Group 51: the patch trial's verdict (tools/containers/trial.mjs).
//   1. a patch is "tested" only when nothing that passed at baseline fails and its finding check,
//      rerun on the patched copy, shows the finding closed;
//   2. a patch that fails is not marked tested, and its record closes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withTrial } from '../build-report.mjs';
import { judge, trialResult } from '../containers/trial.mjs';

const baseline = {
  'make test::engine › freezes a run': 'pass',
  'make test::import › a directory link inside the project is walked and copied': 'fail',
  'make smoke': 'pass',
  'make validate': 'pass',
  'make test-mod': 'pass',
  'claude plugin validate': 'pass',
  'load check': 'pass',
};
const same = { ...baseline };

test('a patch is tested only when nothing that passed at baseline fails and its finding check shows it closed', () => {
  const ok = judge({ baseline, run: same, check: { closed: true } });
  assert.equal(ok.tested, true);
  assert.deepEqual(ok.regressions, []);

  // A case that already failed at baseline and still fails is not blamed on the patch.
  assert.equal(judge({ baseline, run: { ...same }, check: { closed: true } }).tested, true);

  // Everything still passes, but the finding check does not show the finding closed.
  const open = judge({ baseline, run: same, check: { closed: false } });
  assert.equal(open.tested, false);
  assert.match(open.reason, /finding check/);

  // No finding check result at all is not "closed".
  assert.equal(judge({ baseline, run: same, check: null }).tested, false);

  // The finding closes, but something that passed at baseline now fails.
  const broke = judge({ baseline, run: { ...same, 'make smoke': 'fail' }, check: { closed: true } });
  assert.equal(broke.tested, false);
  assert.deepEqual(broke.regressions, ['make smoke']);

  // A check that passed at baseline and is missing from the patched run counts as failed.
  const { 'load check': _gone, ...missing } = same;
  assert.deepEqual(judge({ baseline, run: missing, check: { closed: true } }).regressions, ['load check']);

  // A partial mitigation is judged on its mitigation check and never closes its finding.
  const partial = judge({ baseline, run: same, check: { mitigated: true }, partial: true });
  assert.equal(partial.tested, true);
  assert.equal(partial.outcome, 'partial');
  assert.equal(judge({ baseline, run: same, check: { mitigated: false }, partial: true }).tested, false);
});

test('a failed patch is not marked tested, and its record closes nothing', () => {
  const passed = judge({ baseline, run: same, check: { closed: true } });
  const failed = judge({ baseline, run: { ...same, 'make validate': 'fail' }, check: { closed: true } });
  const rec = trialResult(failed, { alone: 'make validate failed', in_order: 'passed' });
  assert.equal(rec.tested, false);
  assert.match(rec.trial, /Not tested: .*make validate/);

  // A patch that passes alone but breaks something in the listed order is not tested either.
  assert.equal(trialResult(passed, { alone: 'passed', in_order: 'make smoke failed' }, { inOrderRegressions: ['make smoke'] }).tested, false);
  const good = trialResult(passed, { alone: 'passed', in_order: 'passed' });
  assert.equal(good.tested, true);

  // The report joins the results to the hand-written patches and findings, and changes neither.
  const patches = [{ file: '09-example.patch', closes: ['F-001'], partial: false }];
  const findings = [{ id: 'F-001', verify: 'Read it.' }, { id: 'F-002', verify: 'Run it.' }];
  const joined = (r) => withTrial(patches, findings, r && { patches: [{ id: '09', file: '09-example.patch', finding: 'F-001', partial: false, ...r }] });
  assert.deepEqual(joined(rec).patches[0].closes, []);
  assert.match(joined(rec).findings[0].verify, /^Read it\. On a patched copy: .*the patch failed/);
  assert.deepEqual(joined(good).patches[0].closes, ['F-001']);
  assert.match(joined(good).findings[0].verify, /showed the finding closed/);
  assert.equal(joined(good).findings[1].verify, 'Run it.');
  assert.deepEqual(joined(null).patches[0], { ...patches[0], tested: false, closes: [], trial: null }, 'a patch with no trial closes nothing');
  assert.deepEqual([patches[0].closes, findings[0].verify], [['F-001'], 'Read it.']);
});
