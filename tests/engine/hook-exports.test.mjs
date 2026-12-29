import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ROOT, hostTree } from '../helpers.mjs';
import { isMainModule } from '../../plugins/maister/lib/stdin.mjs';
import { judge } from '../../plugins/maister/hooks/block-destructive-commands.mjs';
import { sessionRules } from '../../plugins/maister/hooks/skill-invocation-reminder.mjs';
import { compactReminder, forgetConventions } from '../../plugins/maister/hooks/post-compact-reminder.mjs';
import { freshRecords, handOver, signature } from '../../plugins/maister/hooks/hand-over-question.mjs';
import { mergeNote, opencodeAnswers, recordOpencodeAnswer, tiedRuns } from '../../plugins/maister/hooks/record-question-outcome.mjs';

// The hook scripts' pure parts, which the OpenCode plugin calls in-process.
// Each is held equal to its script where the script exists (Claude Code and
// Copilot), and to the OpenCode shapes the first spike recorded in the header
// of platforms/opencode/plugin.mjs where it does not.

const PLUGIN = path.join(ROOT, 'plugins/maister');
const HOOKS = path.join(PLUGIN, 'hooks');

function script(name, input, env = {}) {
  const result = spawnSync(process.execPath, [path.join(HOOKS, name)], {
    input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, ...env },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr, json: result.stdout.trim() ? JSON.parse(result.stdout) : null };
}

function project(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister hook exports '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

// ---- the guard ------------------------------------------------------------

const POSIX = ['git stash', 'git stash pop', 'git reset --hard HEAD', 'git checkout .', 'git clean -fd', 'git push --force', 'rm -rf build', 'echo ok\ngit checkout .'];
const POWERSHELL = [
  'Remove-Item -Recurse -Force build',
  'remove-item build -force -recurse',
  'Remove-Item -Path build -Fo -R',
  'rm -Recurse -Force build',
  'ri -rec -forc build',
  'del build -Force -Recurse',
  'erase -Recurse -Force build',
  'rd -Recurse -Force build',
  'rmdir build -Force:$true -Recurse',
  'Get-ChildItem out | Remove-Item -Recurse -Force',
  'powershell -Command "Remove-Item -Recurse -Force build"',
  'pwsh -NoProfile -Command "Write-Host x; Remove-Item build -Recurse -Force"',
];
const CMD = [
  'rd /s /q build',
  'RD /S build',
  'rmdir /s build',
  'del /s /q *.tmp',
  'DEL /S /F build\\*',
  'erase /s /q build',
  'rd /S/Q build',
  'cmd /c rd /s /q build',
  'cmd /c "del /s /q build"',
  'powershell -Command "cmd /c rmdir /s /q build"',
];
const HARMLESS = [
  'git status',
  'git stash list',
  'Remove-Item build',
  'Remove-Item -Recurse build',
  'Remove-Item -Force build.txt',
  'rm -f -r build',
  'del build.txt',
  'del /q build.txt',
  'rd build',
  'rmdir /srv/data',
  'cat del.txt',
  'kill 4321',
];

test('judge on claude and copilot matches the script on maister: agents and refuses no Windows form', () => {
  const agents = [null, 'task-group-implementer', 'maister:task-group-implementer', 'test-suite-runner', 'maister:test-suite-runner', 'other:test-suite-runner', 'maister-task-group-implementer'];
  const ran = new Map();
  const scriptReason = (agent, command) => {
    const key = JSON.stringify([agent, command]);
    if (!ran.has(key)) {
      const result = script('block-destructive-commands.mjs', { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, ...(agent ? { agent_type: agent } : {}) });
      ran.set(key, result.json?.hookSpecificOutput?.permissionDecisionReason ?? null);
    }
    return ran.get(key);
  };
  for (const host of ['claude', 'copilot']) {
    for (const agent of agents) {
      for (const command of [...POSIX, 'git status', 'git stash list']) {
        assert.equal(judge({ agent: agent ?? '', command, host }), scriptReason(agent, command), `${host} / ${agent} / ${command}`);
      }
      if (agent === null) continue;
      for (const command of [...POWERSHELL, ...CMD].filter(each => !/rm\s+-rf/.test(each))) {
        assert.equal(judge({ agent, command, host }), null, `${host} keeps today's forms: ${agent} / ${command}`);
      }
    }
  }
  assert.equal(judge({ agent: 'task-group-implementer', command: 'git stash pop', host: 'claude' }), "Destructive command blocked for agent 'task-group-implementer': git stash pop");
  assert.throws(() => judge({ agent: 'x', command: 'git stash', host: 'other' }), /no entry for the host "other"/);
});

test('judge on opencode refuses every form for maister- agents and their copies, judged as the base agent', () => {
  for (const agent of ['maister-task-group-implementer', 'maister-task-group-implementer--anthropic-claude-sonnet-4-5', 'maister-code-risk-review--opencode-big-pickle']) {
    for (const command of [...POSIX, ...POWERSHELL, ...CMD]) {
      const reason = judge({ agent, command, host: 'opencode' });
      assert.equal(reason, `Destructive command blocked for agent '${agent}': ${Array.from(command).slice(0, 80).join('')}`, `${agent} / ${command}`);
    }
    for (const command of HARMLESS) assert.equal(judge({ agent, command, host: 'opencode' }), null, `${agent} / ${command}`);
    assert.match(judge({ agent, command: undefined, host: 'opencode' }), /cannot be read/, 'a command it cannot read is denied');
  }
  const passing = ['', 'build', 'general', 'explore', 'maister:task-group-implementer', 'other-task-group-implementer', 'maister-test-suite-runner', 'maister-test-suite-runner--anthropic-claude-haiku-4-5'];
  for (const agent of passing) {
    for (const command of [...POSIX, ...POWERSHELL, ...CMD]) assert.equal(judge({ agent, command, host: 'opencode' }), null, `${agent} / ${command}`);
  }
});

// ---- the reminders ----------------------------------------------------------

test('sessionRules and compactReminder equal the scripts\' text; forgetConventions removes the marker only', t => {
  const started = script('skill-invocation-reminder.mjs', { hook_event_name: 'SessionStart', source: 'startup' });
  assert.equal(started.json.hookSpecificOutput.additionalContext, sessionRules(PLUGIN));
  assert.match(sessionRules('/opt/elsewhere'), /installed at \/opt\/elsewhere\. Every/, 'the root is the argument, not where the module sits');

  const root = project(t);
  fs.mkdirSync(path.join(root, '.maister', 'tasks'), { recursive: true });
  const compacted = script('post-compact-reminder.mjs', { source: 'compact', cwd: root }, { CLAUDE_PROJECT_DIR: '' });
  assert.equal(compacted.json.hookSpecificOutput.additionalContext, compactReminder(PLUGIN));
  assert.ok(compactReminder('/opt/elsewhere').includes('node /opt/elsewhere/skills/workflow-engine/scripts/workflow.mjs reference --at=SKILL.md'));

  const sessions = path.join(root, '.maister', 'display', 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  for (const file of ['ses_abc.conventions', 'other.conventions', 'ses_abc.json']) fs.writeFileSync(path.join(sessions, file), '{}\n');
  forgetConventions(root, '../ses_abc');
  forgetConventions(root, undefined);
  assert.ok(fs.existsSync(path.join(sessions, 'ses_abc.conventions')), 'no usable session id removes nothing');
  forgetConventions(root, 'ses_abc');
  assert.deepEqual(fs.readdirSync(sessions).sort(), ['other.conventions', 'ses_abc.json']);
  forgetConventions(root, 'ses_abc');
  forgetConventions(path.join(root, 'missing'), 'ses_abc');
});

// ---- the hand-over ------------------------------------------------------------

const yesNo = question => ({ question, header: 'Pick', options: [{ label: 'Yes (Recommended)', description: 'y' }, { label: 'No', description: 'n' }], multiple: false });
const SCOPE = { question: 'How wide?', header: 'Scope', options: [{ label: 'Wide', description: 'all of it' }, { label: 'Narrow', description: 'one part' }], multiple: false };
const EXTRAS = { question: 'Which extras?', header: 'Extras', options: [{ label: 'Alpha', description: 'a' }, { label: 'Beta', description: 'b' }], multiple: true };

/** A run directory with its state and its OpenCode record, both written `ageMs` ago. */
function opencodeRun(root, name, calls, { ageMs = 1000, active = true } = {}) {
  const dir = path.join(root, '.maister/tasks/development', name);
  fs.mkdirSync(path.join(dir, 'display'), { recursive: true });
  const at = new Date(Date.now() - ageMs);
  fs.writeFileSync(path.join(dir, 'orchestrator-state.yml'), 'workflow: {}\n');
  fs.writeFileSync(path.join(dir, '.ask.json'), `${JSON.stringify({ calls: calls.map(entry => ({ ...entry, used: false })) }, null, 2)}\n`);
  if (active) fs.writeFileSync(path.join(dir, 'display/status.json'), JSON.stringify({ nodes: { build: { status: 'running' } } }));
  for (const file of ['orchestrator-state.yml', '.ask.json']) fs.utimesSync(path.join(dir, file), at, at);
  return dir;
}
const recordIn = dir => JSON.parse(fs.readFileSync(path.join(dir, '.ask.json'), 'utf8'));

test('handOver acts only on a fresh matching record, once, as the script does; on OpenCode first unused first, used marked atomically', t => {
  const call = { message: 'Approve?', requestedSchema: { type: 'object', properties: { decision: { type: 'string', oneOf: [{ const: 'approve' }, { const: 'revise' }] } } } };
  const retyped = { ...call, message: 'ok?' };
  for (const via of ['script', 'export']) {
    const root = project(t);
    const dir = path.join(root, '.maister/tasks/development/2026-12-10-a');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '.ask.json'), JSON.stringify(call));
    const handed = via === 'script'
      ? script('hand-over-question.mjs', { tool_input: retyped, cwd: root }).json?.hookSpecificOutput?.updatedInput ?? null
      : handOver(retyped, { root });
    assert.deepEqual(handed, call, via);
    assert.ok(fs.existsSync(path.join(dir, '.ask.used.json')), `${via}: the record is used up`);
    assert.equal(via === 'script' ? script('hand-over-question.mjs', { tool_input: retyped, cwd: root }).stdout : handOver(retyped, { root }), via === 'script' ? '' : null, `${via}: once`);
  }

  const root = project(t);
  const stale = opencodeRun(root, '2026-12-10-stale', [{ call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] }], { ageMs: 11 * 60 * 1000 });
  assert.equal(handOver({ questions: [{ ...SCOPE, question: 'retyped' }] }, { root, shape: 'questions' }), null, 'a stale record is never handed over');
  assert.equal(recordIn(stale).calls[0].used, false);
  assert.equal(freshRecords(root, Date.now()).length, 0);
  assert.equal(signature({ questions: [SCOPE] }, 'questions'), signature({ questions: [{ ...SCOPE, options: [{ label: ' narrow ' }, { label: 'WIDE' }] }] }, 'questions'), 'labels trimmed and case-folded');
  assert.notEqual(signature({ questions: [SCOPE] }, 'questions'), signature({ questions: [SCOPE, SCOPE] }, 'questions'));

  const calls = [
    { call: { questions: [yesNo('Keep the cache?')] }, ids: ['cache'], options: [['yes', 'no']] },
    { call: { questions: [yesNo('Keep the logs?')] }, ids: ['logs'], options: [['yes', 'no']] },
    { call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] },
  ];
  const dir = opencodeRun(root, '2026-12-10-set', calls);
  const asked = { questions: [{ ...yesNo('keep?'), options: [{ label: 'yes (recommended)' }, { label: 'no' }] }] };

  assert.equal(handOver({ questions: [{ ...SCOPE, options: [{ label: 'Wide' }] }] }, { root, shape: 'questions' }), null, 'other labels are another question');
  assert.deepEqual(handOver(asked, { root, shape: 'questions' }), calls[0].call);
  assert.deepEqual(recordIn(dir).calls.map(entry => entry.used), [true, false, false]);
  assert.deepEqual(handOver(asked, { root, shape: 'questions' }), calls[1].call, 'the next unused call of the same signature');
  assert.equal(handOver(asked, { root, shape: 'questions' }), null, 'each call once');
  assert.deepEqual(fs.readdirSync(dir).filter(file => file.endsWith('.tmp')), [], 'written through a temporary file and a rename');
  assert.deepEqual(handOver({ questions: [SCOPE] }, { root, shape: 'questions' }), calls[2].call);
  assert.equal(fs.existsSync(path.join(dir, '.ask.json')), false, 'every call used: the record is retired');
  const used = JSON.parse(fs.readFileSync(path.join(dir, '.ask.used.json'), 'utf8'));
  assert.deepEqual(used.calls.map(entry => entry.used), [true, true, true]);
  assert.deepEqual(used.calls.map(entry => entry.call), calls.map(entry => entry.call));
});

// ---- the answer record ---------------------------------------------------------

// The question tool's results as the spike recorded them on OpenCode 2.5.1.
const answered = (...answers) => ({ tool: 'question', status: 'completed', result: { output: { answers }, content: [{ type: 'text', text: 'User has answered your questions: ...' }], metadata: { answers } } });
const CANCELLED = { tool: 'question', status: 'error', error: { _tag: 'Tool.Error', message: 'This non-interactive run cannot ask the user questions, so the question was cancelled. Continue without an answer; make reasonable assumptions and state them.' } };
const DISMISSED = { type: 'form.cancelled', data: { id: 'frm_1', sessionID: 'ses_1' } };
const noteIn = dir => JSON.parse(fs.readFileSync(path.join(dir, '.ask.result.json'), 'utf8'));

test('the OpenCode reader maps a person\'s answer to person, and a dismissal, a cancellation or no answer to none', () => {
  assert.deepEqual(opencodeAnswers(answered(['Apple'], ['Tea'])), { outcome: 'person', answers: [['Apple'], ['Tea']] });
  assert.deepEqual(opencodeAnswers(answered(['my own typed words'], ['Tea', 'Coffee'])), { outcome: 'person', answers: [['my own typed words'], ['Tea', 'Coffee']] });
  assert.deepEqual(opencodeAnswers({ status: 'completed', result: { metadata: { answers: [['Apple']] } } }), { outcome: 'person', answers: [['Apple']] }, 'metadata alone is read');
  for (const none of [CANCELLED, DISMISSED, answered([], []), answered(), { status: 'completed', result: { content: [{ type: 'text', text: 'Unanswered' }] } }, { status: 'error', error: { _tag: 'Tool.Error', message: 'The user dismissed this question' } }, null, 'text']) {
    assert.deepEqual(opencodeAnswers(none), { outcome: 'none', answers: null }, JSON.stringify(none));
  }
});

test('merged notes: two calls answered give one person note covering both; call 1 dismissed and call 2 answered give none', t => {
  const set = [
    { call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] },
    { call: { questions: [EXTRAS, yesNo('Keep the logs?')] }, ids: ['extras', 'logs'], options: [['alpha', 'beta'], ['yes', 'no']] },
  ];
  const root = project(t);
  const dir = opencodeRun(root, '2026-12-10-merge', set);
  const other = opencodeRun(root, '2026-12-10-other', [{ call: { questions: [yesNo('Unrelated?')] }, ids: ['x'], options: [['yes', 'no']] }]);
  assert.deepEqual(tiedRuns(root, set[1].call, Date.now(), { shape: 'questions' }).map(run => [run.dir, run.index]), [[dir, 1]], 'tied by question text');

  assert.deepEqual(recordOpencodeAnswer({ root, call: set[0].call, result: answered(['Wide']) }), [dir]);
  assert.deepEqual([noteIn(dir).outcome, noteIn(dir).answers], ['none', undefined], 'call 1 answered, call 2 never asked: none');
  recordOpencodeAnswer({ root, call: set[1].call, result: answered(['Beta', 'my own'], ['Yes (Recommended)']) });
  const note = noteIn(dir);
  assert.equal(note.outcome, 'person');
  assert.deepEqual(note.questions, ['scope', 'extras', 'logs']);
  assert.deepEqual(note.answers, { scope: 'wide', extras: 'beta, my own', logs: 'yes' });
  assert.deepEqual(note.typed, ['extras']);
  assert.equal('host' in note || note.outcome === 'host', false);
  assert.equal(fs.existsSync(path.join(other, '.ask.result.json')), false, 'another run is left alone');

  const again = project(t);
  const second = opencodeRun(again, '2026-12-10-merge', set);
  recordOpencodeAnswer({ root: again, call: set[0].call, result: DISMISSED });
  recordOpencodeAnswer({ root: again, call: set[1].call, result: answered(['Alpha'], ['No']) });
  assert.equal(noteIn(second).outcome, 'none', 'a call whose latest part is a dismissal makes the note none');
  assert.deepEqual(noteIn(second).questions, ['scope', 'extras', 'logs']);
  assert.equal(noteIn(second).answers, undefined);
  assert.deepEqual(mergeNote(null, { call: 0, outcome: 'none', questions: ['a'] }, 'r', '2026-12-11T00:00:00.000Z').outcome, 'none');
  const page = { call: 0, outcome: 'person', questions: ['a'], answers: { a: 'x' }, typed: [] };
  assert.equal(mergeNote(null, page, 'r', '2026-12-11T00:00:00.000Z').outcome, 'person', 'a record of one call: its person\'s part is enough');
  assert.equal(mergeNote(null, page, 'r', '2026-12-11T00:00:00.000Z', 2).outcome, 'none', 'one call of two answered: none');
});

test('a call dismissed then answered when asked again gives person; More details then Approve on one gate gives approve', t => {
  const root = project(t);
  const set = [
    { call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] },
    { call: { questions: [EXTRAS] }, ids: ['extras'], options: [['alpha', 'beta']] },
  ];
  const dir = opencodeRun(root, '2026-12-10-again', set);
  recordOpencodeAnswer({ root, call: set[0].call, result: CANCELLED });
  recordOpencodeAnswer({ root, call: set[1].call, result: answered(['Alpha']) });
  assert.equal(noteIn(dir).outcome, 'none');
  recordOpencodeAnswer({ root, call: set[0].call, result: answered(['Narrow']) });
  assert.equal(noteIn(dir).outcome, 'person', 'the dismissed call\'s part is replaced');
  assert.deepEqual(noteIn(dir).answers, { scope: 'narrow', extras: 'alpha' });

  const gateRoot = project(t);
  const gate = { questions: [{ question: 'Approve the specification?', header: 'Spec', options: [{ label: 'Approve (Recommended)', description: 'go on' }, { label: 'Revise', description: 'change it' }, { label: 'More details', description: 'explain' }], multiple: false }] };
  const gateDir = opencodeRun(gateRoot, '2026-12-10-gate', [{ call: gate, ids: ['decision'], options: [['approve', 'revise', 'more-details']] }]);
  assert.deepEqual(handOver({ questions: [{ ...gate.questions[0], question: 'Approve?' }] }, { root: gateRoot, shape: 'questions' }), gate);
  assert.equal(fs.existsSync(path.join(gateDir, '.ask.used.json')), true);
  recordOpencodeAnswer({ root: gateRoot, call: gate, result: answered(['More details']) });
  assert.deepEqual([noteIn(gateDir).outcome, noteIn(gateDir).answers], ['person', 'more-details']);
  recordOpencodeAnswer({ root: gateRoot, call: gate, result: answered(['Approve (Recommended)']) });
  const note = noteIn(gateDir);
  assert.deepEqual([note.outcome, note.questions, note.answers, note.typed], ['person', ['decision'], 'approve', undefined]);
});

// A question the engine did not print is tied to the run by its activity
// alone: its outcome is recorded, but the questions an earlier set note
// recorded stay, so the run's refusal still names what was asked.
test('an untied OpenCode answer records its outcome and keeps the questions of the run\'s set note', t => {
  const set = [
    { call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] },
    { call: { questions: [EXTRAS, yesNo('Keep the logs?')] }, ids: ['extras', 'logs'], options: [['alpha', 'beta'], ['yes', 'no']] },
  ];
  const root = project(t);
  const dir = opencodeRun(root, '2026-12-13-untied', set);
  recordOpencodeAnswer({ root, call: set[0].call, result: answered(['Wide']) });
  recordOpencodeAnswer({ root, call: set[1].call, result: answered(['Beta'], ['No']) });
  assert.deepEqual(noteIn(dir).questions, ['scope', 'extras', 'logs']);
  const untied = { questions: [yesNo('A question the engine never printed?')] };
  assert.deepEqual(recordOpencodeAnswer({ root, call: untied, result: DISMISSED }), [dir], 'tied by the run\'s activity');
  const note = noteIn(dir);
  assert.equal(note.outcome, 'none', 'the untied call\'s outcome is recorded');
  assert.deepEqual(note.questions, ['scope', 'extras', 'logs'], 'the set note\'s questions are kept');
});

test('an untied OpenCode answer a person gave lists no question, so it answers no checkpoint', async t => {
  // The reader judges a note only on a host whose hook leaves one.
  const { answerCovered, answerEvidence } = await import(pathToFileURL(path.join(hostTree('opencode'), 'skills/workflow-engine/scripts/lib/state.mjs')).href);
  const root = project(t);
  const gate = { questions: [yesNo('Approve the specification?')] };
  const dir = opencodeRun(root, '2026-12-13-untied-person', [{ call: gate, ids: ['decision'], options: [['approve', 'revise']] }]);
  const covered = () => ['checkpoint', 'send-back'].map(kind => answerCovered(answerEvidence(dir, {}), { kind, option: 'approve' }));
  recordOpencodeAnswer({ root, call: gate, result: answered(['Yes (Recommended)']) });
  assert.deepEqual([noteIn(dir).questions, covered()], [['decision'], [true, true]], 'the gate\'s own answer covers it');

  const untied = { questions: [yesNo('A question the engine never printed?')] };
  assert.deepEqual(recordOpencodeAnswer({ root, call: untied, result: answered(['No']) }), [dir]);
  assert.deepEqual(Object.keys(noteIn(dir)), ['outcome', 'at', 'questions'], 'nothing else is carried over');
  assert.deepEqual([noteIn(dir).outcome, noteIn(dir).questions], ['person', []]);
  assert.deepEqual(covered(), [false, false]);
});

test('an untied OpenCode dismissal keeps each tied run\'s own questions, and an empty list where there are none', t => {
  const untied = { questions: [yesNo('A question the engine never printed?')] };
  const dismiss = root => recordOpencodeAnswer({ root, call: untied, result: DISMISSED });
  for (const [name, before] of [['no note', null], ['unreadable note', '{'], ['note without a list', '{"outcome":"none","questions":"decision"}']]) {
    const root = project(t);
    const dir = opencodeRun(root, '2026-12-13-empty', []);
    if (before !== null) fs.writeFileSync(path.join(dir, '.ask.result.json'), before);
    assert.deepEqual(dismiss(root), [dir], name);
    assert.deepEqual([noteIn(dir).outcome, noteIn(dir).questions], ['none', []], name);
  }

  const root = project(t);
  const fresh = opencodeRun(root, '2026-12-13-fresh', []);
  const older = opencodeRun(root, '2026-12-13-older', [], { ageMs: 11 * 60 * 1000 });
  fs.writeFileSync(path.join(fresh, '.ask.result.json'), JSON.stringify({ outcome: 'none', questions: ['scope'] }));
  fs.writeFileSync(path.join(older, '.ask.result.json'), JSON.stringify({ outcome: 'person', questions: ['decision'], answers: 'approve' }));
  assert.deepEqual(dismiss(root).sort(), [fresh, older].sort());
  assert.deepEqual([noteIn(fresh).questions, noteIn(older).questions], [['scope'], ['decision']]);
  assert.deepEqual(Object.keys(noteIn(older)), ['outcome', 'at', 'questions']);
});

test('a tied OpenCode answer after an untied dismissal starts its merge afresh', t => {
  const set = [
    { call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] },
    { call: { questions: [EXTRAS] }, ids: ['extras'], options: [['alpha', 'beta']] },
  ];
  const root = project(t);
  const dir = opencodeRun(root, '2026-12-13-afresh', set);
  recordOpencodeAnswer({ root, call: set[0].call, result: answered(['Wide']) });
  recordOpencodeAnswer({ root, call: { questions: [yesNo('A question the engine never printed?')] }, result: DISMISSED });
  assert.deepEqual([noteIn(dir).questions, noteIn(dir).parts, noteIn(dir).record], [['scope'], undefined, undefined]);
  recordOpencodeAnswer({ root, call: set[1].call, result: answered(['Alpha']) });
  const note = noteIn(dir);
  assert.deepEqual([note.outcome, note.questions, note.parts.length], ['none', ['extras'], 1], 'the first page\'s part is not carried over');
});

test('each hook runs its stdin entry only as the main module, also from a path holding a space', t => {
  const root = project(t);
  const link = path.join(root, 'linked hook.mjs');
  fs.symlinkSync(path.join(HOOKS, 'skill-invocation-reminder.mjs'), link);
  const url = pathToFileURL(path.join(HOOKS, 'skill-invocation-reminder.mjs')).href;
  assert.equal(isMainModule(url, link), true, 'a link to the module is the module');
  assert.equal(isMainModule(url, path.join(HOOKS, 'post-compact-reminder.mjs')), false);
  assert.equal(isMainModule(url, undefined), false);
  assert.equal(isMainModule(url, '/$bunfs/root/opencode'), false, 'a path that is not there is not the module');
  const ran = spawnSync(process.execPath, [link], { input: '{}', encoding: 'utf8' });
  assert.equal(JSON.parse(ran.stdout).hookSpecificOutput.additionalContext, sessionRules(PLUGIN), 'started through the link, the entry runs');

  // Imported, no hook reads stdin or prints: the import below would wait on
  // stdin or write to stdout if an entry ran.
  const importer = path.join(root, 'import all.mjs');
  const names = ['block-destructive-commands', 'skill-invocation-reminder', 'post-compact-reminder', 'hand-over-question', 'record-question-outcome'];
  fs.writeFileSync(importer, names.map(name => `await import(${JSON.stringify(pathToFileURL(path.join(HOOKS, `${name}.mjs`)).href)});`).join('\n'));
  const imported = spawnSync(process.execPath, [importer], { input: 'not json', encoding: 'utf8', timeout: 20_000 });
  assert.deepEqual([imported.status, imported.stdout, imported.stderr], [0, '', '']);
});
