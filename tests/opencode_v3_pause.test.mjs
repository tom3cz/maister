/**
 * "Pause here" in the Maister 3.x bundle: an option of every checkpoint's question that records
 * nothing and leaves the run open. Run through tests/test_opencode_v3_pause.py, which names the
 * bundle in MAISTER3_BUNDLE.
 *
 * A person's choice is made here as the plugin makes it: the question is the one the engine
 * printed, and the answer goes through the hook that notes who answered.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import {
  ENGINE, FIXTURES, PLUGIN, PROJECT_DIR, engineOf, freeze, freezePatch, plugin, pluginCopy, readState,
  run as runScript, scratch, verb, write,
} from './opencode_v3_engine.mjs';

const { recordOpencodeAnswer } = await plugin('hooks/record-question-outcome.mjs');
const { OPENCODE_RULES } = await plugin('jobs.mjs');

const PAUSE = path.join(FIXTURES, 'pause');
const CHECKPOINTS = path.join(PAUSE, 'checkpoints.yml');
const FINAL = 'This is final: a stopped run cannot be resumed.';
const NEEDS_PERSON = 'state-answer-needs-person';

const stateText = run => fs.readFileSync(run.state, 'utf8');
/** The run's folder as a person types it: from the project's folder on. */
const folderOf = run => path.relative(run.root, run.dir).split(path.sep).join('/');
const resumeCommand = run => `/maister3-run ${folderOf(run)}`;

/** One verb of `engine` on `run`, or on another node or patch of it. */
const on = (engine, run, name, args = [], stdin = undefined) => runScript(engine, [name, `--state=${run.state}`, ...args], stdin);
const picker = (run, node, profile = null, engine = ENGINE) => {
  const result = on(engine, run, 'gate-brief', [`--node=${node}`, '--json', ...(profile ? [`--picker=${profile}`] : [])]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return JSON.parse(result.stdout);
};
const ids = shown => shown.options.map(option => option.id);
const optionOf = (shown, id) => shown.options.find(option => option.id === id);

/** What `gate-brief --ask` or a brief printed: its lines, and the question tool's call at the end. */
function asked(stdout) {
  const at = stdout.lastIndexOf('\n{\n');
  assert.ok(at > 0, `a printed call in:\n${stdout}`);
  return { lines: stdout.slice(0, at).split('\n'), call: JSON.parse(stdout.slice(at + 1)) };
}

/** The person answers the call a run printed, in the question tool: `label` is an option's or their own words. */
function answer(run, call, label) {
  const result = { status: 'completed', result: { output: { answers: [[label]] } } };
  assert.deepEqual(recordOpencodeAnswer({ root: run.root, call, result }), [run.dir]);
}

/** A run of checkpoints.yml, frozen and walked to `gate`, everything before it done. */
function atGate(t, gate) {
  const run = scratch(t);
  const graph = freeze(run, { definition: CHECKPOINTS });
  for (const node of graph.nodes) {
    if (node.id === gate) return run;
    write(run, node.type === 'gate'
      ? { nodes: { [node.id]: { status: 'completed' } }, node_summaries: { [node.id]: { decisions: [{ option: Object.keys(node.options)[0] }] } } }
      : { nodes: { [node.id]: { status: 'completed' } }, node_summaries: { [node.id]: { summary: `Finished ${node.id}.` } } });
  }
  throw new Error(`checkpoints.yml has no gate ${gate}`);
}

/** The write that records `option` at `gate`. */
const answering = (gate, option) => ({ nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { decisions: [{ option }] } } });

/** `patch` is refused with `code` and leaves the state as it was. Returns what the writer said. */
function refused(run, patch, code, label, engine = ENGINE) {
  const before = stateText(run);
  const result = on(engine, run, 'write-state', [], patch);
  assert.equal(result.code, 1, `${label}: ${result.stdout}${result.stderr}`);
  assert.match(result.stderr, new RegExp(`^${code}: `, 'm'), label);
  assert.equal(stateText(run), before, `${label}: nothing is written`);
  return result.stderr;
}

test('a checkpoint offers Pause here directly before "Stop here", a full one too; without a listed stop it stands last, before More details; the other hosts\' pickers have none', t => {
  const full = atGate(t, 'draft-approval');
  const shown = picker(full, 'draft-approval');
  assert.deepEqual(ids(shown), ['polish-fully', 'polish-lightly', 'redo-draft', 'pause-here', 'stop-at-draft'], 'four own options, and none pushed out');
  assert.equal(shown.details, 'typed');
  assert.equal(optionOf(shown, 'pause-here').label, 'Pause here');
  const description = optionOf(shown, 'pause-here').description;
  assert.ok(description.includes(`${resumeCommand(full)} asks this again`), description);
  assert.match(description, /^Nothing is decided and the run stays open\./);

  const open = atGate(t, 'polish-approval');
  assert.deepEqual(ids(picker(open, 'polish-approval')), ['widen-all', 'widen-one', 'pause-here', 'more-details']);

  // Five own options: the stop is named in the question and not listed, and is final there too.
  const wide = picker(atGate(t, 'widen-approval'), 'widen-approval');
  assert.deepEqual(ids(wide), ['close-later', 'close-long', 'close-short', 'redo-widen', 'pause-here']);
  assert.match(wide.question, /Also offered, not listed: Stop here \(stop-at-widen\); name one to choose it\. Stop here is final: a stopped run cannot be resumed\.$/);

  // A sample with room: the call the question tool gets, and the ids its answer is read back by.
  const sample = scratch(t);
  freeze(sample);
  write(sample, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary: 'Analysed.' } } });
  const { call } = asked(on(ENGINE, sample, 'gate-brief', ['--node=approval', '--ask']).stdout);
  assert.deepEqual(call.questions[0].options.map(option => option.label.replace(' (Recommended)', '')).slice(1), ['Pause here', 'Stop here', 'More details']);
  assert.ok(call.questions[0].options.every(option => Object.keys(option).join() === 'label,description'));
  const record = JSON.parse(fs.readFileSync(path.join(sample.dir, '.ask.json'), 'utf8'));
  assert.deepEqual(record.calls[0].options, [['continue', 'pause-here', 'stop-here', 'more-details']]);

  for (const profile of ['rich', 'plain']) {
    const other = picker(full, 'draft-approval', profile);
    assert.ok(!ids(other).includes('pause-here'), profile);
    assert.doesNotMatch(JSON.stringify(other), /Pause here|cannot be resumed/, profile);
  }
  const request = on(ENGINE, full, 'gate-brief', ['--node=draft-approval', '--request']);
  assert.equal(request.code, 0, request.stderr);
  assert.doesNotMatch(request.stdout, /pause-here|Pause here/, 'a driven request keeps the workflow\'s own options');
});

/** A run whose one question is held for approval, at its close, under a copy of the plugin that carries the policy. */
function heldAtClose(t) {
  const root = pluginCopy(t);
  const policy = path.join(root, 'skills/workflow-engine/policy/autonomy-policy.json');
  fs.mkdirSync(path.dirname(policy), { recursive: true });
  fs.copyFileSync(path.join(PAUSE, 'held-policy.json'), policy);
  const engine = engineOf(root);
  const run = scratch(t);
  const wrote = patch => {
    const result = on(engine, run, 'write-state', [], patch);
    assert.equal(result.code, 0, result.stdout + result.stderr);
  };
  // Dispatched, a run holds the question; handed to the terminal, the person settles it at the close.
  wrote(freezePatch({ definition: path.join(PAUSE, 'held.yml'), orchestrator: { options: { ceiling: 'advice' }, driver: { kind: 'dispatch', cwd: '/work' } } }).patch);
  wrote({ nodes: { outline: { status: 'completed' } }, node_summaries: { outline: { summary: 'Outlined.' } } });
  wrote(answering('outline-approval', 'continue-past-outline'));
  wrote({ nodes: { choosing: { status: 'running' } } });
  const options = [{ id: 'at-once', label: 'At once', recommended: true }, { id: 'later', label: 'Later' }];
  wrote({ node_summaries: { choosing: { question_set: { questions: [{ id: 'finish-choice', question: 'Which finish?', options }] } } } });
  wrote({ nodes: { choosing: { status: 'completed' }, closing: { status: 'running' } }, node_summaries: { choosing: { summary: 'Chose the finish.' } } });
  wrote({ orchestrator: { driver: { kind: 'terminal' } } });
  return { run, engine };
}

test('a held approval offers Pause here before its stop; a question inside a step does not', t => {
  const { run, engine } = heldAtClose(t);
  const shown = picker(run, 'held-approval', null, engine);
  assert.deepEqual(ids(shown), ['continue', 'revise-choosing', 'pause-here', 'stop', 'more-details']);
  assert.ok(optionOf(shown, 'pause-here').description.includes(resumeCommand(run)));
  assert.ok(optionOf(shown, 'stop').description.endsWith(FINAL));
  refused(run, answering('held-approval', 'pause-here'), 'state-gate-option-unknown', 'the held approval', engine);

  const inside = scratch(t);
  freeze(inside);
  write(inside, { nodes: { analysis: { status: 'running' } } });
  const patch = path.join(inside.dir, '.state-patch.json');
  const options = [{ id: 'narrow', label: 'Narrow', recommended: true }, { id: 'broad', label: 'Broad' }];
  fs.writeFileSync(patch, JSON.stringify({ questions: [{ id: 'scope', header: 'Scope', question: 'How broad?', options }] }));
  const set = on(ENGINE, inside, 'gate-brief', ['--node=analysis', '--ask', `--patch-file=${patch}`]);
  assert.equal(set.code, 0, set.stderr);
  assert.deepEqual(asked(set.stdout).call.questions[0].options.map(option => option.label), ['Narrow (Recommended)', 'Broad']);
  assert.doesNotMatch(set.stdout, /Pause here/);
});

test('Pause here is never recommended, also when a stop is; "Stop here" keeps its label and says that it is final', t => {
  const run = scratch(t);
  freeze(run, { definition: CHECKPOINTS });
  write(run, {
    nodes: { draft: { status: 'completed' } },
    node_summaries: { draft: { summary: 'Drafted.', risks: [{ risk: 'The source is wrong', tag: 'stop' }] } },
  });
  const advised = picker(run, 'draft-approval');
  assert.deepEqual(advised.options.filter(option => option.recommended).map(option => option.id), ['stop-at-draft']);
  assert.equal(ids(advised).indexOf('pause-here') + 1, ids(advised).indexOf('stop-at-draft'), 'directly before the stop, wherever that stands');
  for (const shown of [advised, picker(atGate(t, 'draft-approval'), 'draft-approval')]) {
    const pause = optionOf(shown, 'pause-here');
    assert.equal(pause.recommended, false);
    assert.equal(pause.label, 'Pause here');
    const stop = optionOf(shown, 'stop-at-draft');
    assert.equal(stop.label.replace(' (Recommended)', ''), 'Stop here');
    assert.ok(stop.description.endsWith(` ${FINAL}`), stop.description);
    assert.equal(shown.options.filter(option => option.description?.includes('cannot be resumed')).length, 1);
  }
});

test('choosing it records nothing: the answer line, the session rules and gates.md say so, the state is unchanged and the run stays open', t => {
  const run = atGate(t, 'draft-approval');
  const brief = on(ENGINE, run, 'node-brief', ['--node=draft-approval']);
  assert.equal(brief.code, 0, brief.stderr);
  const { lines, call } = asked(brief.stdout);
  const line = lines.find(each => each.startsWith('answer "Pause here":'));
  assert.ok(line, brief.stdout);
  assert.match(line, /never recorded — write nothing/);
  assert.ok(line.includes(resumeCommand(run)), line);
  assert.match(line, /one message/);
  assert.match(line, /end your turn/);
  assert.match(line, /ask nothing/);
  assert.doesNotMatch(line, /write-state|\{/, 'no write is offered');
  // The control: the stop beside it does name its write.
  assert.match(lines.find(each => each.startsWith('answer "Stop here":')), /record it through write-state --next: .*"stop-at-draft"/);

  const before = stateText(run);
  answer(run, call, 'Pause here');
  assert.equal(JSON.parse(fs.readFileSync(path.join(run.dir, '.ask.result.json'), 'utf8')).answers, 'pause-here');
  assert.equal(stateText(run), before);
  const state = readState(run);
  assert.equal(state.task.status, 'in_progress');
  assert.equal(state.workflow.nodes['draft-approval'].status, 'pending');
  assert.equal(state.node_summaries?.['draft-approval'], undefined);

  for (const [where, text] of [
    ['the session rules', OPENCODE_RULES],
    ['gates.md', verb(['reference', '--at=references/gates.md § Choosing "Pause here"']).stdout],
  ]) {
    assert.match(text, /Pause here/, where);
    assert.match(text, /\/maister3-run/, where);
    assert.match(text, /end your turn/, where);
    assert.match(text, /ask nothing/, where);
  }
  const terminal = verb(['reference', '--at=references/gates.md § Terminal mode — asked and answered in one turn']);
  assert.equal(terminal.code, 0, terminal.stderr);
  assert.match(terminal.stdout, /Pause here/);
});

test('the state writer refuses pause-here as an answer, and after the person chose Pause here it refuses every other answer', t => {
  const gate = 'draft-approval';
  const run = atGate(t, gate);
  const ask = () => asked(on(ENGINE, run, 'gate-brief', [`--node=${gate}`, '--ask']).stdout).call;
  const flat = { nodes: { [gate]: { status: 'completed' } }, node_summaries: { [gate]: { answer: 'pause-here' } } };
  const sent = [['an answer item', answering(gate, 'pause-here')], ['a flat answer', flat]];
  // Before any question was answered, and with the choice itself as the person's answer.
  for (const [label, patch] of sent) assert.match(refused(run, patch, 'state-gate-option-unknown', label), /"pause-here", which is not an answer/);
  answer(run, ask(), 'Pause here');
  for (const [label, patch] of sent) refused(run, patch, 'state-gate-option-unknown', `${label}, after the choice`);

  const others = [
    ['a continue', answering(gate, 'polish-lightly')],
    ['the stop', answering(gate, 'stop-at-draft')],
    ['no answer item', { nodes: { [gate]: { status: 'completed' } } }],
    ['the gate skipped', { nodes: { [gate]: { status: 'skipped' } } }],
    ['an answer inside a step', { node_summaries: { draft: { decisions: [{ question_id: 'tone', question: 'Which tone?', decision: 'Plain', by: 'operator' }] } } }],
  ];
  // The option's label, the same typed in the person's own hand, and its id typed.
  for (const words of ['Pause here', 'pause here', 'pause-here']) {
    answer(run, ask(), words);
    for (const [label, patch] of others) {
      const said = refused(run, patch, NEEDS_PERSON, `${words}: ${label}`);
      assert.match(said, /the person chose Pause here/, label);
      assert.match(said, /end your turn/, label);
      assert.doesNotMatch(said, /interactive OpenCode session/, `${label}: a pause is no dismissal`);
    }
  }
  const revise = on(ENGINE, run, 'gate-revise', [`--node=${gate}`, '--option=redo-draft'], { note: 'Shorter' });
  assert.equal(revise.code, 1, revise.stdout);
  assert.match(revise.stdout + revise.stderr, /the person chose Pause here/);

  // The next answer counts: the question asked again retires the pause.
  answer(run, ask(), 'Polish fully');
  write(run, answering(gate, 'polish-fully'));
  assert.equal(readState(run).workflow.nodes[gate].status, 'completed');

  // A definition changed since the start proves no option, and the id is refused all the same.
  const drifted = scratch(t);
  const definition = path.join(drifted.root, 'checkpoints.yml');
  for (const name of ['checkpoints.yml', 'checkpoints.md']) fs.copyFileSync(path.join(PAUSE, name), path.join(drifted.root, name));
  freeze(drifted, { definition });
  write(drifted, { nodes: { draft: { status: 'completed' } }, node_summaries: { draft: { summary: 'Drafted.' } } });
  fs.writeFileSync(definition, fs.readFileSync(definition, 'utf8').replaceAll('polish-fully', 'polish-more'));
  refused(drifted, answering(gate, 'pause-here'), 'state-gate-option-unknown', 'a changed workflow');
});

/** The checkpoint a brief printed, without the convention lines a session is shown once. */
const checkpointOf = text => text.slice(text.indexOf('## Gate: draft-approval')).split('\n').filter(line => !/^(convention|rules)\b/.test(line)).join('\n');

test('a resume in the same session and in a new one prints the same checkpoint and the same question', t => {
  const run = atGate(t, 'draft-approval');
  const brief = on(ENGINE, run, 'node-brief', ['--node=draft-approval']).stdout;
  const { call } = asked(brief);
  answer(run, call, 'Pause here');
  const before = stateText(run);
  for (const session of ['ses_same', 'ses_same', 'ses_new']) {
    const env = { MAISTER_SESSION_ID: session };
    const check = runScript(ENGINE, ['resume-check', `--state=${run.state}`], '', env, run.root);
    assert.equal(check.code, 0, check.stdout + check.stderr);
    const { step, step_call: stepCall } = JSON.parse(check.stdout);
    assert.equal(step, 'draft-approval');
    assert.match(stepCall, /workflow\.mjs"? node-brief --state=\S+ --node=draft-approval$/);
    const again = runScript(ENGINE, ['node-brief', `--state=${run.state}`, '--node=draft-approval'], '', env, run.root);
    assert.equal(again.code, 0, again.stderr);
    assert.deepEqual(asked(again.stdout).call, call, session);
    assert.equal(checkpointOf(again.stdout), checkpointOf(brief), session);
    assert.equal(stateText(run), before, `${session}: a resume records nothing`);
    answer(run, asked(again.stdout).call, 'Pause here');
  }
});

/** A run of outer.yml whose inner run was started, its project holding both definitions: `{run, inner}`. */
function withInner(t, driver = null) {
  const run = scratch(t, { type: 'pause-outer', name: '2026-01-05-outer' });
  const home = path.join(run.root, PROJECT_DIR, 'workflows');
  fs.mkdirSync(home, { recursive: true });
  for (const name of ['outer', 'inner']) for (const kind of ['yml', 'md']) fs.copyFileSync(path.join(PAUSE, `${name}.${kind}`), path.join(home, `pause-${name}.${kind}`));
  freeze(run, { definition: path.join(home, 'pause-outer.yml'), orchestrator: driver ? { driver: { kind: driver, cwd: run.root } } : {} });
  const started = on(ENGINE, run, 'subrun-handoff', ['--node=inner']);
  assert.equal(started.code, 0, started.stdout + started.stderr);
  const dir = path.join(run.root, ...readState(run).workflow.nodes.inner.values.task_path.split('/'));
  return { run, inner: { root: run.root, dir, state: path.join(dir, 'orchestrator-state.yml') } };
}

test('for a run inside a run the outer folder is named, and the resume leads to the inner run\'s next step', t => {
  const { run, inner } = withInner(t);
  const resumed = () => {
    const check = JSON.parse(on(ENGINE, run, 'resume-check').stdout);
    assert.equal(check.step, 'inner');
    assert.match(check.step_call, / subrun-handoff --state=\S+ --node=inner$/);
    const before = stateText(run);
    const result = on(ENGINE, run, 'subrun-handoff', ['--node=inner']);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^waiting: inner run=\S+ — the sub-run has not ended; nothing was written$/m);
    assert.equal(stateText(run), before, 'the outer run is only read');
    return result.stdout;
  };
  // Broken off inside a step of the inner run: the call that leads to that step, with the state it belongs to.
  assert.equal(readState(inner).workflow.nodes.probe.status, 'running');
  const midStep = resumed();
  assert.match(midStep, new RegExp(`^next: the sub-run broke off inside a step — run node \\S+/workflow\\.mjs resume-check --state=${inner.state} `, 'm'));
  assert.equal(JSON.parse(on(ENGINE, inner, 'resume-check').stdout).step, 'probe');

  const closed = on(ENGINE, inner, 'write-state', ['--next'], { nodes: { probe: { status: 'completed' } }, node_summaries: { probe: { summary: 'Probed.' } } });
  assert.equal(closed.code, 0, closed.stderr);
  const { call } = asked(closed.stdout);
  const pause = call.questions[0].options.find(option => option.label === 'Pause here');
  assert.ok(pause.description.includes(`${resumeCommand(run)} asks this again`), pause.description);
  assert.ok(!pause.description.includes(path.basename(inner.dir)));
  answer(inner, call, 'Pause here');
  const innerBefore = stateText(inner);
  const again = resumed();
  assert.match(again, /^next: settle \(Settle the findings\) — its brief follows$/m);
  assert.deepEqual(asked(again).call, call);
  assert.equal(stateText(inner), innerBefore);

  // A driven outer run still ends on its waiting line: its driver, not this session, runs the inner one.
  const driven = withInner(t, 'cockpit');
  const waited = on(ENGINE, driven.run, 'subrun-handoff', ['--node=inner']);
  assert.match(waited.stdout, /^\nwaiting: inner run=\S+ — the sub-run has not ended; nothing was written\n$/);
});

test('a workflow that uses the id pause-here for an option is refused by the graph check', t => {
  const run = scratch(t);
  const file = path.join(run.root, 'taken.yml');
  fs.copyFileSync(path.join(PAUSE, 'checkpoints.md'), path.join(run.root, 'taken.md'));
  fs.writeFileSync(file, fs.readFileSync(CHECKPOINTS, 'utf8').replaceAll('stop-at-draft', 'pause-here'));
  const result = verb(['validate', `--definition=${file}`]);
  assert.equal(result.code, 1, result.stdout);
  assert.match(result.stdout, /the option id \\"pause-here\\" is reserved for the choice that leaves a checkpoint unanswered/);
  assert.equal(verb(['validate', `--definition=${CHECKPOINTS}`]).code, 0);
  assert.ok(fs.existsSync(path.join(PLUGIN, 'commands', 'run.md')), 'the command every pause names is shipped');
});
