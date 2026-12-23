// Group 51: the patch trial's verdict (tools/containers/trial.mjs).
//   1. a patch is "tested" only when nothing that passed at baseline fails and its finding check,
//      rerun on the patched copy, shows the finding closed;
//   2. a patch that fails is not marked tested, and its record closes nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judge, recordTrial } from '../containers/trial.mjs';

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
  const patch = { file: '09-example.patch', closes: ['F-001'], partial: false, trial: null, tested: null };
  const failed = judge({ baseline, run: { ...same, 'make validate': 'fail' }, check: { closed: true } });
  const rec = recordTrial(patch, failed, { alone: 'make validate failed', in_order: 'passed' });
  assert.equal(rec.tested, false);
  assert.deepEqual(rec.closes, []);
  assert.deepEqual(rec.closes_if_fixed, ['F-001']);
  assert.ok(typeof rec.trial === 'string' && rec.trial.length > 0, 'the failure is recorded as the trial result');
  assert.match(rec.trial, /make validate/);
  assert.equal(patch.tested, null, 'the input record is not changed in place');

  // A patch that passes alone but breaks something in the listed order is not tested either.
  const inOrder = recordTrial(patch, judge({ baseline, run: same, check: { closed: true } }), { alone: 'passed', in_order: 'make smoke failed' }, { inOrderRegressions: ['make smoke'] });
  assert.equal(inOrder.tested, false);
  assert.deepEqual(inOrder.closes, []);

  // A tested patch keeps what it closes.
  const good = recordTrial(patch, judge({ baseline, run: same, check: { closed: true } }), { alone: 'passed', in_order: 'passed' });
  assert.equal(good.tested, true);
  assert.deepEqual(good.closes, ['F-001']);
  assert.equal(good.closes_if_fixed, undefined);
});
