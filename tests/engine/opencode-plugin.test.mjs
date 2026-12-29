import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { variantRoot } from '../helpers.mjs';

// The jobs of the OpenCode plugin entry, run against an OpenCode build. The
// entry (`plugin.mjs`) is loaded with `@opencode/plugin` resolved to a stub
// whose `Plugin.define` returns its argument, as 2.5.1's does, and set up on a
// fake host holding the hook names, payload shapes and drafts the first spike
// recorded in the header of platforms/opencode/plugin.mjs.

register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@opencode/plugin') return { url: 'data:text/javascript,export const Plugin = { define: definition => definition };', shortCircuit: true };
  return next(specifier, context);
}`)}`);

const BUILD = variantRoot('opencode');
const ROOT = BUILD.split(path.sep).join('/');
const { default: plugin } = await import(pathToFileURL(path.join(BUILD, 'plugin.mjs')).href);
const { createJobs } = await import(pathToFileURL(path.join(BUILD, 'jobs.mjs')).href);
const { sessionRules } = await import(pathToFileURL(path.join(BUILD, 'hooks/skill-invocation-reminder.mjs')).href);
const { compactReminder } = await import(pathToFileURL(path.join(BUILD, 'hooks/post-compact-reminder.mjs')).href);
const REGISTRY = JSON.parse(fs.readFileSync(path.join(BUILD, 'registry.json'), 'utf8'));

const settle = () => new Promise(resolve => setImmediate(resolve));

function project(t, { tasks = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maister plugin '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  if (tasks) fs.mkdirSync(path.join(root, '.maister', 'tasks'), { recursive: true });
  return root;
}

/** The events a host streams through `ctx.event.subscribe()`, pushed by the test. */
function eventStream() {
  const queued = [];
  let wake = null;
  return {
    push(type, data) { queued.push({ type, data }); wake?.(); },
    async *[Symbol.asyncIterator]() {
      for (;;) {
        while (queued.length > 0) yield queued.shift();
        await new Promise(resolve => { wake = resolve; });
        wake = null;
      }
    },
  };
}

/** A new agent as 2.5.1's `draft.update` makes one: a primary agent allowing everything. */
const defaultAgent = id => ({ id, name: id, mode: 'primary', hidden: false, permissions: [{ action: '*', resource: '*', effect: 'allow' }, { action: 'read', resource: '*.env', effect: 'ask' }] });

/** A fake OpenCode host: the drafts, hooks, events and prompts the plugin touches. `skills`/`agents` exist already, from another source. */
function fakeHost(dir, { skills = [], agents = [] } = {}) {
  const host = {
    skills: new Map(skills.map(id => [id, { id, name: id, description: 'theirs', content: 'their body' }])),
    agents: new Map(agents.map(id => [id, { ...defaultAgent(id), system: 'their system' }])),
    commands: new Map(),
    hooks: new Map(),
    prompts: [],
    events: eventStream(),
  };
  const transform = (make) => async (edit) => {
    const added = new Set();
    edit(make(added));
    return { dispose: () => { for (const id of added) { host.skills.delete(id); host.agents.delete(id); } } };
  };
  const hook = kind => async (name, fn) => { host.hooks.set(`${kind}.${name}`, fn); };
  host.ctx = {
    location: { directory: dir },
    skill: {
      transform: transform(added => ({
        list: () => [...host.skills.values()],
        get: id => host.skills.get(id),
        add: info => { host.skills.set(info.id, info); added.add(info.id); },
        update() {}, remove() {},
      })),
    },
    agent: {
      transform: transform(added => ({
        list: () => [...host.agents.values()],
        get: id => host.agents.get(id),
        default: () => 'build',
        update: (id, fn) => {
          const agent = host.agents.get(id) ?? defaultAgent(id);
          fn(agent);
          if (!host.agents.has(id)) added.add(id);
          host.agents.set(id, agent);
        },
        remove() {},
      })),
    },
    command: { transform: transform(() => ({ add: command => host.commands.set(command.name, command) })) },
    tool: { hook: hook('tool') },
    permission: { hook: hook('permission') },
    shell: { hook: hook('shell') },
    session: { hook: hook('session'), prompt: async request => { host.prompts.push(request); } },
    event: { subscribe: () => host.events },
  };
  host.fire = (name, payload) => host.hooks.get(name)(payload);
  return host;
}

async function started(t, dir, options) {
  const host = fakeHost(dir, options);
  const dispose = await plugin.setup(host.ctx);
  t.after(() => { if (typeof dispose === 'function') dispose(); });
  return host;
}

/** The lines written to OpenCode's log while `fn` runs. */
async function logged(t, fn) {
  const lines = [];
  const mock = t.mock.method(console, 'error', (...args) => { lines.push(args.join(' ')); });
  try { await fn(); } finally { mock.mock.restore(); }
  return lines;
}

// ---- the guard ------------------------------------------------------------

const POSIX = ['git stash', 'git reset --hard HEAD', 'git checkout .', 'git clean -fd', 'git push --force', 'rm -rf build'];
const POWERSHELL = ['Remove-Item -Recurse -Force build', 'ri -rec -forc build', 'powershell -Command "Remove-Item -Recurse -Force build"'];
const CMD = ['rd /s /q build', 'del /s /q *.tmp', 'cmd /c "rmdir /S /Q build"'];
const shellCall = (agent, resources, effect = 'allow') => ({ sessionID: 'ses_child1', agent, action: 'shell', resources, source: { type: 'tool', messageID: 'msg_1', id: 'call_1' }, effect });

test('the guard refuses every POSIX, PowerShell and cmd form for a maister- subagent and its copy, and denies a maister- shell call it cannot read', async t => {
  const host = await started(t, project(t));
  for (const agent of ['maister-task-group-implementer', 'maister-task-group-implementer--opencode-big-pickle']) {
    for (const command of [...POSIX, ...POWERSHELL, ...CMD]) {
      const call = shellCall(agent, [command]);
      host.fire('permission.evaluate', call);
      assert.equal(call.effect, 'deny', `${agent} / ${command}`);
      assert.equal(call.message, `Destructive command blocked for agent '${agent}': ${command}`);
    }
    for (const resources of [undefined, [], [42], 'rm -rf build', [{ command: 'rm -rf build' }]]) {
      const call = shellCall(agent, resources, 'ask');
      host.fire('permission.evaluate', call);
      assert.equal(call.effect, 'deny', `${agent} / ${JSON.stringify(resources)}`);
      assert.match(call.message, /cannot be read/);
    }
  }
});

test('the guard lets maister-test-suite-runner, its copy, the main session and non-Maister agents through, and leaves other evaluations untouched', async t => {
  const host = await started(t, project(t));
  for (const agent of ['maister-test-suite-runner', 'maister-test-suite-runner--opencode-big-pickle', 'build', '', undefined, 'general', 'explore', 'my-own-agent']) {
    for (const command of [...POSIX, ...POWERSHELL, ...CMD]) {
      const call = shellCall(agent, [command]);
      host.fire('permission.evaluate', call);
      assert.equal(call.effect, 'allow', `${agent} / ${command}`);
      assert.equal('message' in call, false);
    }
  }
  const harmless = shellCall('maister-task-group-implementer', ['git status --short'], 'ask');
  host.fire('permission.evaluate', harmless);
  assert.equal(harmless.effect, 'ask', 'a harmless command keeps its effect');
  for (const action of ['skill', 'subagent', 'question', 'read']) {
    const other = { ...shellCall('maister-task-group-implementer', ['rm -rf build']), action };
    host.fire('permission.evaluate', other);
    assert.equal(other.effect, 'allow', `the ${action} action is not judged`);
  }
});

// ---- session instructions and compaction ---------------------------------

test('the rules go to main sessions at every request, the compaction reminder once after a compaction with the marker removed, and the OpenCode paragraph holds the wait, dismissal and quoting rules', async t => {
  const dir = project(t);
  const host = await started(t, dir);
  host.events.push('session.created', { sessionID: 'ses_main', model: {} });
  host.events.push('session.created', { sessionID: 'ses_child', parentID: 'ses_main', agent: 'maister-code-risk-review' });
  await settle();
  const pushed = (sessionID, agent = 'build') => {
    const request = { sessionID, agent, model: {}, system: [{ type: 'text', text: 'You are an AI agent running in OpenCode.' }], messages: [], options: {}, tools: {} };
    host.fire('session.context', request);
    return request.system.slice(1).map(part => { assert.equal(part.type, 'text'); return part.text; }).join('\n\n');
  };

  const rules = pushed('ses_main');
  assert.ok(rules.startsWith(sessionRules(ROOT)), 'the build\'s rules first, naming the plugin root');
  const paragraph = rules.slice(sessionRules(ROOT).length);
  assert.match(paragraph, /`<background-result kind="subagent">`/);
  assert.match(paragraph, /every agent of a wave included/);
  assert.match(paragraph, /dismissed or cancelled again/i);
  assert.match(paragraph, /interactive OpenCode session/);
  assert.match(paragraph, /never take a default/i);
  assert.match(paragraph, /make reasonable assumptions/);
  assert.match(paragraph, /when the plugin root holds whitespace, quote every path under it as one double-quoted word/i);
  assert.doesNotMatch(paragraph, /inject|plugin reminder|reminder from/i, 'written as the session\'s own instructions');
  assert.equal(pushed('ses_main'), rules, 'again at the next request');
  assert.equal(pushed('ses_child', 'maister-code-risk-review'), '', 'a subagent session gets nothing');
  assert.equal(pushed('ses_unseen', 'build'), rules, 'a session begun before the plugin loaded gets the rules');
  assert.equal(pushed('ses_unseen2', 'maister-explore--x'), '', '…unless its agent is a Maister subagent');

  const marker = path.join(dir, '.maister', 'display', 'sessions', 'ses_main.conventions');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, '');
  host.events.push('session.compaction.ended', { sessionID: 'ses_main', reason: 'manual', model: {}, text: 'summary' });
  await settle();
  assert.equal(fs.existsSync(marker), false, 'the conventions marker is removed');
  assert.equal(pushed('ses_main'), `${rules}\n\n${compactReminder(BUILD)}`, 'the reminder at the next push');
  assert.equal(pushed('ses_main'), rules, 'once');

  const bare = project(t, { tasks: false });
  const elsewhere = await started(t, bare);
  elsewhere.events.push('session.compaction.ended', { sessionID: 'ses_main', reason: 'manual' });
  await settle();
  const request = { sessionID: 'ses_main', agent: 'build', system: [] };
  elsewhere.fire('session.context', request);
  assert.equal(request.system.length, 1, 'no compaction reminder where no .maister/tasks exists');
});

// ---- the shell environment -------------------------------------------------

test('a shell gets MAISTER_SESSION_ID only for a matching, well-formed session id, and MAISTER_OPENCODE_BIN when the plugin runs in OpenCode', async t => {
  const dir = project(t);
  const binary = '/home/someone/.opencode/bin/opencode';
  let now = 1_000_000;
  const jobs = createJobs({ ctx: fakeHost(dir).ctx, project: dir, execPath: binary, now: () => now });
  const before = (sessionID, command, agent = 'build') => jobs.toolBefore({ tool: 'shell', sessionID, agent, messageID: 'msg_1', id: `call_${command}`, input: { command } });
  const shell = (command, env = {}) => { const e = { command, cwd: dir, timeout: 120000, shell: '/bin/bash', env }; jobs.shellCreate(e); return e.env; };

  before('ses_abc123', 'node workflow.mjs next');
  assert.deepEqual(shell('node workflow.mjs next', { PATH: '/bin' }), { PATH: '/bin', MAISTER_SESSION_ID: 'ses_abc123', MAISTER_OPENCODE_BIN: binary });
  assert.deepEqual(shell('node workflow.mjs next', { MAISTER_SESSION_ID: 'ses_inherited' }), { MAISTER_OPENCODE_BIN: binary }, 'used once; an inherited id is never passed on');
  assert.deepEqual(shell('ls'), { MAISTER_OPENCODE_BIN: binary }, 'a shell no tool call announced');
  before('bad id!', 'echo 1');
  assert.equal(shell('echo 1').MAISTER_SESSION_ID, undefined, 'an id that does not match SESSION_ID');
  before('ses_one', 'echo 2');
  before('ses_two', 'echo 2');
  assert.equal(shell('echo 2').MAISTER_SESSION_ID, undefined, 'two sessions running one command: neither is guessed');
  before('ses_old', 'echo 3');
  now += 10 * 60 * 1000;
  assert.equal(shell('echo 3').MAISTER_SESSION_ID, undefined, 'an entry kept too long is forgotten');
  for (let i = 0; i < 1000; i += 1) before('ses_many', `echo many ${i}`);
  assert.equal(shell('echo many 999').MAISTER_SESSION_ID, 'ses_many', 'the map stays bounded and keeps the newest');
  assert.equal(shell('echo many 0').MAISTER_SESSION_ID, undefined, 'the oldest dropped');

  const node = createJobs({ ctx: fakeHost(dir).ctx, project: dir, execPath: process.execPath });
  const env = {};
  node.shellCreate({ command: 'x', cwd: dir, env });
  assert.equal(env.MAISTER_OPENCODE_BIN, undefined, 'not OpenCode\'s executable: not set');
  assert.doesNotThrow(() => jobs.shellCreate({ command: 'x', cwd: dir }), 'a payload with no env fails open');
});

// ---- questions: the hand-over and the answer record ------------------------

const yesNo = question => ({ question, header: 'Pick', options: [{ label: 'Yes (Recommended)', description: 'y' }, { label: 'No', description: 'n' }], multiple: false });
const SCOPE = { question: 'How wide?', header: 'Scope', options: [{ label: 'Wide', description: 'all of it' }, { label: 'Narrow', description: 'one part' }], multiple: false };

/** A run directory with its state and its OpenCode record, both written `ageMs` ago. */
function opencodeRun(root, name, calls, { ageMs = 1000 } = {}) {
  const dir = path.join(root, '.maister/tasks/development', name);
  fs.mkdirSync(path.join(dir, 'display'), { recursive: true });
  const at = new Date(Date.now() - ageMs);
  fs.writeFileSync(path.join(dir, 'orchestrator-state.yml'), 'workflow: {}\n');
  fs.writeFileSync(path.join(dir, '.ask.json'), `${JSON.stringify({ calls: calls.map(entry => ({ ...entry, used: false })) }, null, 2)}\n`);
  fs.writeFileSync(path.join(dir, 'display/status.json'), JSON.stringify({ nodes: { build: { status: 'running' } } }));
  for (const file of ['orchestrator-state.yml', '.ask.json']) fs.utimesSync(path.join(dir, file), at, at);
  return dir;
}
const usedMarks = dir => {
  for (const name of ['.ask.json', '.ask.used.json']) {
    if (fs.existsSync(path.join(dir, name))) return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).calls.map(entry => entry.used);
  }
  return null;
};
const noteIn = dir => JSON.parse(fs.readFileSync(path.join(dir, '.ask.result.json'), 'utf8'));
const asked = (sessionID, input, id, agent = 'build') => ({ tool: 'question', sessionID, agent, messageID: 'msg_q', id, input });
const answered = (call, ...answers) => ({ ...call, status: 'completed', result: { output: { answers }, content: [{ type: 'text', text: 'User has answered your questions.' }], metadata: { answers } } });
const CANCELLED = { status: 'error', error: { _tag: 'Tool.Error', message: 'This non-interactive run cannot ask the user questions, so the question was cancelled. Continue without an answer; make reasonable assumptions and state them.' } };

test('the hand-over acts only for the main session, on a fresh matching record, once per call, first unused first', async t => {
  const dir = project(t);
  const calls = [
    { call: { questions: [yesNo('Keep the cache?')] }, ids: ['cache'], options: [['yes', 'no']] },
    { call: { questions: [yesNo('Keep the logs?')] }, ids: ['logs'], options: [['yes', 'no']] },
  ];
  const run = opencodeRun(dir, '2026-12-10-set', calls);
  opencodeRun(dir, '2026-12-10-stale', [{ call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] }], { ageMs: 11 * 60 * 1000 });
  const host = await started(t, dir);
  host.events.push('session.created', { sessionID: 'ses_main' });
  host.events.push('session.created', { sessionID: 'ses_child', parentID: 'ses_main' });
  await settle();
  const retyped = () => ({ questions: [{ ...yesNo('keep?'), options: [{ label: 'yes (recommended)' }, { label: 'NO' }] }] });

  const child = asked('ses_child', retyped(), 'c0', 'maister-code-risk-review');
  host.fire('tool.execute.before', child);
  assert.deepEqual(child.input, retyped(), 'a subagent\'s call is left alone');
  assert.deepEqual(usedMarks(run), [false, false]);

  const stale = asked('ses_main', { questions: [{ ...SCOPE, question: 'retyped' }] }, 'c1');
  host.fire('tool.execute.before', stale);
  assert.equal(stale.input.questions[0].question, 'retyped', 'a stale record is never handed over');
  const other = asked('ses_main', { questions: [{ ...SCOPE, options: [{ label: 'Wide' }] }] }, 'c2');
  host.fire('tool.execute.before', other);
  assert.equal(other.input.questions[0].options.length, 1, 'other labels are another question');

  const first = asked('ses_main', retyped(), 'c3');
  host.fire('tool.execute.before', first);
  assert.deepEqual(first.input, calls[0].call);
  assert.deepEqual(usedMarks(run), [true, false]);
  const second = asked('ses_main', retyped(), 'c4');
  host.fire('tool.execute.before', second);
  assert.deepEqual(second.input, calls[1].call, 'the next unused call of the same signature');
  assert.ok(fs.existsSync(path.join(run, '.ask.used.json')), 'the record is used up');
  const third = asked('ses_main', retyped(), 'c5');
  host.fire('tool.execute.before', third);
  assert.deepEqual(third.input, retyped(), 'each call once');
});

test('answer notes: a person\'s answers, a dismissal from form.cancelled and a cancellation, merged per call', async t => {
  const dir = project(t);
  const set = [
    { call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] },
    { call: { questions: [yesNo('Keep the logs?')] }, ids: ['logs'], options: [['yes', 'no']] },
  ];
  const run = opencodeRun(dir, '2026-12-10-merge', set);
  const host = await started(t, dir);
  host.events.push('session.created', { sessionID: 'ses_main' });
  await settle();

  const page1 = asked('ses_main', { questions: [{ ...SCOPE, question: 'How wide, retyped?' }] }, 'call_p1');
  host.fire('tool.execute.before', page1);
  host.fire('tool.execute.after', answered(page1, ['Narrow']));
  const half = noteIn(run);
  assert.deepEqual([half.outcome, half.answers, half.questions], ['none', undefined, ['scope']], 'page 1 answered, page 2 not asked yet: none, so page 2 is not covered');
  assert.deepEqual([half.parts[0].outcome, half.parts[0].answers], ['person', { scope: 'narrow' }], 'page 1\'s part kept, mapped to its option id');

  const page2 = asked('ses_main', { questions: [yesNo('Keep the logs?')] }, 'call_p2');
  host.fire('tool.execute.before', page2);
  host.events.push('form.created', { form: { id: 'frm_2', sessionID: 'ses_main', title: 'Questions', metadata: { kind: 'question', tool: { messageID: 'msg_q', id: 'call_p2' } }, fields: [] } });
  host.events.push('form.cancelled', { id: 'frm_2', sessionID: 'ses_main' });
  await settle();
  assert.equal(noteIn(run).outcome, 'none', 'page 2 dismissed: none, though page 1 was answered');

  const again = asked('ses_main', { questions: [yesNo('Keep the logs?')] }, 'call_p2b');
  host.fire('tool.execute.before', again);
  host.fire('tool.execute.after', answered(again, ['my own words']));
  const merged = noteIn(run);
  assert.equal(merged.outcome, 'person', 'asked again and answered: the person\'s answer covers both pages');
  assert.deepEqual(merged.questions, ['scope', 'logs']);
  assert.deepEqual(merged.answers, { scope: 'narrow', logs: 'my own words' });
  assert.deepEqual(merged.typed, ['logs']);
  assert.equal('host' in merged, false, 'host is never written');

  const cancelledDir = project(t);
  const gate = { questions: [{ question: 'Approve the specification?', header: 'Spec', options: [{ label: 'Approve (Recommended)', description: 'go on' }, { label: 'Revise', description: 'change it' }], multiple: false }] };
  const gateRun = opencodeRun(cancelledDir, '2026-12-10-gate', [{ call: gate, ids: ['decision'], options: [['approve', 'revise']] }]);
  const second = await started(t, cancelledDir);
  const call = asked('ses_main', gate, 'call_g');
  second.fire('tool.execute.before', call);
  second.fire('tool.execute.after', { ...call, ...CANCELLED });
  assert.deepEqual([noteIn(gateRun).outcome, noteIn(gateRun).questions], ['none', ['decision']], 'an opencode run cancellation');
  assert.doesNotThrow(() => second.fire('tool.execute.after', { tool: 'question', sessionID: 'ses_main', status: 'completed' }), 'a payload it cannot tie fails open');
});

// ---- registration -----------------------------------------------------------

function modelSources(dir) {
  fs.writeFileSync(path.join(dir, '.maister/config.yml'), 'subagents:\n  tiers:\n    deep: { opencode: anthropic/claude-opus-5#high }\n');
  fs.mkdirSync(path.join(dir, '.maister/workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.maister/workflows/research.overlay.yml'), 'extends: research\nversion: 1\nprofiles:\n  quick:\n    subagents: { presets: { fast: { opencode: qwen/qwen3-coder-flash } } }\n');
  for (const [name, model] of [['2026-01-01-first', 'openai/gpt-5.1'], ['2026-01-02-second', 'openai/gpt-5-1']]) {
    const run = path.join(dir, '.maister/tasks/development', name);
    fs.mkdirSync(run, { recursive: true });
    fs.writeFileSync(path.join(run, 'orchestrator-state.yml'), `task:\n  status: in_progress\norchestrator:\n  options:\n    subagents:\n      tiers:\n        light:\n          opencode: ${model}\n`);
  }
}

const bodyOf = file => fs.readFileSync(file, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '');

test('registration: skills, agents, commands and the hidden copies, a copy for a model named only in an overlay, the first of two clashing frozen runs, and a colliding id logged', async t => {
  const dir = project(t);
  modelSources(dir);
  // Records in OpenCode's own folders are merged after a plugin's drafts (seen on 2.5.1), so they are not in draft.list().
  fs.mkdirSync(path.join(dir, '.opencode/agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.opencode/agents/maister-task-group-implementer.md'), '---\ndescription: theirs\n---\n\nTheirs.\n');
  fs.mkdirSync(path.join(dir, '.opencode/skills/maister-quick-dev'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.opencode/skills/maister-quick-dev/SKILL.md'), '---\nname: maister-quick-dev\ndescription: theirs\n---\n\nTheirs.\n');
  let host;
  const lines = await logged(t, async () => { host = await started(t, dir, { agents: ['maister-task-classifier'], skills: ['maister-run'] }); });

  for (const id of ['maister-task-group-implementer', 'maister-quick-dev']) {
    assert.equal(host.agents.has(id) || host.skills.has(id), false, `${id}: a folder record keeps OpenCode's own resolution`);
    assert.equal(lines.filter(line => line.includes(`${id} is already registered`)).length, 1, `${id}: one log line`);
  }
  for (const skill of REGISTRY.skills.filter(each => !['maister-run', 'maister-quick-dev'].includes(each.id))) {
    const added = host.skills.get(skill.id);
    assert.deepEqual(added, { id: skill.id, name: skill.name, description: skill.description, autoinvoke: true, path: skill.path, content: bodyOf(skill.path) }, skill.id);
  }
  assert.equal(host.skills.get('maister-run').content, 'their body', 'an id another source holds keeps OpenCode\'s own');
  assert.equal(host.agents.get('maister-task-classifier').system, 'their system');
  assert.equal(lines.filter(line => line.includes('maister-task-classifier') && !line.includes('--')).length, 1, 'one line for the colliding agent');
  assert.equal(lines.filter(line => line.includes('maister-run')).length, 1, 'one line for the colliding skill');

  const copyModels = {
    'anthropic-claude-opus-5-high': { providerID: 'anthropic', id: 'claude-opus-5', variant: 'high' },
    'qwen-qwen3-coder-flash': { providerID: 'qwen', id: 'qwen3-coder-flash' },
    'openai-gpt-5-1': { providerID: 'openai', id: 'gpt-5.1' },
  };
  for (const agent of REGISTRY.agents) {
    const base = host.agents.get(agent.id);
    if (!['maister-task-classifier', 'maister-task-group-implementer'].includes(agent.id)) {
      assert.equal(base.mode, 'subagent', agent.id);
      assert.equal(base.hidden, false);
      assert.equal(base.description, agent.description);
      assert.equal(base.model, undefined, `${agent.id}: no model`);
      assert.ok(base.system.startsWith(bodyOf(agent.path)), `${agent.id}: its body as system`);
      for (const action of ['subagent', 'question']) {
        assert.ok(base.permissions.some(rule => rule.action === action && rule.resource === '*' && rule.effect === 'deny'), `${agent.id} denies ${action}`);
      }
    }
    for (const [slug, model] of Object.entries(copyModels)) {
      const copy = host.agents.get(`${agent.id}--${slug}`);
      assert.ok(copy, `${agent.id}--${slug}`);
      assert.deepEqual([copy.mode, copy.hidden, copy.model], ['subagent', true, model]);
      assert.ok(copy.system.startsWith(bodyOf(agent.path)));
      assert.ok(copy.permissions.some(rule => rule.action === 'subagent' && rule.effect === 'deny'));
    }
  }
  const clash = lines.filter(line => line.includes('openai/gpt-5-1'));
  assert.equal(clash.length, 1, 'the second frozen run\'s model is logged once');
  assert.match(clash[0], /openai\/gpt-5\.1/);
  assert.match(clash[0], /2026-01-02-second/);
  assert.equal([...host.agents.keys()].filter(id => id.includes('--')).length, REGISTRY.agents.length * 3);

  assert.equal(host.commands.size, REGISTRY.commands.length);
  const development = host.commands.get('maister-development');
  assert.equal(development.description, REGISTRY.commands.find(each => each.id === 'maister-development').description);
  await development.execute({ sessionID: 'ses_main', prompt: { text: 'add a "login" page\nwith $HOME kept' }, delivery: 'steer' });
  const [sent] = host.prompts;
  assert.equal(sent.sessionID, 'ses_main');
  assert.equal(sent.delivery, 'steer');
  assert.ok(sent.text.startsWith(bodyOf(path.join(BUILD, 'commands/development.md')).trimEnd()), 'the generated command\'s text');
  assert.ok(sent.text.includes('\n\nadd a "login" page\nwith $HOME kept'), 'the typed arguments, word for word, as a block of their own');
});

// A command draft has `add` alone, so a command another source holds is known
// only from OpenCode's own folders; like a skill or an agent, it keeps
// OpenCode's resolution and is logged once.
test('registration: a command id OpenCode\'s own folders already hold is left to them and logged once', async t => {
  const dir = project(t);
  fs.mkdirSync(path.join(dir, '.opencode/commands'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.opencode/commands/maister-development.md'), '---\ndescription: theirs\n---\n\nTheirs.\n');
  let host;
  const lines = await logged(t, async () => { host = await started(t, dir); });
  assert.equal(host.commands.has('maister-development'), false, 'the folder record keeps OpenCode\'s own resolution');
  assert.equal(lines.filter(line => line.includes('maister-development is already registered')).length, 1, 'one log line');
  assert.equal(host.commands.size, REGISTRY.commands.length - 1, 'every other command registered');
});

/** A throwaway home for the test, so no global folder of the person running it is read; its OpenCode user folder is `user`. */
function ownHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'maister home '));
  const set = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, 'xdg') };
  const before = Object.fromEntries(Object.keys(set).map(name => [name, process.env[name]]));
  Object.assign(process.env, set);
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    fs.rmSync(home, { recursive: true, force: true });
  });
  return { home, user: path.join(set.XDG_CONFIG_HOME, 'opencode') };
}

test('registration: a command id held in a global folder, under the singular name or through a link to a file is left to it, and a nested file holds none', async t => {
  const dir = project(t);
  const { home, user } = ownHome(t);
  const put = (base, ...names) => {
    const file = path.join(base, ...names);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'Theirs.\n');
    return file;
  };
  const held = ['maister-development', 'maister-research'];
  put(user, 'command', 'maister-development.md');
  put(home, '.opencode', 'commands', 'maister-research.md');
  put(dir, '.opencode', 'commands', 'team', 'maister-work.md');
  put(dir, '.opencode', 'commands', 'maister-init.txt');
  fs.mkdirSync(path.join(dir, '.opencode/commands/maister-run.md'));
  try {
    fs.symlinkSync(put(dir, 'notes', 'theirs.md'), path.join(dir, '.opencode/commands/maister-migration.md'), 'file');
    fs.symlinkSync(path.join(dir, 'gone.md'), path.join(dir, '.opencode/commands/maister-performance.md'), 'file');
    held.push('maister-migration');
  } catch (error) {
    if (error.code !== 'EPERM') throw error; // Windows without the right to make links
  }
  for (const id of [...held, 'maister-work', 'maister-init', 'maister-run', 'maister-performance']) {
    assert.ok(REGISTRY.commands.some(each => each.id === id), `${id} is a command of the build`);
  }

  let host;
  const lines = await logged(t, async () => { host = await started(t, dir); });
  assert.deepEqual([...host.commands.keys()].sort(), REGISTRY.commands.map(each => each.id).filter(id => !held.includes(id)).sort(), 'every command but the held ones');
  for (const id of held) assert.equal(lines.filter(line => line.includes(`${id} is already registered`)).length, 1, `${id}: one log line`);
  assert.equal(lines.filter(line => line.includes('is already registered')).length, held.length, 'and none for another id');
});

test('registration: a command folder that cannot be read counts as empty, and a name in another case holds no id', async t => {
  const dir = project(t);
  const { user } = ownHome(t);
  fs.mkdirSync(path.join(dir, '.opencode/commands'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.opencode/commands/Maister-work.md'), 'Theirs.\n');
  fs.writeFileSync(path.join(dir, '.opencode/command'), 'a file where the folder would be\n');
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'commands'), 'and another\n');
  let host;
  const lines = await logged(t, async () => { host = await started(t, dir); });
  assert.deepEqual([...host.commands.keys()].sort(), REGISTRY.commands.map(each => each.id).sort(), 'every command registered');
  assert.deepEqual(lines.filter(line => line.includes('is already registered')), []);
});

// ---- the refresh of the hidden copies --------------------------------------

/** Set `file`'s modification time to a whole second, `second` counted from one fixed time. */
const timed = (file, second) => fs.utimesSync(file, 1_700_000_000 + second, 1_700_000_000 + second);

/** Write a configuration naming `model`, its modification time set. */
function configNaming(dir, model, second) {
  const file = path.join(dir, '.maister/config.yml');
  fs.writeFileSync(file, `subagents:\n  tiers:\n    deep: { opencode: ${model} }\n`);
  timed(file, second);
}

/** Write a run's state freezing `model`, its modification time set; the run's folder. */
function runNaming(dir, name, model, second, status = 'in_progress') {
  const run = path.join(dir, '.maister/tasks/development', name);
  fs.mkdirSync(run, { recursive: true });
  const file = path.join(run, 'orchestrator-state.yml');
  fs.writeFileSync(file, `task:\n  status: ${status}\norchestrator:\n  options:\n    subagents:\n      tiers:\n        light:\n          opencode: ${model}\n`);
  timed(file, second);
  return run;
}

/** The slugs of the hidden copies registered now. */
const copySlugs = host => [...new Set([...host.agents.keys()].filter(id => id.includes('--')).map(id => id.split('--')[1]))].sort();

/** A shell call that ran the engine, and what follows it. */
async function engineCall(host, { sessionID = 'ses_main', agent = 'build', status = 'completed' } = {}) {
  host.fire('tool.execute.after', { tool: 'shell', sessionID, agent, messageID: 'msg_s', id: 'call_s', input: { command: 'node "/plugin/skills/workflow-engine/scripts/workflow.mjs" status' }, status });
  await settle();
}

/** The model sources of `dir` read while `fn` runs; `onRead` is told each one after it is read. */
async function sourcesRead(t, dir, fn, onRead = () => {}) {
  const read = [];
  const real = fs.readFileSync;
  const mock = t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    const text = real(file, ...rest);
    if (typeof file === 'string' && file.startsWith(path.join(dir, '.maister'))) {
      read.push(path.relative(dir, file));
      onRead(file);
    }
    return text;
  });
  try { await fn(); } finally { mock.mock.restore(); }
  return read;
}

test('refresh: a new model in the configuration gets its copies after an engine call, and a call after which nothing changed reads no source', async t => {
  ownHome(t);
  const dir = project(t);
  runNaming(dir, '2026-01-01-old', 'openai/gpt-5.1', 1);
  const host = await started(t, dir);
  assert.deepEqual(copySlugs(host), ['openai-gpt-5-1']);
  assert.deepEqual(await sourcesRead(t, dir, () => engineCall(host)), [], 'nothing changed: no source is read');

  configNaming(dir, 'qwen/one', 10);
  assert.ok((await sourcesRead(t, dir, () => engineCall(host, { status: 'error' }))).length > 0, 'a failed call counts too');
  assert.deepEqual(copySlugs(host), ['openai-gpt-5-1', 'qwen-one']);
  assert.equal([...host.agents.keys()].filter(id => id.endsWith('--qwen-one')).length, REGISTRY.agents.length, 'one copy per agent');

  configNaming(dir, 'qwen/two', 5);
  let landed = false;
  await sourcesRead(t, dir, () => engineCall(host), file => {
    if (landed || !file.endsWith('config.yml')) return;
    landed = true;
    configNaming(dir, 'qwen/three', 20);
  });
  assert.deepEqual(copySlugs(host), ['openai-gpt-5-1', 'qwen-two'], 'an older time is a change as well');
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['openai-gpt-5-1', 'qwen-three'], 'a write that landed while the sources were read is seen at the next call');

  fs.rmSync(path.join(dir, '.maister/config.yml'));
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['openai-gpt-5-1'], 'a removed configuration names nothing');
  assert.deepEqual(await sourcesRead(t, dir, () => engineCall(host)), []);
});

test('refresh: an edit whose file keeps its modification time gets no copies until the time changes or a main session starts', async t => {
  ownHome(t);
  const dir = project(t);
  configNaming(dir, 'qwen/one', 10);
  const host = await started(t, dir);
  assert.deepEqual(copySlugs(host), ['qwen-one']);

  configNaming(dir, 'qwen/two', 10);
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-one'], 'the same time: not read');
  timed(path.join(dir, '.maister/config.yml'), 11);
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-two'], 'another time');

  configNaming(dir, 'qwen/three', 11);
  await engineCall(host);
  host.events.push('session.created', { sessionID: 'ses_child', parentID: 'ses_main' });
  await settle();
  assert.deepEqual(copySlugs(host), ['qwen-two'], 'neither an engine call nor a subagent session');
  host.events.push('session.created', { sessionID: 'ses_next' });
  await settle();
  assert.deepEqual(copySlugs(host), ['qwen-three'], 'a new main session compares nothing');
});

test('refresh: a new run\'s model gets copies, and the model of a run that ended, was removed or was set aside loses them', async t => {
  ownHome(t);
  const dir = project(t);
  const host = await started(t, dir);
  assert.deepEqual(copySlugs(host), []);

  runNaming(dir, '2026-01-01-ends', 'qwen/ends', 1);
  const removed = runNaming(dir, '2026-01-02-removed', 'qwen/removed', 2);
  const aside = runNaming(dir, '2026-01-03-aside', 'qwen/aside', 3);
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-aside', 'qwen-ends', 'qwen-removed']);

  runNaming(dir, '2026-01-01-ends', 'qwen/ends', 4, 'completed');
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-aside', 'qwen-removed'], 'ended');
  fs.rmSync(removed, { recursive: true });
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-aside'], 'removed');
  fs.renameSync(aside, `${aside}.moved-1700000000`);
  await engineCall(host);
  assert.deepEqual(copySlugs(host), [], 'set aside');
});

test('refresh: only a main session\'s call of the engine compares the times', async t => {
  ownHome(t);
  const dir = project(t);
  const host = await started(t, dir);
  host.events.push('session.created', { sessionID: 'ses_main' });
  host.events.push('session.created', { sessionID: 'ses_child', parentID: 'ses_main' });
  await settle();
  configNaming(dir, 'qwen/one', 10);
  const read = await sourcesRead(t, dir, async () => {
    await engineCall(host, { sessionID: 'ses_child', agent: 'maister-code-risk-review' });
    host.fire('tool.execute.after', { tool: 'shell', sessionID: 'ses_main', agent: 'build', messageID: 'msg_o', id: 'call_o', input: { command: 'git status' }, status: 'completed' });
    await settle();
  });
  assert.deepEqual([read, copySlugs(host)], [[], []], 'neither a subagent\'s engine call nor another command');
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-one']);
});

test('refresh: a source whose content cannot be read names no model and stops no other', async t => {
  ownHome(t);
  const dir = project(t);
  const host = await started(t, dir);
  // A folder where a file is expected has a time and no content.
  fs.mkdirSync(path.join(dir, '.maister/config.yml'));
  fs.mkdirSync(path.join(dir, '.maister/tasks/development/2026-01-01-broken/orchestrator-state.yml'), { recursive: true });
  runNaming(dir, '2026-01-02-good', 'qwen/good', 1);
  const lines = await logged(t, () => engineCall(host));
  assert.deepEqual(copySlugs(host), ['qwen-good']);
  assert.deepEqual(lines, []);
});

test('docs-operator\'s system text holds docs-manager\'s body', async t => {
  const host = await started(t, project(t));
  const agent = host.agents.get('maister-docs-operator');
  const skill = REGISTRY.skills.find(each => each.id === 'maister-docs-manager');
  assert.ok(agent.system.startsWith(bodyOf(path.join(BUILD, 'agents/docs-operator.md'))));
  assert.ok(agent.system.includes(bodyOf(skill.path)), 'the preloaded skill appended');
  assert.equal(host.agents.get('maister-docs-operator--openai-gpt-5-1'), undefined, 'no copies where no source names a model');
  const classifier = host.agents.get('maister-task-classifier');
  assert.equal(classifier.system, bodyOf(path.join(BUILD, 'agents/task-classifier.md')), 'an agent preloading nothing gets its body alone');
});
