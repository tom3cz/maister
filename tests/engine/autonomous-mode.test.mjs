import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ENGINE, ENGINE_DIR, FIXTURES, freeze, freezePatch, readState, run, scratch, sharedPlugin, variantRoot, walkTo } from '../helpers.mjs';
import { PRINT_MAX } from '../../plugins/maister/skills/workflow-engine/scripts/lib/reference.mjs';

// The rules reference an autonomous run prints. The engine's lines and the
// skills point at its headings, so each heading must resolve, on both builds.

const AT = 'references/autonomous-mode.md';
const SECTIONS = ['The flag', 'Checkpoints', 'In-step questions', 'Verification', 'Hard stops', 'The close', 'What it is not'];

const reference = (at, engine = ENGINE) => run(engine, ['reference', `--at=${at}`]);

test('the rules reference prints on the source engine and on the variant engine', () => {
  const variant = path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
  for (const engine of [ENGINE, variant]) {
    const result = reference(AT, engine);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, '');
  }
});

test('the whole reference prints under its 12,000-character cap', () => {
  const result = reference(AT);
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.length <= 12_000, `${result.stdout.length} characters`);
  assert.ok(result.stdout.length < PRINT_MAX);
});

test('every section the engine and the skills point at resolves', () => {
  for (const section of SECTIONS) {
    const result = reference(`${AT} § ${section}`);
    assert.equal(result.code, 0, `${section}: ${result.stderr}`);
    assert.ok(result.stdout.length > 100, section);
  }
});

// The engine's share of an autonomous run (`orchestrator.options.autonomous:
// true`, Claude Code, a terminal driver): node-brief records an eligible
// recommended continue `by: run`, asks every other gate with the reason first,
// prints the mode line, and names the autonomous asks line. With the key off,
// a driven run or the Copilot build, every brief reads as it did.

const DEFINITION = path.join(FIXTURES, 'definitions', 'config-workflow.yml');
const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const variantEngine = () => path.join(variantRoot(), 'skills/workflow-engine/scripts/workflow.mjs');
const QUESTION = 'question: printed last, below — ask it with the question tool exactly as printed, never rebuilt';
const LINE = 'Implementation plan approved autonomously';

/** A config-workflow run frozen with `options` beside its inputs, the project's `config` written first. */
function frozen(t, { options = {}, inputs = { publish: false }, orchestrator = {}, config = null, engine = ENGINE } = {}) {
  const at = scratch(t, { type: 'config-workflow', name: '2026-01-05-autonomous' });
  if (config !== null) {
    const file = path.join(at.root, '.maister', 'config.yml');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, config);
  }
  const { patch } = freezePatch({ definition: DEFINITION, orchestrator: { ...orchestrator, options: { inputs, html_output: false, ...options } } });
  const result = run(engine, ['write-state', `--state=${at.state}`], patch, { CLAUDE_PROJECT_DIR: at.root });
  assert.equal(result.code, 0, result.stderr);
  return at;
}

function send(at, patch, engine = ENGINE, args = []) {
  const result = run(engine, ['write-state', `--state=${at.state}`, ...args], patch);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** Spec and plan completed, the plan's summary carrying `summary`. */
function planned(at, summary = {}, engine = ENGINE) {
  walkTo(at, ['plan']);
  send(at, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { summary: 'Planned.', ...summary } } }, engine);
}

function brief(at, node, engine = ENGINE) {
  const result = run(engine, ['node-brief', `--state=${at.state}`, `--node=${node}`]);
  assert.equal(result.code, 0, result.stderr);
  return result.stdout;
}

const bytes = at => fs.readFileSync(at.state, 'utf8');

test('the freeze keeps the autonomous key, and a later false merges beside the other options', t => {
  const at = frozen(t, { options: { autonomous: true } });
  assert.equal(readState(at).orchestrator.options.autonomous, true);
  send(at, { orchestrator: { options: { autonomous: false } } });
  const options = readState(at).orchestrator.options;
  assert.equal(options.autonomous, false);
  assert.deepEqual(options.inputs, { publish: false });
  assert.equal(options.html_output, false);
});

test('a due plain gate is recorded by: run as recommended and autonomous, and its brief asks nothing', t => {
  const at = frozen(t, { options: { autonomous: true } });
  planned(at);
  const out = brief(at, 'plan-approval');
  assert.match(out, /^mode: autonomous — .*reference --at="references\/autonomous-mode\.md"/m, out);
  assert.match(out, /^decided: plan-approval — continue-to-build, recommended/m, out);
  assert.ok(out.includes(`\nsay: ${LINE}\n`), out);
  assert.match(out, /^next: plan-approval-publish \(Approve implementation plan and publish\) — run node-brief for it$/m);
  assert.doesNotMatch(out, /^question:/m);
  assert.doesNotMatch(out, /^ask it:/m);
  const state = readState(at);
  assert.equal(state.workflow.nodes['plan-approval'].status, 'completed');
  const summary = state.node_summaries['plan-approval'];
  assert.equal(summary.headline, LINE);
  assert.equal(summary.decisions.length, 1);
  const [decision] = summary.decisions;
  assert.deepEqual([decision.option, decision.by, decision.as_recommended, decision.autonomous], ['continue-to-build', 'run', true, true]);
  assert.equal(Object.hasOwn(decision, 'answered_by'), false);
});

test('a granting continue, a stop risk, a recommended revise and a withheld recommendation are each asked with the reason, nothing written', t => {
  const publish = frozen(t, { options: { autonomous: true }, inputs: { publish: true } });
  planned(publish);
  send(publish, { nodes: { 'plan-approval': { status: 'skipped' } } });
  const cases = [
    [publish, 'plan-approval-publish', /^say: This run is autonomous, but continue-to-build grants push, pr-create; the gate is asked as usual\.$/m],
  ];
  for (const [summary, reason] of [
    [{ risks: [{ risk: 'The plan deletes production data.', tag: 'stop' }] }, /^say: This run is autonomous, but plan recorded a risk that recommends stopping; the gate is asked as usual\.$/m],
    [{ recommends: { option: 'revise-plan', reason: 'The plan misses the migration.' } }, /^say: This run is autonomous, but plan recommends revising; the gate is asked as usual\.$/m],
    [{ recommends: { option: null, reason: 'A done-when line could not be checked.' } }, /^say: This run is autonomous, but no option is recommended; the gate is asked as usual\.$/m],
  ]) {
    const at = frozen(t, { options: { autonomous: true } });
    planned(at, summary);
    cases.push([at, 'plan-approval', reason]);
  }
  for (const [at, node, reason] of cases) {
    const before = bytes(at);
    const out = brief(at, node);
    assert.match(out, reason, out);
    assert.ok(out.includes(`\n${QUESTION}\nask again: gate-brief `), out);
    assert.doesNotMatch(out, /^decided:/m);
    assert.equal(bytes(at), before, `${node}: nothing is written`);
  }
});

// A held choice needs a policy that holds one: the in-node classing fixture's,
// whose `signed-choice` row is approve-class, on a plugin copy that ships it.
const QUESTIONS = sharedPlugin({ policy: JSON.parse(fs.readFileSync(path.join(FIXTURES, 'policy', 'questions.json'), 'utf8')) });
const IN_NODE = path.join(FIXTURES, 'definitions', 'in-node-questions.yml');

/** The asked-gate assertions: the reason, then the question; no decision, no write. */
function askedWithReason(at, node, reason, engine = ENGINE) {
  const before = bytes(at);
  const out = brief(at, node, engine);
  assert.match(out, reason, out);
  assert.ok(out.indexOf('\nsay: ') < out.indexOf(`\n${QUESTION}\n`), `${node}: the reason comes before the question`);
  assert.ok(out.includes(`\n${QUESTION}\nask again: gate-brief `), out);
  assert.doesNotMatch(out, /^decided:/m);
  assert.equal(bytes(at), before, `${node}: nothing is written`);
  return out;
}

test('a choice held for a person\'s approval is asked with the reason, its continue never taken by the run', t => {
  // The writer holds an approve-class question only where no person can be
  // asked, so the choice is held under a dispatch driver and the run is then
  // taken back to its terminal, where the autonomous key applies.
  const engine = QUESTIONS.engine;
  const at = scratch(t, { type: 'in-node-questions', name: '2026-01-05-held' });
  const { patch } = freezePatch({ definition: IN_NODE, orchestrator: { driver: { kind: 'dispatch', cwd: '/work' }, options: { ceiling: 'advice', autonomous: true } } });
  send(at, patch, engine);
  send(at, { nodes: { scoping: { status: 'running' } } }, engine);
  const question = {
    id: 'signed-choice',
    question: 'Which signed-choice?',
    options: [{ id: 'a', label: 'signed-choice A', description: 'A is the safe pick.', recommended: true }, { id: 'b', label: 'signed-choice B' }],
  };
  send(at, { node_summaries: { scoping: { question_set: { questions: [question] }, reasons: { 'signed-choice': { rationale: 'The release notes want A.' } } } } }, engine);
  send(at, { nodes: { scoping: { status: 'completed', values: { wants_review: true, wants_notes: false } } }, node_summaries: { scoping: { summary: 'Scoped the work.' } } }, engine);
  const held = readState(at).node_summaries.scoping.decisions.filter(item => item.triage?.held === true);
  assert.equal(held.length, 1, 'the writer held signed-choice');
  send(at, { orchestrator: { driver: { kind: 'terminal' } } }, engine);

  askedWithReason(at, 'review-approval', /^say: This run is autonomous, but a choice is held for your approval; the gate is asked as usual\.$/m, engine);
  assert.equal(readState(at).workflow.nodes['review-approval'].status, 'pending');
});

test('a stop risk is the recommended stop, and a drifted definition is asked; neither writes', t => {
  // The stop is the gate's recommended answer only through a closing node's
  // stop risk, so its reason names the risk and the question marks the stop.
  const stopping = frozen(t, { options: { autonomous: true } });
  planned(stopping, { risks: [{ risk: 'The plan deletes production data.', tag: 'stop' }] });
  const out = askedWithReason(stopping, 'plan-approval', /^say: This run is autonomous, but plan recorded a risk that recommends stopping; the gate is asked as usual\.$/m);
  const asked = JSON.parse(out.slice(out.indexOf(`\n${QUESTION}\n`)).split('\n\n').slice(1).join('\n\n'));
  assert.deepEqual(asked.options.filter(option => option.recommended === true).map(option => option.id), ['stop-here'], 'the stop is the option recommended');

  // The definition changed since the freeze: the recorded graph hash no longer
  // proves. The drifted brief folds no question, so the gate is asked from its
  // ask it: line, which follows the reason.
  const drifted = frozen(t, { options: { autonomous: true } });
  planned(drifted);
  fs.writeFileSync(drifted.state, bytes(drifted).replace(/graph_hash: "?sha256:[0-9a-f]+"?/, `graph_hash: "sha256:${'0'.repeat(64)}"`));
  const before = bytes(drifted);
  const result = run(ENGINE, ['node-brief', `--state=${drifted.state}`, '--node=plan-approval']);
  assert.equal(result.code, 0, result.stderr);
  assert.match(result.stderr, /^warning: node-brief-graph-drift: /m);
  assert.match(result.stdout, /^say: This run is autonomous, but the definition no longer reads as this run froze it; the gate is asked as usual\.\nask it: gate-brief .* --node=plan-approval --json --picker=rich$/m, result.stdout);
  assert.doesNotMatch(result.stdout, /^decided:/m);
  assert.equal(bytes(drifted), before, 'drift: nothing is written');
  assert.equal(readState(drifted).workflow.nodes['plan-approval'].status, 'pending');
});

test('a gate of two continues that set values takes the recommended one, and its value is stamped', t => {
  const at = frozen(t, { options: { autonomous: true } });
  walkTo(at, ['build']);
  send(at, { nodes: { build: { status: 'completed' } }, node_summaries: { build: { summary: 'Built.' } } });
  const out = brief(at, 'route');
  assert.match(out, /^decided: route — go-fast, recommended/m, out);
  assert.ok(out.includes('\nsay: "Choose the route" continued autonomously\n'), out);
  const state = readState(at);
  assert.equal(state.workflow.nodes.route.status, 'completed');
  assert.equal(state.workflow.nodes.route.values.fast, true);
  assert.deepEqual([state.node_summaries.route.decisions[0].option, state.node_summaries.route.decisions[0].by], ['go-fast', 'run']);
});

test('a gate the config continues stays by: config, and the closing walk chains the autonomous continue', t => {
  const config = frozen(t, { options: { autonomous: true }, config: 'workflows:\n  config-workflow:\n    auto_continue: [plan-approval]\n' });
  planned(config);
  assert.match(brief(config, 'plan-approval'), /^decided: plan-approval — continue-to-build, by the project's config/m);
  const [kept] = readState(config).node_summaries['plan-approval'].decisions;
  assert.equal(kept.by, 'config');
  assert.equal(Object.hasOwn(kept, 'autonomous'), false);

  const at = frozen(t, { options: { autonomous: true } });
  walkTo(at, ['plan']);
  const walked = send(at, { nodes: { plan: { status: 'completed' } }, node_summaries: { plan: { summary: 'Planned.' } } }, ENGINE, ['--next']);
  assert.match(walked.stdout, /^decided: plan-approval — continue-to-build, recommended/m, walked.stdout);
  assert.match(walked.stdout, /^skipped: plan-approval-publish /m, walked.stdout);
  assert.match(walked.stdout, /^## Node: build — /m, walked.stdout);
  assert.doesNotMatch(walked.stdout, /^next: plan-approval-publish \(/m, 'the continue\'s inner next: line is not printed');
  const state = readState(at);
  assert.equal(state.node_summaries['plan-approval'].decisions[0].autonomous, true);
  assert.equal(state.workflow.nodes.build.status, 'running');
});

test('with the key false or absent, or under a cockpit driver, the brief is the one without the key', t => {
  for (const [orchestrator, later] of [[{}, false], [{ driver: { kind: 'cockpit', cwd: '/work' } }, true]]) {
    const at = frozen(t, { orchestrator });
    planned(at);
    const without = brief(at, 'plan-approval');
    send(at, { orchestrator: { options: { autonomous: later } } });
    const before = bytes(at);
    const out = brief(at, 'plan-approval');
    assert.equal(out, without);
    assert.doesNotMatch(out, /^mode:/m);
    assert.doesNotMatch(out, /^decided:/m);
    assert.equal(bytes(at), before, 'nothing is written');
  }
});

test('on the Copilot build, the key changes neither the brief nor the state', t => {
  const engine = variantEngine();
  const at = frozen(t, { engine });
  planned(at, {}, engine);
  const without = brief(at, 'plan-approval', engine);
  send(at, { orchestrator: { options: { autonomous: true } } }, engine);
  const before = readState(at);
  const out = brief(at, 'plan-approval', engine);
  assert.equal(out, without);
  assert.doesNotMatch(out, /^mode:|^decided:/m);
  assert.deepEqual(readState(at), before);
  assert.equal(before.workflow.nodes['plan-approval'].status, 'pending');
});

test('an autonomous development run names its in-step asks as autonomous, with the rules section', t => {
  const at = scratch(t);
  freeze(at, { definition: DEVELOPMENT, inputs: { task_description: 'Add a page' }, orchestrator: { options: { autonomous: true } } });
  walkTo(at, ['gap-analysis']);
  const out = brief(at, 'gap-analysis');
  const line = out.split('\n').find(each => each.startsWith('asks ('));
  assert.ok(line, out);
  assert.match(line, /^asks \(autonomous\): scope-decisions — /);
  assert.ok(line.includes('reference --at="references/autonomous-mode.md § In-step questions"'), line);
  assert.doesNotMatch(out, /^asks \(in session\)/m);
  assert.match(out, /^mode: autonomous — /m);
});

const dashboardOf = at => fs.readFileSync(path.join(at.dir, 'dashboard-data.js'), 'utf8');

test('on the source engine the dashboard projects task.autonomous, the decision carries the marker, and prior-context says autonomous', t => {
  const at = frozen(t, { options: { autonomous: true, html_output: true } });
  planned(at);
  brief(at, 'plan-approval');
  const data = dashboardOf(at);
  assert.match(data, /"autonomous": true/);
  const [decision] = readState(at).node_summaries['plan-approval'].decisions;
  assert.equal(decision.autonomous, true);
  assert.match(data, /"decisions": \[[^\]]*"autonomous": true/);
  const out = run(ENGINE, ['prior-context', `--state=${at.state}`]).stdout;
  assert.match(out, /^- \[0\] .* — by: run — autonomous$/m, out);
});

test('without the key, or on the Copilot build with it, the dashboard projects no task.autonomous', t => {
  const plain = frozen(t, { options: { html_output: true } });
  planned(plain);
  assert.doesNotMatch(dashboardOf(plain), /"autonomous"/);
  const engine = variantEngine();
  const at = frozen(t, { options: { autonomous: true, html_output: true }, engine });
  planned(at, {}, engine);
  send(at, { task: { title: 'again' } }, engine);
  assert.doesNotMatch(dashboardOf(at), /"autonomous"/);
});

test('a resume write of --interactive makes the next due gate asked, prints no mode line and drops the badge', t => {
  const at = frozen(t, { options: { autonomous: true, html_output: true } });
  planned(at);
  send(at, { orchestrator: { options: { autonomous: false } } });
  const before = bytes(at);
  const out = brief(at, 'plan-approval');
  assert.doesNotMatch(out, /^mode:/m, out);
  assert.doesNotMatch(out, /^decided:/m, out);
  assert.ok(out.includes(`\n${QUESTION}\nask again: gate-brief `), out);
  assert.equal(bytes(at), before, 'nothing is written');
  assert.equal(readState(at).workflow.nodes['plan-approval'].status, 'pending');
  send(at, { task: { title: 'after the switch' } });
  assert.doesNotMatch(dashboardOf(at), /"autonomous"/);
});
