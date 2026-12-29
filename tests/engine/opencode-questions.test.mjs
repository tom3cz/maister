import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE, ENGINE_DIR, FIXTURES, OPERATOR, delegating, freeze, freezePatch, hostTree, reach, readState, run as runScript, scratch, write as writeState } from '../helpers.mjs';
import { ASK_RECORD, ASK_RESULT, ASK_RESULT_USED, QUESTION_LINE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs';
import { FORM_PROPERTY, NOTE_PROPERTY, questionCallOf } from '../../plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs';
import { recordOpencodeAnswer } from '../../plugins/maister/hooks/record-question-outcome.mjs';

// The `opencode` question profile: the call OpenCode's question tool takes —
// `{questions: [{question, header, options: [{label, description}], multiple}]}`,
// the recommended option first and marked, no preview, no Other — and the
// record beside the run's state the plugin hands over and maps answers back
// through, `{calls: [{call, ids, options, used}]}`. A test of the host's
// behaviour runs a copy of the plugin whose `SHIPPED_HOST` reads `opencode`
// (`hostTree`); the run is frozen by the source engine unless it says otherwise.

const DEVELOPMENT = path.join(ENGINE_DIR, 'workflows/development.yml');
const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');
const REVISE = path.join(FIXTURES, 'definitions/revise.yml');
const AREAS = path.join(FIXTURES, 'decision-areas');
const IN_NODE = path.join(FIXTURES, 'definitions/in-node-questions.yml');

const engineIn = root => path.join(root, 'skills/workflow-engine/scripts/workflow.mjs');
const opencode = () => engineIn(hostTree('opencode'));
const copilot = () => engineIn(hostTree('copilot'));
const write = (run, patch) => writeState(run, delegating(patch));
const recordOf = run => JSON.parse(fs.readFileSync(path.join(run.dir, ASK_RECORD), 'utf8'));
const gateBrief = (engine, run, node, ...flags) => runScript(engine, ['gate-brief', `--state=${run.state}`, `--node=${node}`, ...flags]);
const areaBrief = (engine, run, ...flags) => runScript(engine, ['area-brief', `--state=${run.state}`, '--node=solution-convergence', ...flags]);

/** A development run waiting at the specification gate, its revise carrying two suggestions. */
function atSpecGate(t) {
  const run = scratch(t);
  const graph = freeze(run, { definition: DEVELOPMENT, inputs: { task_description: 'Tag the notes' } });
  const nodes = {};
  for (const node of graph.nodes) {
    if (node.id === 'specification-approval') break;
    nodes[node.id] = { status: 'completed' };
  }
  write(run, {
    nodes,
    node_summaries: {
      specification: {
        summary: 'The spec is written.',
        risks: [{ risk: 'Tags are assumed lowercase', tag: 'open', change: 'Fold tag case on input' }, { risk: 'No migration is assumed', tag: 'open', change: 'Backfill old notes' }],
      },
      'spec-audit': {
        summary: 'The audit passes the spec.',
        recommends: { option: 'continue-to-planning', reason: 'The audit left nothing that blocks a plan' },
      },
    },
  });
  return run;
}

/** The sample run with its analysis node running, so it may ask a question set in session. */
function asking(t) {
  const run = scratch(t);
  freeze(run);
  writeState(run, { nodes: { analysis: { status: 'running' } } });
  return run;
}

/** A question set of `count` single-choice questions, the second option of each recommended. */
function setOf(count) {
  return {
    questions: Array.from({ length: count }, (_, index) => ({
      id: `pick-${index + 1}`,
      question: `Which shape for part ${index + 1}?`,
      header: `Part ${index + 1}`,
      options: [
        { id: `plain-${index + 1}`, label: 'Plain', description: 'Keeps it as it is' },
        { id: `tidy-${index + 1}`, label: 'Tidy', description: 'Tidies it first', recommended: true },
      ],
    })),
  };
}

/** `gate-brief --ask --patch-file` with `set` written to the run's patch file. */
function askSet(engine, run, set, ...flags) {
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify(set));
  return gateBrief(engine, run, 'analysis', '--ask', `--patch-file=${file}`, ...flags);
}

/** A research run at its convergence node, the valid decision areas at the declared path. */
function atConvergence(t) {
  const run = scratch(t, { type: 'research', name: '2026-10-10-research-areas' });
  freeze(run, { definition: RESEARCH, inputs: { question: 'Where do shared calendars live?' } });
  reach(run, { nodes: { 'solution-generation': { status: 'completed' }, 'solution-convergence': { status: 'running' } } });
  const doc = JSON.parse(fs.readFileSync(path.join(AREAS, 'valid.json'), 'utf8'));
  doc.source.path = 'outputs/solution-exploration.md';
  fs.mkdirSync(path.join(run.dir, 'outputs'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'outputs/decision-areas.json'), `${JSON.stringify(doc, null, 2)}\n`);
  fs.copyFileSync(path.join(AREAS, 'source.md'), path.join(run.dir, 'outputs/solution-exploration.md'));
  return run;
}

/** The printed output split into its lines above the call and the call text below the first blank line. */
function split(stdout) {
  const at = stdout.indexOf('\n\n');
  return { lines: stdout.slice(0, at).split('\n'), call: stdout.slice(at + 2) };
}

/** Every key of every option a call holds: the tool takes a label and a description and nothing else. */
function assertQuestionCall(call) {
  assert.deepEqual(Object.keys(call), ['questions']);
  for (const question of call.questions) {
    assert.deepEqual(Object.keys(question), ['question', 'header', 'options', 'multiple']);
    assert.equal(typeof question.multiple, 'boolean');
    for (const option of question.options) assert.deepEqual(Object.keys(option), ['label', 'description']);
    assert.ok(!question.options.some(option => /^other$/i.test(option.label)), 'no Other: OpenCode adds its own typed answer');
  }
}

test('questionCallOf: one question, multiple false, the recommended option first and marked, no preview, no Other — the plain question and the rich options', t => {
  const run = atSpecGate(t);
  const picker = JSON.parse(gateBrief(opencode(), run, 'specification-approval', '--json').stdout);
  assert.equal(picker.picker, 'opencode', 'an opencode build renders the opencode profile by default');
  const rich = JSON.parse(gateBrief(ENGINE, run, 'specification-approval', '--json', '--picker=rich').stdout);
  const plain = JSON.parse(gateBrief(ENGINE, run, 'specification-approval', '--json', '--picker=plain').stdout);
  assert.equal(picker.question, plain.question, 'the glance, then the ask: the plain profile\'s question');
  assert.deepEqual(picker.options.map(option => [option.id, option.label, option.description]), rich.options.map(option => [option.id, option.label, option.description]));
  assert.ok(picker.options.every(option => !Object.hasOwn(option, 'preview')));
  assert.equal(picker.options.at(-1).id, 'more-details');
  const call = questionCallOf(picker);
  assertQuestionCall(call);
  const [question] = call.questions;
  assert.equal(question.question, plain.question);
  assert.equal(question.header, picker.header);
  assert.equal(question.multiple, false);
  assert.match(question.options[0].label, /\(Recommended\)$/);
  assert.ok(question.options.slice(1).every(option => !/\(Recommended\)/.test(option.label)));
});

test('every --picker-taking form defaults to opencode on an opencode build; area-brief --ask stays plain on claude and copilot', t => {
  const run = atSpecGate(t);
  const engine = opencode();
  const asked = gateBrief(engine, run, 'specification-approval', '--ask');
  assert.equal(asked.code, 0, asked.stderr);
  assert.equal(asked.stdout, gateBrief(engine, run, 'specification-approval', '--ask', '--picker=opencode').stdout);
  assert.equal(split(asked.stdout).lines[0], QUESTION_LINE.opencode);
  assertQuestionCall(JSON.parse(split(asked.stdout).call));
  const note = gateBrief(engine, run, 'specification-approval', '--ask', '--note=revise-specification');
  assert.equal(note.code, 0, note.stderr);
  assert.equal(note.stdout, gateBrief(engine, run, 'specification-approval', '--ask', '--picker=opencode', '--note=revise-specification').stdout);
  assertQuestionCall(JSON.parse(split(note.stdout).call));
  assert.equal(JSON.parse(split(note.stdout).call).questions[0].multiple, true, 'a note takes any of its suggestions');

  const set = asking(t);
  const setAsked = askSet(engine, set, setOf(2));
  assert.equal(setAsked.code, 0, setAsked.stderr);
  assert.equal(setAsked.stdout, askSet(engine, set, setOf(2), '--picker=opencode').stdout);
  assertQuestionCall(JSON.parse(split(setAsked.stdout).call));
  // Control: the other profiles are still refused beside --patch-file.
  assert.equal(askSet(engine, set, setOf(2), '--picker=rich').code, 2);

  const areas = atConvergence(t);
  assert.equal(JSON.parse(areaBrief(engine, areas, '--area=storage', '--json').stdout).picker, 'opencode');
  const areaAsked = areaBrief(engine, areas, '--area=storage', '--ask');
  assert.equal(areaAsked.code, 0, areaAsked.stderr);
  assert.equal(split(areaAsked.stdout).lines[0], QUESTION_LINE.opencode);
  assertQuestionCall(JSON.parse(split(areaAsked.stdout).call));
  for (const other of [ENGINE, copilot()]) {
    const call = JSON.parse(split(`x\n\n${areaBrief(other, areas, '--area=storage', '--ask').stdout.replace(`${QUESTION_LINE.copilot}\n\n`, '')}`).call);
    assert.deepEqual(Object.keys(call), ['message', 'requestedSchema'], 'area-brief --ask is the plain form on claude and copilot');
    assert.equal(JSON.parse(areaBrief(other, areas, '--area=storage', '--json').stdout).picker, 'rich');
  }
});

test('a question set of six prints two consecutive calls of four and two, in set order, the ids kept in the record', t => {
  const run = asking(t);
  const result = askSet(opencode(), run, setOf(6));
  assert.equal(result.code, 0, result.stderr);
  assert.ok(result.stdout.startsWith(`${QUESTION_LINE.opencode}\n`));
  const calls = result.stdout.split(/^call \d of 2:\n/m).slice(1).map(text => JSON.parse(text));
  assert.equal(calls.length, 2, result.stdout);
  for (const call of calls) assertQuestionCall(call);
  assert.deepEqual(calls.map(call => call.questions.map(question => question.header)), [['Part 1', 'Part 2', 'Part 3', 'Part 4'], ['Part 5', 'Part 6']]);
  assert.deepEqual(calls[0].questions[0].options.map(option => option.label), ['Tidy (Recommended)', 'Plain'], 'the recommended option first');
  // What each label answers, by question id and option id, is printed above the calls.
  assert.ok(result.stdout.includes('answer to pick-6: "Tidy (Recommended)" is tidy-6, "Plain" is plain-6'), result.stdout);
  const record = recordOf(run);
  assert.deepEqual(record.calls.map(entry => entry.call), calls);
  assert.deepEqual(record.calls.map(entry => entry.ids), [['pick-1', 'pick-2', 'pick-3', 'pick-4'], ['pick-5', 'pick-6']]);
  assert.deepEqual(record.calls[1].options, [['tidy-5', 'plain-5'], ['tidy-6', 'plain-6']]);
  assert.ok(record.calls.every(entry => entry.used === false));
  assert.equal(fs.existsSync(path.join(run.dir, '.state-patch.json')), false, 'the set has become the calls');
});

test('.ask.json on opencode: a gate\'s call records decision with the gate\'s own option ids, a revise note\'s call records note', t => {
  const run = atSpecGate(t);
  const engine = opencode();
  const asked = gateBrief(engine, run, 'specification-approval', '--ask');
  const record = recordOf(run);
  assert.deepEqual(Object.keys(record), ['calls']);
  assert.equal(record.calls.length, 1);
  const [entry] = record.calls;
  assert.deepEqual(Object.keys(entry), ['call', 'ids', 'options', 'used']);
  assert.deepEqual(entry.call, JSON.parse(split(asked.stdout).call), 'the record holds the call printed');
  assert.deepEqual(entry.ids, [FORM_PROPERTY]);
  assert.deepEqual(entry.options, [['continue-to-planning', 'revise-specification', 'stop-development', 'more-details']]);
  assert.equal(entry.used, false);

  // A revise's note: its one question is `note`, its options the notes each suggestion sends.
  fs.writeFileSync(path.join(run.dir, ASK_RESULT), '{"outcome":"person","questions":["decision"]}\n');
  gateBrief(engine, run, 'specification-approval', '--ask', '--note=revise-specification');
  const [noted] = recordOf(run).calls;
  assert.deepEqual(noted.ids, [NOTE_PROPERTY]);
  assert.equal(noted.options[0].length, 2);
  assert.deepEqual(noted.options[0], noted.call.questions[0].options.map((_, index) => noted.options[0][index]));
  assert.equal(fs.existsSync(path.join(run.dir, ASK_RESULT)), false, 'a recorded question retires the earlier note on opencode');
  assert.equal(fs.existsSync(path.join(run.dir, ASK_RESULT_USED)), true);
});

test('answer evidence is read on opencode: an answer after a dismissed or cancelled question is refused, a person\'s is recorded', t => {
  const CONTINUE = { nodes: { 'review-approval': { status: 'completed' } }, node_summaries: { 'review-approval': { decisions: [{ option: 'publish-draft' }] } } };
  const atCheckpoint = () => {
    const run = scratch(t);
    freeze(run, { definition: REVISE });
    writeState(run, { nodes: { draft: { status: 'completed' }, figures: { status: 'skipped' }, review: { status: 'completed' } } });
    return run;
  };
  const noted = (run, outcome) => fs.writeFileSync(path.join(run.dir, ASK_RESULT), `${JSON.stringify({ outcome, at: new Date().toISOString(), questions: ['decision'], ...(outcome === 'person' ? { answers: { decision: 'publish-draft' } } : {}) })}\n`);

  const dismissed = atCheckpoint();
  noted(dismissed, 'none');
  const refused = runScript(opencode(), ['write-state', `--state=${dismissed.state}`], CONTINUE);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^state-answer-needs-person: /m);
  assert.match(refused.stderr, /a dismissed, cancelled or failed question — opencode run cancels every question, since it cannot ask — or one never asked with the tool leaves none/);
  assert.match(refused.stderr, /tell the person this needs an interactive OpenCode session and to resume the run in one, then ask it again with the question tool from its brief/);
  assert.doesNotMatch(refused.stderr, /Copilot/, 'OpenCode\'s refusal names no other host');
  assert.equal(readState(dismissed).workflow.nodes['review-approval'].status, 'pending');

  const person = atCheckpoint();
  noted(person, 'person');
  const answered = runScript(opencode(), ['write-state', `--state=${person.state}`], CONTINUE);
  assert.equal(answered.code, 0, answered.stderr);
  const [kept] = readState(person).node_summaries['review-approval'].decisions;
  assert.deepEqual([kept.by, kept.answered_by], ['operator', OPERATOR]);

  // Control: the source build reads no note.
  const claude = atCheckpoint();
  noted(claude, 'none');
  assert.equal(runScript(ENGINE, ['write-state', `--state=${claude.state}`], CONTINUE).code, 0);
});

test('a set split over two calls on opencode: page 1 answered and page 2 never asked covers no page-2 answer; page 2 answered, it is the person\'s', t => {
  // A copy of the OpenCode tree carrying the questions policy, so page 2's question is approval-class.
  const tree = hostTree('opencode', { own: t });
  const policy = path.join(tree, 'skills/workflow-engine/policy/autonomy-policy.json');
  fs.mkdirSync(path.dirname(policy), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, 'policy/questions.json'), policy);
  const engine = engineIn(tree);
  const run = scratch(t);
  for (const patch of [freezePatch({ definition: IN_NODE, orchestrator: { options: { ceiling: 'advice' } } }).patch, { nodes: { scoping: { status: 'running' } } }]) {
    const wrote = runScript(engine, ['write-state', `--state=${run.state}`], patch);
    assert.equal(wrote.code, 0, wrote.stderr);
  }
  const page = (id, question) => ({ call: { questions: [{ question, header: id, options: [{ label: 'Option A', description: 'the first' }, { label: 'Option B', description: 'the second' }], multiple: false }] }, ids: [id], options: [['option-a', 'option-b']] });
  const calls = [page('quick-choice', 'Which quick choice?'), page('signed-choice', 'Which signed choice?')];
  fs.writeFileSync(path.join(run.dir, ASK_RECORD), `${JSON.stringify({ calls: calls.map(entry => ({ ...entry, used: false })) }, null, 2)}\n`);
  const answered = { tool: 'question', status: 'completed', result: { output: { answers: [['Option A']] } } };
  const pick = id => ({ node_summaries: { scoping: { decisions: [{ decision: 'Option A', by: 'operator', question_id: id, question: `Which ${id}?`, answer: 'Option A' }] } } });

  assert.deepEqual(recordOpencodeAnswer({ root: run.root, call: calls[0].call, result: answered }), [run.dir]);
  const before = fs.readFileSync(run.state, 'utf8');
  const refused = runScript(engine, ['write-state', `--state=${run.state}`], pick('signed-choice'));
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^state-answer-needs-person: /m);
  assert.match(refused.stderr, /records an answer to signed-choice, which the run's policy classes for approval/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing was written');

  recordOpencodeAnswer({ root: run.root, call: calls[1].call, result: answered });
  const accepted = runScript(engine, ['write-state', `--state=${run.state}`], pick('signed-choice'));
  assert.equal(accepted.code, 0, accepted.stderr);
  const [kept] = readState(run).node_summaries.scoping.decisions;
  assert.deepEqual([kept.question_id, kept.by, kept.answered_by], ['signed-choice', 'operator', OPERATOR]);
});

test('printRichAsk on opencode: the OpenCode question line, what each answer means with an --ask --picker=opencode note call, the call, and its record', t => {
  const run = atSpecGate(t);
  const result = gateBrief(opencode(), run, 'specification-approval', '--ask', '--picker=opencode');
  assert.equal(result.code, 0, result.stderr);
  const { lines, call } = split(result.stdout);
  assert.equal(lines[0], QUESTION_LINE.opencode);
  const target = `--state=${run.state} --node=specification-approval`;
  assert.ok(lines.includes(`answer "Revise the specification": ask its note before anything is written, as this prints it — gate-brief ${target} --ask --picker=opencode --note=revise-specification`), lines.join('\n'));
  assert.ok(lines.some(line => line.startsWith('answer "Continue to the implementation plan (Recommended)": record it through write-state --next: ')), lines.join('\n'));
  assert.deepEqual(JSON.parse(call), questionCallOf(JSON.parse(gateBrief(opencode(), run, 'specification-approval', '--json').stdout)));
  assert.equal(`${JSON.stringify(recordOf(run).calls[0].call, null, 2)}\n`, call, 'the record holds the call as printed');
  // Control: the rich profile prints as before — Claude Code's line, no record of its own.
  fs.rmSync(path.join(run.dir, ASK_RECORD));
  const rich = gateBrief(ENGINE, run, 'specification-approval', '--ask', '--picker=rich');
  assert.equal(split(rich.stdout).lines[0], QUESTION_LINE.claude);
  assert.equal(fs.existsSync(path.join(run.dir, ASK_RECORD)), false);
});

test('foldedQuestion on opencode: the brief prints the OpenCode line, an --ask --picker=opencode note call and the call, and records it; ask with: takes its OpenCode form', async t => {
  const run = atSpecGate(t);
  const brief = runScript(opencode(), ['node-brief', `--state=${run.state}`, '--node=specification-approval']);
  assert.equal(brief.code, 0, brief.stderr);
  const lines = brief.stdout.split('\n');
  const target = `--state=${run.state} --node=specification-approval`;
  assert.ok(lines.includes(QUESTION_LINE.opencode), brief.stdout);
  assert.ok(lines.some(line => line.endsWith(`gate-brief ${target} --ask --picker=opencode --note=revise-specification`)), brief.stdout);
  assert.ok(lines.includes(`ask again: gate-brief ${target} --ask --picker=opencode`), brief.stdout);
  const block = brief.stdout.slice(brief.stdout.lastIndexOf('\n{\n') + 1);
  assertQuestionCall(JSON.parse(block));
  assert.deepEqual(recordOf(run).calls[0].call, JSON.parse(block));

  const lib = await import(pathToFileURL(path.join(hostTree('opencode'), 'skills/workflow-engine/scripts/lib/node-brief.mjs')).href);
  assert.equal(lib.ASK_FORM.opencode, '--ask --picker=opencode');
  assert.equal(lib.FOLDED_QUESTION.opencode, true);

  // A run frozen on opencode asks its sets in session through `ask with:`, in the question tool's words.
  const frozen = scratch(t, { name: '2026-01-05-opencode' });
  const engine = opencode();
  const freezing = runScript(engine, ['write-state', `--state=${frozen.state}`], freezePatch({ definition: DEVELOPMENT, inputs: { task_description: 'Add a page' } }).patch);
  assert.equal(freezing.code, 0, freezing.stderr);
  const lines2 = runScript(engine, ['node-brief', `--state=${frozen.state}`, '--node=gap-analysis']).stdout.split('\n');
  const at = lines2.findIndex(line => line.startsWith('asks (in session): '));
  assert.ok(at > 0, lines2.join('\n'));
  const askWith = lines2[at + 1];
  assert.match(askWith, /^ask with: write each question set to /);
  assert.match(askWith, /gate-brief --state=\S+ --node=gap-analysis --ask --patch-file=/);
  assert.match(askWith, /pass each call it prints to the question tool whole, one after another/);
  assert.doesNotMatch(askWith, /requestedSchema/, 'OpenCode\'s call carries no form');
});

test('an area on opencode: the write-up in the question as the plain profile places it, the rich options without previews, recorded under the area\'s question id', t => {
  const run = atConvergence(t);
  const engine = opencode();
  const picker = JSON.parse(areaBrief(engine, run, '--area=storage', '--json').stdout);
  const rich = JSON.parse(areaBrief(ENGINE, run, '--area=storage', '--json', '--picker=rich').stdout);
  const plain = JSON.parse(areaBrief(ENGINE, run, '--area=storage', '--json', '--picker=plain').stdout);
  // Every alternative's line and the recommendation, as the plain question has them.
  for (const line of plain.question.split('\n')) assert.ok(picker.question.split('\n').includes(line), `${line} is in the question`);
  assert.deepEqual(picker.options.map(option => [option.id, option.label, option.description]), rich.options.map(option => [option.id, option.label, option.description]));
  assert.ok(picker.options.every(option => !Object.hasOwn(option, 'preview')));
  assert.equal(picker.header, rich.header);

  const asked = areaBrief(engine, run, '--area=storage', '--ask');
  assert.equal(asked.code, 0, asked.stderr);
  const { lines, call } = split(asked.stdout);
  assert.equal(lines[0], QUESTION_LINE.opencode);
  const recommended = picker.options.find(option => option.recommended);
  assert.ok(lines.includes(`answer ${JSON.stringify(recommended.label)}: record it under ${picker.question_id} as option ${recommended.id}`), lines.join('\n'));
  assert.ok(lines.some(line => line.startsWith('answer "More details": never recorded — run area-brief ') && line.includes('--area=storage --ask --details')), lines.join('\n'));
  const [entry] = recordOf(run).calls;
  assert.deepEqual(entry.call, JSON.parse(call));
  assert.deepEqual(entry.ids, [picker.question_id]);
  assert.deepEqual(entry.options, [picker.options.map(option => option.id)]);
  // The write-up under --details is the same text on every host.
  assert.equal(areaBrief(engine, run, '--area=storage', '--ask', '--details').stdout, areaBrief(ENGINE, run, '--area=storage', '--ask', '--details').stdout);
});
