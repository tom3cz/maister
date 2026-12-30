/**
 * Maister 3.x beside Maister 2.x: both plugins in one stand-in OpenCode, the version each session
 * uses, and the run a question and its answer belong to. Run through tests/test_opencode_v3_isolation.py,
 * which names the 3.x bundle in MAISTER3_BUNDLE, the plugin of the 2.2.6 conversion in MAISTER2_PLUGIN
 * and the one from before its correction in MAISTER2_PLUGIN_OLD.
 *
 * The tests of the second half are the question, answer and shell cases of the OpenCode port's
 * opencode-questions.test.mjs and opencode-plugin.test.mjs, with the names of 3.x.
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { register, stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  ENGINE, FIXTURES, OPERATOR, PLUGIN, PROJECT_DIR, engineOf, folder, freeze, freezePatch, git, plugin, pluginCopy, readState,
  run as runScript, scratch, taskFolder, verb, write, writeFiles,
} from './opencode_v3_engine.mjs';

// OpenCode serves this module itself; here its `define` returns what it is given, as 2.5.1's does.
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@opencode/plugin') return { url: 'data:text/javascript,export const Plugin = { define: definition => definition };', shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: maister3 } = await plugin('plugin.mjs');
const { createJobs } = await plugin('jobs.mjs');
const { recordOpencodeAnswer } = await plugin('hooks/record-question-outcome.mjs');

const CORRECTED = process.env.MAISTER2_PLUGIN;
const OLD = process.env.MAISTER2_PLUGIN_OLD;
/** The project folder of 2.x, and the folder its plugin lies in. */
const OTHER_DIR = '.maister';
const OTHER_PLUGIN = 'maister-compatibility';
const TASK_2X = `${OTHER_DIR}/tasks/development/2026-01-05-of-2x`;
const STATE_2X = `${TASK_2X}/orchestrator-state.yml`;
const MID_PHASE = 'task:\n  status: in_progress\n';
/** The shell command each plugin's guard refuses and nothing here ever runs. */
const DESTRUCTIVE = 'git clean -n';

const settle = async () => { for (let i = 0; i < 5; i += 1) await new Promise(resolve => setImmediate(resolve)); };

/** A throwaway home for this process: neither the person's plugins nor their settings are read. Returns OpenCode's user folder in it. */
function ownHome(t) {
  const home = folder(t, 'maister3 home ');
  const set = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, 'xdg') };
  const before = Object.fromEntries(Object.keys(set).map(name => [name, process.env[name]]));
  Object.assign(process.env, set);
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  return path.join(set.XDG_CONFIG_HOME, 'opencode');
}

/** The 2.x plugin of the file `source`, as a module: its types are taken out, as OpenCode's runtime does. */
async function maister2(t, source) {
  const file = path.join(folder(t), 'plugins', OTHER_PLUGIN, 'index.mjs');
  writeFiles(path.dirname(file), { 'index.mjs': stripTypeScriptTypes(fs.readFileSync(source, 'utf8')) });
  return (await import(pathToFileURL(file).href)).default;
}

/** Put the 2.x plugin `source` into the configuration folder `config`, as an install leaves it. */
const install = (config, source) => writeFiles(config, { [`plugins/${OTHER_PLUGIN}/index.ts`]: fs.readFileSync(source, 'utf8') });

/**
 * A stand-in OpenCode in the project `dir` with every plugin of `plugins` loaded, each hook run in the
 * order they were loaded and each event given to all of them.
 */
async function opencode(t, dir, plugins = [maister3]) {
  const hooks = new Map();
  const prompts = [];
  const streams = [];
  const hook = kind => async (name, fn) => { const key = `${kind}.${name}`; hooks.set(key, [...(hooks.get(key) ?? []), fn]); return { dispose() {} }; };
  const registered = { skill: new Set(), agent: new Set(), command: new Set() };
  const transform = kind => async edit => {
    edit({ list: () => [], add(info) { registered[kind].add(info.id ?? info.name); }, update(id, fn) { registered[kind].add(id); fn({ id, permissions: [] }); } });
    return { dispose() {} };
  };
  const event = (type, data) => { for (const stream of streams) { stream.queued.push({ type, data }); stream.wake?.(); } };
  const ctx = {
    location: { directory: dir },
    skill: { transform: transform('skill') }, agent: { transform: transform('agent') }, command: { transform: transform('command') },
    tool: { hook: hook('tool') }, permission: { hook: hook('permission') }, shell: { hook: hook('shell') },
    session: { hook: hook('session'), prompt: async request => { prompts.push(request); return { id: `msg_prompt_${prompts.length}` }; } },
    event: {
      subscribe() {
        const stream = { queued: [], wake: null };
        streams.push(stream);
        return (async function* events() {
          for (;;) {
            while (stream.queued.length > 0) yield stream.queued.shift();
            await new Promise(resolve => { stream.wake = resolve; });
            stream.wake = null;
          }
        }());
      },
    },
  };
  for (const each of plugins) {
    const dispose = await each.setup(ctx);
    t.after(() => { if (typeof dispose === 'function') dispose(); });
  }
  const fire = async (name, payload) => { for (const fn of hooks.get(name) ?? []) await fn(payload); return payload; };
  let calls = 0;
  return {
    dir, prompts, fire, registered,
    event: async (type, data) => { event(type, data); await settle(); },
    /** The texts a request of the session gets, by plugin: `{two, three}`. */
    async request(sessionID, { agent = 'build', messages = [] } = {}) {
      const { system } = await fire('session.context', { sessionID, agent, model: {}, system: [], messages, options: {}, tools: {} });
      return byPlugin(system);
    },
    async compacting(sessionID, messages = []) {
      return byPlugin((await fire('session.compaction', { sessionID, model: {}, system: [], messages })).system);
    },
    /** One tool call; `during` runs between its two hooks. Returns the input the tool ran with. */
    async call(sessionID, tool, input, { agent = 'build', id = `call_${calls += 1}`, during = () => {}, ...outcome } = {}) {
      const call = { tool, sessionID, agent, messageID: 'msg_tool', id, input };
      await fire('tool.execute.before', call);
      await during();
      if (outcome.open !== true) await fire('tool.execute.after', { ...call, status: 'completed', ...outcome });
      return call.input;
    },
    /** A shell as OpenCode makes one for a command: its waiting time and environment after the hooks. */
    shell: command => fire('shell.create.before', { command, cwd: dir, timeout: 120000, shell: '/bin/bash', env: {} }),
    async permission(sessionID, agent, action, ...resources) {
      return (await fire('permission.evaluate', { sessionID, agent, action, resources, effect: 'allow' })).effect;
    },
  };
}

/** A request's texts, sorted by the plugin that wrote them; every text has to belong to one of the two. */
function byPlugin(system) {
  const texts = system.map(part => { assert.equal(part.type, 'text'); return part.text; });
  const own = /^(?:⚠️ MAISTER|MAISTER 3\.x )/;
  return { two: texts.filter(text => !own.test(text)), three: texts.filter(text => own.test(text)), texts };
}

const kindOf = texts => (texts.length === 0 ? 'nothing' : /^MAISTER [23]\.x NAMES\n/.test(texts[0]) ? 'pointer' : 'rules');
const both = given => `${kindOf(given.two)} / ${kindOf(given.three)}`;
/** What a request holds by the version its session uses, as `both` writes it. */
const GIVEN = { '2.x': 'rules / nothing', '3.x': 'nothing / rules', none: 'pointer / pointer' };

/** A message of a session; an attached skill is a text part of its own, before the person's text. */
const message = (id, ...texts) => ({ id, role: 'user', content: texts.map(text => ({ type: 'text', text })) });
const attached = skill => `<skill_content name="${skill}">\n# Skill: ${skill}\n</skill_content>`;
const commandText = (version, command) => `<!-- Maister ${version} command: ${command} -->\n\n**ACTION REQUIRED**: do as it says.`;
const enqueued = (sessionID, inboxID, text, ...skills) => ({ sessionID, inboxID, item: { type: 'user', payload: { text, skills: skills.map(id => ({ id, name: id })) }, delivery: 'steer' } });

/** Make `sessionID` a session of `version`, by the skill it loads. */
const turnTo = async (host, sessionID, version) => {
  if (version !== 'none') await host.call(sessionID, 'skill', { id: version === '2.x' ? 'maister-development' : 'maister3-development' });
};

/** The lines written to OpenCode's log while `fn` runs. */
async function logged(t, fn) {
  const lines = [];
  const mock = t.mock.method(console, 'error', (...args) => {
    if (!/ExperimentalWarning/.test(args.join(' '))) lines.push(args.join(' ')); // node's own, for the types taken out
  });
  try { await fn(); } finally { mock.mock.restore(); }
  return lines;
}

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const noteIn = run => readJson(path.join(run.dir, '.ask.result.json'));
const recordIn = run => readJson(path.join(run.dir, '.ask.json')) ?? readJson(path.join(run.dir, '.ask.used.json'));

// ---- both plugins, session by session ----------------------------------------------------------------

test('every job keeps to the sessions of its own version, seen from both sides', async t => {
  install(ownHome(t), CORRECTED);
  const other = await maister2(t, CORRECTED);
  const root = folder(t);
  const gate = { question: 'Go on?', header: 'Go on', options: [{ label: 'Yes', description: 'y' }, { label: 'No', description: 'n' }], multiple: false };
  const expected = {
    '2.x': { compaction: 'rules / nothing', after: '2.x', subagent: 'rules / nothing', own: 'deny', general: 'deny', question: 'deny', reminder: 1, pushes: 1, wait: 1_800_000, handed: false, noted: false },
    '3.x': { compaction: 'nothing / nothing', after: '3.x', subagent: 'nothing / nothing', own: 'deny', general: 'allow', question: 'allow', reminder: 0, pushes: 0, wait: 120_000, handed: true, noted: true },
    none: { compaction: 'nothing / nothing', after: 'none', subagent: 'pointer / nothing', own: 'deny', general: 'deny', question: 'deny', reminder: 0, pushes: 0, wait: 1_800_000, handed: false, noted: false },
  };
  for (const [version, jobs] of Object.entries(expected)) {
    const dir = path.join(root, version);
    const run = taskFolder(dir);
    writeFiles(run.dir, {
      'orchestrator-state.yml': 'task:\n  status: in_progress\nworkflow:\n  name: sample\n',
      '.ask.json': JSON.stringify({ calls: [{ call: { questions: [gate] }, ids: ['decision'], options: [['yes', 'no']], used: false }] }),
    });
    writeFiles(dir, { [STATE_2X]: MID_PHASE, [`${TASK_2X}/dashboard.html`]: '', [`${TASK_2X}/dashboard-data.js`]: '' });
    fs.utimesSync(path.join(dir, TASK_2X, 'dashboard-data.js'), 1_700_000_000, 1_700_000_000);

    const lines = await logged(t, async () => {
      const host = await opencode(t, dir, [other, maister3]);
      await host.event('session.created', { sessionID: 'ses_main' });
      await host.event('session.execution.started', { sessionID: 'ses_main' });
      await host.event('session.created', { sessionID: 'ses_child', parentID: 'ses_main', agent: 'general' });
      // The session wrote a 2.x task that is mid-phase, then took up its version: only that decides.
      if (version !== 'none') await host.call('ses_main', 'write', { path: STATE_2X }, { during: () => fs.writeFileSync(path.join(dir, STATE_2X), `${MID_PHASE}\n`) });
      await turnTo(host, 'ses_main', version);

      const first = await host.request('ses_main');
      assert.equal(both(first), GIVEN[version], `${version}: the request`);
      if (version === 'none') assert.ok(first.texts.join('').length < 1000, 'the pointers are short');
      assert.equal(both(await host.request('ses_child', { agent: 'general' })), jobs.subagent, `${version}: a subagent's request`);
      const reminded = (await host.request('ses_main')).texts.filter(text => text.startsWith('MAISTER DASHBOARD REMINDER'));
      assert.equal(reminded.length, jobs.reminder, `${version}: the dashboard reminder`);

      assert.equal(both(await host.compacting('ses_main')), jobs.compaction, `${version}: the compaction`);
      await host.event('session.compaction.ended', { sessionID: 'ses_main', reason: 'auto' });
      const after = (await host.request('ses_main')).texts;
      assert.equal(after.some(text => text.startsWith('MAISTER AFTER COMPACTION')), jobs.after === '2.x', `${version}: 2.x after a compaction`);
      assert.equal(after.filter(text => text.includes('(Post-Compaction)')).length, jobs.after === '3.x' ? 1 : 0, `${version}: 3.x after a compaction`);
      assert.ok(!(await host.request('ses_main')).texts.some(text => /AFTER COMPACTION|Post-Compaction/.test(text)), 'once');

      for (const agent of ['maister-implementation-planner', 'maister3-implementation-planner', 'maister3-code-risk-review--qwen-one']) {
        assert.equal(await host.permission('ses_child', agent, 'shell', DESTRUCTIVE), jobs.own, `${version}: ${agent} is guarded`);
      }
      for (const agent of ['general', 'explore']) assert.equal(await host.permission('ses_child', agent, 'shell', DESTRUCTIVE), jobs.general, `${version}: ${agent}`);
      assert.equal(await host.permission('ses_main', 'build', 'shell', DESTRUCTIVE), 'allow', `${version}: the main session`);
      assert.equal(await host.permission('ses_child', 'general', 'question', '*'), jobs.question, `${version}: a subagent's question`);

      let made;
      await host.call('ses_main', 'shell', { command: 'npm test' }, { during: async () => { made = await host.shell('npm test'); } });
      assert.equal(made.timeout, jobs.wait, `${version}: the wait of a test command`);
      assert.equal(made.env.MAISTER_SESSION_ID, 'ses_main', `${version}: the shell's session is named in every session`);

      const written = { questions: [{ ...gate, options: gate.options.map(({ label }) => ({ label })) }] };
      const input = await host.call('ses_main', 'question', written, { result: { output: { answers: [['Yes']] } } });
      assert.equal(input === written, !jobs.handed, `${version}: the engine's question`);
      assert.equal(noteIn(run)?.answers, jobs.noted ? 'yes' : undefined, `${version}: the answer`);

      // The turn breaks off mid-phase, after work of the session's own.
      await host.call('ses_main', 'write', { path: 'src/app.js' });
      await host.event('session.execution.succeeded', { sessionID: 'ses_child' });
      await host.event('session.execution.succeeded', { sessionID: 'ses_main' });
      assert.equal(host.prompts.length, jobs.pushes, `${version}: a push`);
    });
    assert.deepEqual(lines.filter(line => !line.includes('auto-continue')), [], `${version}: nothing else is logged`);
  }
});

test('beside a 2.x plugin that cannot tell sessions apart the person is told once and every 3.x session ignores its texts; beside the corrected one nothing is said', async t => {
  if (!OLD) { t.skip('commit 3bcb718, which made the uncorrected 2.x plugin, is not in this clone'); return; }
  const TELL = /tell the person once/i;
  const IGNORE = /\[maister auto-continue\]/;
  const user = ownHome(t);
  const sessions = async plugins => {
    let given;
    const lines = await logged(t, async () => {
      const host = await opencode(t, scratch(t).root, plugins);
      await turnTo(host, 'ses_two', '2.x');
      await turnTo(host, 'ses_one', '3.x');
      given = {};
      for (const id of ['ses_none', 'ses_two', 'ses_one', 'ses_one', 'ses_later']) {
        if (id === 'ses_later') await turnTo(host, id, '3.x');
        given[id] = (await host.request(id)).three.join('\n\n');
      }
    });
    return { given, lines };
  };

  install(user, OLD);
  const old = await sessions([await maister2(t, OLD), maister3]);
  assert.equal(old.lines.length, 1, old.lines.join('\n'));
  assert.match(old.lines[0], /^maister3: .*2\.x/);
  assert.ok(old.lines[0].includes(path.join(user, 'plugins', OTHER_PLUGIN)), 'the log names the file');
  assert.match(old.given.ses_one, TELL, 'the first 3.x session tells the person, at each of its requests alike');
  // Asked in passing at the end of the paragraph on what to ignore, a live model said nothing (Haiku, 2026-12-30).
  const [, line] = old.given.ses_one.match(/\n\n[^\n]*first message[^\n]*before any tool call[^\n]*word for word:\n(.*needs its update.*)\n/) ?? [];
  assert.ok(line, 'the line is written out, in a paragraph of its own that says when it is sent');
  assert.match(old.given.ses_one, /already holds that line, do not repeat it/);
  assert.doesNotMatch(old.given.ses_later, TELL, 'a later one does not');
  for (const id of ['ses_one', 'ses_later']) {
    assert.match(old.given[id], IGNORE, id);
    assert.ok(old.given[id].includes('`maister-*`') && old.given[id].includes('`.maister/`'), `${id}: the texts to ignore are named`);
  }
  assert.doesNotMatch(old.given.ses_none, TELL);
  assert.doesNotMatch(old.given.ses_none, IGNORE);
  assert.equal(old.given.ses_two, '', 'a 2.x session holds no 3.x text here either');

  install(user, CORRECTED);
  const corrected = await sessions([await maister2(t, CORRECTED), maister3]);
  assert.deepEqual(corrected.lines, []);
  for (const text of Object.values(corrected.given)) assert.doesNotMatch(text, /auto-continue|2\.x/);
  fs.rmSync(path.join(user, 'plugins'), { recursive: true });

  // The three places a 2.x plugin is looked for, and the flat file an early conversion wrote.
  const text = fs.readFileSync(OLD, 'utf8');
  const place = folder(t);
  fs.cpSync(PLUGIN, path.join(place, 'plugins/maister3'), { recursive: true });
  const { default: beside } = await plugin('plugin.mjs', path.join(place, 'plugins/maister3'));
  const { root } = scratch(t);
  for (const [base, name, entry] of [
    [place, `plugins/${OTHER_PLUGIN}/index.ts`, beside], [root, `.opencode/plugins/${OTHER_PLUGIN}/index.ts`, maister3], [user, `plugins/${OTHER_PLUGIN}.ts`, maister3],
  ]) {
    writeFiles(base, { [name]: text });
    const lines = await logged(t, () => opencode(t, root, [entry]));
    assert.deepEqual(lines.map(line => line.includes(path.join(base, name))), [true], name);
    fs.rmSync(path.join(base, name));
  }
});

test('on OpenCode\'s Claude Agent provider, which reads the system text before any plugin adds to it, both plugins\' texts go into the provider\'s copy too', async t => {
  ownHome(t);
  const host = await opencode(t, scratch(t).root, [await maister2(t, CORRECTED), maister3]);
  await turnTo(host, 'ses_two', '2.x');
  await turnTo(host, 'ses_three', '3.x');
  for (const sessionID of ['ses_none', 'ses_two', 'ses_three']) {
    const request = options => host.fire('session.context', { sessionID, agent: 'build', model: {}, system: [], messages: [], options, tools: {} });
    const { system, options } = await request({ claudeCodeAgent: '', claudeCodeInstructions: 'The project says so.' });
    assert.ok(system.length > 0, sessionID);
    assert.equal(options.claudeCodeInstructions, ['The project says so.', ...system.map(part => part.text)].join('\n\n'), sessionID);
    assert.deepEqual((await request({ effort: 'high' })).options, { effort: 'high' }, `${sessionID}: another provider's options stay as they are`);
  }
});

test('a session started with an attached skill has that version\'s rules in its first request, and every sign turns both plugins alike, the newest first', async t => {
  install(ownHome(t), CORRECTED);
  const other = await maister2(t, CORRECTED);
  const start = async () => {
    const host = await opencode(t, folder(t), [other, maister3]);
    fs.mkdirSync(path.join(host.dir, TASK_2X), { recursive: true });
    await host.event('session.created', { sessionID: 'ses_main' });
    return host;
  };
  const SKILL = { '2.x': 'maister-mockup-studio', '3.x': 'maister3-mockup-studio' };

  // The attachment is in the messages, whether or not its event came first.
  for (const [version, skill] of Object.entries(SKILL)) {
    for (const announced of [true, false]) {
      const host = await start();
      if (announced) await host.event('session.inbox.enqueued', enqueued('ses_main', 'msg_1', 'Draw it', skill));
      const given = await host.request('ses_main', { messages: [message('msg_1', attached(skill), 'Draw it')] });
      assert.equal(both(given), GIVEN[version], `${skill}, announced: ${announced}`);
      if (version === '2.x') assert.doesNotMatch(given.texts.join('\n'), /(?<!\/)maister3-|3\.x/, 'a 2.x session holds no 3.x text');
      else assert.doesNotMatch(given.texts.join('\n'), /MAISTER ON OPENCODE\n|maister-\*|`maister-/, 'a 3.x session holds no 2.x text');
    }
  }

  const said = (...texts) => host => host.request('ses_main', { messages: texts.map(([id, ...parts]) => message(id, ...parts)) });
  const wrote = (tool, input, text) => host => host.call('ses_main', tool, input, {
    during: () => fs.writeFileSync(path.join(host.dir, STATE_2X), text),
  });
  const signs = [
    ['the skill tool', '2.x', host => host.call('ses_main', 'skill', { id: 'maister-init' })],
    ['the skill tool', '3.x', host => host.call('ses_main', 'skill', { id: 'maister3-init' })],
    ['a subagent', '2.x', host => host.call('ses_main', 'subagent', { agent: 'maister-gap-analyzer', prompt: 'x' })],
    ['a subagent', '3.x', host => host.call('ses_main', 'subagent', { agent: 'maister3-gap-analyzer--qwen-one', prompt: 'x' })],
    ['the skill event', '2.x', host => host.event('session.skill.activated', { sessionID: 'ses_main', id: 'maister-research' })],
    ['the skill event', '3.x', host => host.event('session.skill.activated', { sessionID: 'ses_main', id: 'maister3-research' })],
    ['a command', '2.x', said(['msg_c2', commandText('2.x', 'maister-work')])],
    ['a command', '3.x', said(['msg_c3', commandText('3.x', 'maister3-work')])],
    ['the engine', '3.x', host => host.call('ses_main', 'shell', { command: 'node "/a b/plugins/maister3/skills/workflow-engine/scripts/workflow.mjs" status' })],
    ['a state file written', '2.x', wrote('write', { path: STATE_2X }, MID_PHASE)],
    ['a state file written by a shell', '2.x', wrote('shell', { command: `sh update.sh ${path.dirname(STATE_2X)}` }, `${MID_PHASE}\n`)],
    ['no sign: a state of the engine', 'none', wrote('write', { path: STATE_2X }, `${MID_PHASE}workflow:\n  name: x\n`)],
    ['no sign: reading a state', 'none', host => host.call('ses_main', 'read', { path: STATE_2X })],
    ['no sign: a quoted marker', 'none', said(['msg_q', `I read this: ${commandText('2.x', 'maister-work')}`])],
    ['no sign: another plugin\'s skill', 'none', host => host.call('ses_main', 'skill', { id: 'maister' })],
  ];
  for (const [what, version, act] of signs) {
    const alone = await start();
    await act(alone);
    assert.equal(both(await alone.request('ses_main')), GIVEN[version], `${what}, ${version}, alone`);
    for (const before of ['2.x', '3.x']) {
      const host = await start();
      await turnTo(host, 'ses_main', before);
      await act(host);
      assert.equal(both(await host.request('ses_main')), GIVEN[version === 'none' ? before : version], `${what}, ${version}, after ${before}`);
    }
  }

  // A message counts once, at its place: a later call outranks it at every later request.
  const host = await start();
  const messages = [message('msg_old', attached(SKILL['3.x']), 'Draw it')];
  assert.equal(both(await host.request('ses_main', { messages })), GIVEN['3.x']);
  await turnTo(host, 'ses_main', '2.x');
  assert.equal(both(await host.request('ses_main', { messages })), GIVEN['2.x']);
  // One sent while a turn runs takes effect at the request that reads it, not before.
  await host.event('session.execution.started', { sessionID: 'ses_main' });
  await host.event('session.inbox.enqueued', enqueued('ses_main', 'msg_new', 'Now with the other', SKILL['3.x']));
  assert.equal(both(await host.request('ses_main', { messages })), GIVEN['2.x']);
  assert.equal(both(await host.request('ses_main', { messages: [...messages, message('msg_new', attached(SKILL['3.x']), 'Now with the other')] })), GIVEN['3.x']);
  // A subagent follows its main session: its own sign counts only while that one has none.
  await host.event('session.created', { sessionID: 'ses_child', parentID: 'ses_main', agent: 'general' });
  await host.call('ses_child', 'skill', { id: 'maister-init' }, { agent: 'general' });
  assert.equal(both(await host.request('ses_main')), GIVEN['3.x'], 'a subagent still at work for 2.x does not turn the session back');
  const fresh = await start();
  await fresh.event('session.created', { sessionID: 'ses_child', parentID: 'ses_main', agent: 'general' });
  await fresh.call('ses_child', 'skill', { id: 'maister3-init' }, { agent: 'general' });
  assert.equal(both(await fresh.request('ses_main')), GIVEN['3.x'], 'the first sign of all may be a subagent\'s');
});

// ---- which run a question and its answer belong to ----------------------------------------------------

/** A run of the sample workflow waiting at its checkpoint, an earlier question of it answered and used. */
function atApproval(run, summary = 'Analysed.') {
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } }, node_summaries: { analysis: { summary } } });
  fs.writeFileSync(path.join(run.dir, '.ask.result.used.json'), '{}\n');
  return run;
}
/** Two runs of one project at the same checkpoint; the question's text holds the summary. */
function twoRuns(t, summaries = ['Analysed.', 'Analysed.']) {
  const a = atApproval(scratch(t), summaries[0]);
  return { a, b: atApproval(taskFolder(a.root, { name: '2026-01-06-second' }), summaries[1]) };
}
/** The run's state is written once more, so that it is the state written last in the project. */
const touch = run => write(run, { orchestrator: { options: { touched: true } } });
const CONTINUE = { nodes: { approval: { status: 'completed' } }, node_summaries: { approval: { decisions: [{ option: 'continue' }] } } };
const approvalOf = run => readState(run).workflow.nodes.approval.status;

/**
 * An engine command as the session `sessionID` runs it through its shell. With `named` false the engine
 * is not told the session, so it leaves no pointer to the run.
 */
async function engine(host, sessionID, args, { stdin = '', named = true, spelled = args.join(' ') } = {}) {
  const command = `node ${ENGINE} ${spelled}`;
  let done;
  await host.call(sessionID, 'shell', { command }, {
    during: async () => {
      const { env } = await host.shell(command);
      done = verb(args, stdin, named ? { MAISTER_SESSION_ID: env.MAISTER_SESSION_ID } : {}, host.dir);
    },
  });
  return done;
}
/** The question call a run's checkpoint prints for the session. */
async function printed(host, sessionID, run, options) {
  const done = await engine(host, sessionID, ['gate-brief', `--state=${run.state}`, '--node=approval', '--ask'], options);
  assert.equal(done.code, 0, done.stderr);
  return JSON.parse(done.stdout.slice(done.stdout.indexOf('\n{\n') + 1));
}
/** The session asks `call` and the person takes the option `label`. Returns the call they were shown. */
const answered = (host, sessionID, call, label) => {
  const shown = structuredClone(call);
  return host.call(sessionID, 'question', shown, { result: { output: { answers: [[call.questions[0].options.find(option => option.label.startsWith(label))?.label ?? label]] } } });
};

test('two runs with one question and no pointer: the answer goes to the run of the last engine command and the question does not return', async t => {
  ownHome(t);
  const { a, b } = twoRuns(t);
  const host = await opencode(t, a.root);
  const theirs = await printed(host, 'ses_other', a);
  const call = await printed(host, 'ses_one', b, { named: false });
  touch(a);
  assert.equal(call.questions[0].question, theirs.questions[0].question, 'one text');
  assert.equal(fs.existsSync(path.join(b.root, PROJECT_DIR, 'display/sessions/ses_one.json')), false, 'no pointer');

  assert.deepEqual(await answered(host, 'ses_one', call, 'Continue'), call);
  assert.deepEqual([recordIn(a).calls[0].used, recordIn(b).calls[0].used], [false, true]);
  assert.equal(noteIn(a), null, 'the other run is left alone');
  assert.equal(noteIn(b).answers, 'continue');
  const wrote = await engine(host, 'ses_one', ['write-state', `--state=${b.state}`], { stdin: CONTINUE, named: false });
  assert.equal(wrote.code, 0, wrote.stderr);
  assert.deepEqual([approvalOf(a), approvalOf(b)], ['pending', 'completed']);

  // However the command spells the state file, and with commands that name none after it.
  const relative = path.relative(b.root, b.state);
  const spellings = [`--state="${b.state}"`, `"--state=${b.state}"`, `--state ${b.state}`, `--state='${relative}'`, `--state=${relative}`];
  for (const spelling of spellings) {
    const second = twoRuns(t);
    const again = await opencode(t, second.a.root);
    const args = ['gate-brief', `--state=${second.b.state}`, '--node=approval', '--ask'];
    await printed(again, 'ses_other', second.a);
    touch(second.a);
    const done = await engine(again, 'ses_one', args, { named: false, spelled: `gate-brief ${spelling.replaceAll(b.root, second.b.root)} --node=approval --ask` });
    await engine(again, 'ses_one', ['reference', '--at=SKILL.md'], { named: false });
    await answered(again, 'ses_one', JSON.parse(done.stdout.slice(done.stdout.indexOf('\n{\n') + 1)), 'Continue');
    assert.deepEqual([noteIn(second.a), noteIn(second.b)?.answers], [null, 'continue'], spelling);
  }

  // After an OpenCode restart nothing is remembered; the session's pointer names the run.
  const third = twoRuns(t);
  const before = await opencode(t, third.a.root);
  await printed(before, 'ses_other', third.a);
  assert.equal((await engine(before, 'ses_one', ['resume-check', `--state=${third.b.state}`, '--no-open'])).code, 0);
  const asked = await printed(before, 'ses_one', third.b);
  const after = await opencode(t, third.a.root);
  await turnTo(after, 'ses_one', '3.x');
  await answered(after, 'ses_one', asked, 'Continue');
  assert.deepEqual([noteIn(third.a), noteIn(third.b)?.answers], [null, 'continue']);

  // The last engine command outranks a pointer that still names another run.
  const fourth = twoRuns(t);
  const moved = await opencode(t, fourth.a.root);
  await printed(moved, 'ses_one', fourth.a);
  assert.equal((await engine(moved, 'ses_one', ['resume-check', `--state=${fourth.a.state}`, '--no-open'])).code, 0);
  assert.equal(readJson(path.join(fourth.a.root, PROJECT_DIR, 'display/sessions/ses_one.json')).run_dir, fourth.a.dir);
  await answered(moved, 'ses_one', await printed(moved, 'ses_one', fourth.b, { named: false }), 'Continue');
  assert.deepEqual([noteIn(fourth.a), noteIn(fourth.b)?.answers], [null, 'continue']);
});

test('two runs with the same options and different texts: the hand-over shows the question of the run that asked', async t => {
  ownHome(t);
  const { a, b } = twoRuns(t, ['Run A is analysed.', 'Run B is analysed.']);
  const host = await opencode(t, a.root);
  const reworded = call => ({ questions: [{ ...call.questions[0], question: 'Shall I go on?' }] });
  const print = async () => {
    const call = await printed(host, 'ses_one', b);
    const theirs = await printed(host, 'ses_other', a);
    touch(a);
    return { call, theirs };
  };

  let { call, theirs } = await print();
  assert.deepEqual(call.questions[0].options.map(option => option.label), theirs.questions[0].options.map(option => option.label));
  assert.notEqual(call.questions[0].question, theirs.questions[0].question);
  // A text another run printed belongs to that run, whatever this session's last command names.
  assert.deepEqual(await answered(host, 'ses_one', { questions: [{ ...theirs.questions[0], header: 'Mine' }] }, 'Continue'), theirs);
  assert.deepEqual([noteIn(a)?.answers, noteIn(b)], ['continue', null]);

  ({ call, theirs } = await print());
  assert.deepEqual(await answered(host, 'ses_one', { questions: [{ ...call.questions[0], header: 'Retyped' }] }, 'Continue'), call, 'the question it printed');
  assert.deepEqual([noteIn(a), noteIn(b)?.answers], [null, 'continue']);

  ({ call, theirs } = await print());
  assert.deepEqual(await answered(host, 'ses_one', reworded(call), 'Continue'), call, 'reworded: its own run\'s call, not the one written last');
  assert.deepEqual([recordIn(a).calls[0].used, recordIn(b).calls[0].used], [false, true]);
  assert.deepEqual([noteIn(a), noteIn(b)?.answers], [null, 'continue']);

  // A session with no run of its own keeps its own words, though a run printed the same options.
  await print();
  await turnTo(host, 'ses_free', '3.x');
  assert.deepEqual(await answered(host, 'ses_free', reworded(call), 'Continue'), reworded(call));
  assert.deepEqual([recordIn(a).calls[0].used, recordIn(b).calls[0].used], [false, false]);
  assert.deepEqual([noteIn(a), noteIn(b)], [null, null]);
});

test('when nothing names the run nothing is recorded, the log says so, the refusal names resume-check, and the next answer after it is accepted', async t => {
  ownHome(t);
  const { a, b } = twoRuns(t);
  const host = await opencode(t, a.root);
  await printed(host, 'ses_other', a);
  // The plugin cannot read the run out of this command, and the engine is told no session.
  const hidden = { named: false, spelled: 'gate-brief --state="$RUN" --node=approval --ask' };
  const call = await printed(host, 'ses_one', b, hidden);
  const lines = await logged(t, async () => { assert.deepEqual(await answered(host, 'ses_one', call, 'Continue'), call); });
  assert.deepEqual([noteIn(a), noteIn(b)], [null, null], 'nothing is recorded');
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^maister3: .*ses_one/);
  for (const run of [a, b]) assert.ok(lines[0].includes(path.basename(run.dir)), lines[0]);

  const refused = verb(['write-state', `--state=${b.state}`], CONTINUE);
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /^state-answer-needs-person: /m);
  assert.match(refused.stderr, /If the person did answer it[^.]*resume-check --state=/);
  assert.equal(approvalOf(b), 'pending');

  // The one step it names, the command still spelled so that only the pointer tells the run.
  assert.equal((await engine(host, 'ses_one', ['resume-check', `--state=${b.state}`, '--no-open'], { spelled: 'resume-check --state="$RUN" --no-open' })).code, 0);
  const again = await printed(host, 'ses_one', b, hidden);
  await answered(host, 'ses_one', again, 'Continue');
  const accepted = verb(['write-state', `--state=${b.state}`], CONTINUE);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual([approvalOf(a), approvalOf(b)], ['pending', 'completed']);
});

test('a session opened in a subfolder of the project: the question is handed over, its answer accepted, two runs told apart and the compaction reminder given', async t => {
  ownHome(t);
  const run = atApproval(scratch(t));
  const inside = path.join(run.root, 'packages/web');
  fs.mkdirSync(inside, { recursive: true });
  const host = await opencode(t, inside);
  const call = await printed(host, 'ses_one', run);
  assert.deepEqual(await answered(host, 'ses_one', { questions: [{ ...call.questions[0], header: 'Retyped' }] }, 'Continue'), call, 'the engine\'s question');
  assert.equal(noteIn(run)?.answers, 'continue');
  const wrote = await engine(host, 'ses_one', ['write-state', `--state=${run.state}`], { stdin: CONTINUE });
  assert.equal(wrote.code, 0, wrote.stderr);
  assert.equal(approvalOf(run), 'completed');

  const marker = path.join(run.root, PROJECT_DIR, 'display/sessions/ses_one.conventions');
  writeFiles(path.dirname(marker), { [path.basename(marker)]: '' });
  await host.event('session.compaction.ended', { sessionID: 'ses_one', reason: 'auto' });
  assert.equal(fs.existsSync(marker), false, 'the conventions marker is removed');
  assert.ok((await host.request('ses_one')).texts.some(text => text.includes('(Post-Compaction)')));

  // After an OpenCode restart only the pointer, which lies in the project's own folder, tells two runs apart.
  const { a, b } = twoRuns(t);
  const below = path.join(a.root, 'packages/web');
  fs.mkdirSync(below, { recursive: true });
  const before = await opencode(t, below);
  await printed(before, 'ses_other', a);
  assert.equal((await engine(before, 'ses_one', ['resume-check', `--state=${b.state}`, '--no-open'])).code, 0);
  const asked = await printed(before, 'ses_one', b);
  const after = await opencode(t, below);
  await turnTo(after, 'ses_one', '3.x');
  await answered(after, 'ses_one', asked, 'Continue');
  assert.deepEqual([noteIn(a), noteIn(b)?.answers], [null, 'continue']);

  // A path that starts from the project's folder, as in a command that went there first.
  fs.rmSync(path.join(b.dir, '.ask.result.json'));
  await after.call('ses_two', 'shell', { command: `cd ../.. && node ${ENGINE} status --state=${path.relative(a.root, b.state)}` });
  await answered(after, 'ses_two', asked, 'Continue');
  assert.deepEqual([noteIn(a), noteIn(b)?.answers], [null, 'continue']);
});

test('a run in another folder than the session\'s, such as another worktree: its question is answered, and one text in both folders goes by the same rule', async t => {
  ownHome(t);
  const here = atApproval(scratch(t));
  const there = atApproval(scratch(t, { name: '2026-01-07-elsewhere' }));
  const host = await opencode(t, here.root);
  const question = (sessionID, run, options) => printed(host, sessionID, run, options);
  const retyped = call => ({ questions: [{ ...call.questions[0], header: 'Retyped' }] });
  const clear = () => { for (const run of [here, there]) fs.rmSync(path.join(run.dir, '.ask.result.json'), { force: true }); };

  // Only the other folder's run printed it.
  let call = await question('ses_one', there);
  assert.deepEqual(await answered(host, 'ses_one', retyped(call), 'Continue'), call);
  assert.deepEqual([noteIn(here), noteIn(there)?.answers], [null, 'continue']);

  // Both printed the same text: the run of the session's last engine command, in either folder.
  for (const [mine, other] of [[there, here], [here, there]]) {
    clear();
    await question('ses_other', other);
    call = await question('ses_one', mine);
    touch(other);
    await answered(host, 'ses_one', retyped(call), 'Continue');
    assert.deepEqual([noteIn(other), noteIn(mine)?.answers], [null, 'continue'], mine.dir);
  }

  // The last command cannot be read: the pointer written last tells, in whichever folder it lies.
  const hidden = { spelled: 'gate-brief --state="$RUN" --node=approval --ask' };
  const resume = run => engine(host, 'ses_one', ['resume-check', `--state=${run.state}`, '--no-open']);
  for (const [mine, other] of [[there, here], [here, there]]) {
    clear();
    for (const run of [other, mine]) {
      assert.equal((await resume(run)).code, 0);
      await new Promise(resolve => setTimeout(resolve, 20)); // two times a file system tells apart
    }
    await question('ses_other', other);
    call = await question('ses_one', mine, { ...hidden, named: false });
    // Another engine command of the session went to the other folder in between.
    await host.call('ses_one', 'shell', { command: `node ${ENGINE} status --state=${there.state}` });
    await host.call('ses_one', 'shell', { command: `node ${ENGINE} status --state="$RUN"` });
    await answered(host, 'ses_one', call, 'Continue');
    assert.deepEqual([noteIn(other), noteIn(mine)?.answers], [null, 'continue'], `the pointer names ${mine.dir}`);
  }

  // Nothing names one: nothing is recorded, and the log names both.
  clear();
  const lines = await logged(t, async () => {
    await host.call('ses_new', 'shell', { command: `node ${ENGINE} status --state=${there.state}` });
    await host.call('ses_new', 'shell', { command: `node ${ENGINE} status --state="$RUN"` });
    await answered(host, 'ses_new', call, 'Continue');
  });
  assert.deepEqual([noteIn(here), noteIn(there)], [null, null]);
  assert.equal(lines.length, 1, lines.join('\n'));
  for (const run of [here, there]) assert.ok(lines[0].includes(path.basename(run.dir)), lines[0]);

  // One folder by two spellings is one run.
  const link = path.join(folder(t), 'linked');
  fs.symlinkSync(here.root, link, 'dir');
  const linked = await opencode(t, link);
  await linked.call('ses_link', 'shell', { command: `node ${ENGINE} status --state=${here.state}` });
  await linked.call('ses_link', 'shell', { command: `node ${ENGINE} status --state="$RUN"` });
  await answered(linked, 'ses_link', call, 'Continue');
  assert.deepEqual([noteIn(here)?.answers, noteIn(there)], ['continue', null]);
});

test('a session in a folder with no 3.x project, or of 2.x, is given no run: neither a 2.x state file nor its question is taken for one', async t => {
  ownHome(t);
  const run = atApproval(scratch(t));
  const outside = folder(t);
  writeFiles(outside, { [STATE_2X]: MID_PHASE });
  const host = await opencode(t, outside);
  const call = await printed(host, 'ses_other', run);
  const lines = await logged(t, async () => {
    await turnTo(host, 'ses_one', '3.x');
    await host.call('ses_one', 'shell', { command: `node ${ENGINE} status --state=${path.join(outside, STATE_2X)}` });
    await answered(host, 'ses_one', call, 'Continue');
    await turnTo(host, 'ses_other', '2.x');
    await answered(host, 'ses_other', call, 'Continue');
  });
  assert.deepEqual([noteIn(run), recordIn(run).calls[0].used, lines], [null, false, []]);
  assert.deepEqual(Object.keys(contents(path.join(outside, OTHER_DIR))), ['tasks/development/2026-01-05-of-2x/orchestrator-state.yml'], 'nothing is written beside it');
});

const CANCELLED = { status: 'error', error: { _tag: 'Tool.Error', message: 'This non-interactive run cannot ask the user questions, so the question was cancelled. Continue without an answer; make reasonable assumptions and state them.' } };

test('the refusal for a closed or cancelled question still says to stop and that the run needs an interactive session', async t => {
  ownHome(t);
  const run = atApproval(scratch(t));
  const host = await opencode(t, run.root);
  const closing = {
    cancelled: call => host.call('ses_one', 'question', call, CANCELLED),
    closed: async call => {
      await host.call('ses_one', 'question', call, { id: 'call_closed', open: true });
      await host.event('form.created', { form: { id: 'frm_1', sessionID: 'ses_one', metadata: { kind: 'question', tool: { messageID: 'msg_tool', id: 'call_closed' } }, fields: [] } });
      await host.event('form.cancelled', { id: 'frm_1', sessionID: 'ses_one' });
    },
  };
  for (const [how, close] of Object.entries(closing)) {
    await close(await printed(host, 'ses_one', run));
    assert.equal(noteIn(run)?.outcome, 'none', how);
    const { code, stderr } = await engine(host, 'ses_one', ['write-state', `--state=${run.state}`], { stdin: CONTINUE });
    assert.equal(code, 1, how);
    const stop = stderr.search(/Stop here: name the checkpoint, tell the person this needs an interactive OpenCode session and to resume the run in one/);
    assert.ok(stop > 0, stderr);
    assert.ok(stop < stderr.indexOf('resume-check'), 'the way on is only for a person who did answer');
    assert.match(stderr, /opencode run cancels every question/);
    assert.match(stderr, /refused again[^.]*stop/i, 'and it is taken once');
  }
  const row = code => {
    const done = verb(['reference', `--at=references/writing-state.md § When a write is refused § ${code}`]);
    assert.equal(done.code, 0, done.stderr);
    return done.stdout;
  };
  for (const words of [/resume-check --state=/, /interactive OpenCode session/, /Pause here/]) assert.match(row('state-answer-needs-person'), words);
  assert.match(row('state-gate-option-unknown'), /`pause-here` is the exception/);
});

test('finished runs are left out, and with no match only an unfinished run the pointer names is used', async t => {
  ownHome(t);
  const { a, b } = twoRuns(t);
  const host = await opencode(t, a.root);
  const call = await printed(host, 'ses_other', a);
  await printed(host, 'ses_other', b);
  fs.writeFileSync(a.state, fs.readFileSync(a.state, 'utf8').replace(/^ {2}status: in_progress$/m, '  status: completed'));
  await turnTo(host, 'ses_one', '3.x');
  await answered(host, 'ses_one', call, 'Continue');
  assert.deepEqual([noteIn(a), noteIn(b)?.answers], [null, 'continue'], 'the one run still open');

  // A question of the session's own, which no run printed.
  const own = { questions: [{ question: 'Which colour?', header: 'Colour', options: [{ label: 'Red' }, { label: 'Blue' }] }] };
  const pointAt = (sessionID, run) => writeFiles(a.root, { [`${PROJECT_DIR}/display/sessions/${sessionID}.json`]: JSON.stringify({ version: 1, run_dir: run.dir }) });
  const lines = await logged(t, async () => {
    fs.rmSync(path.join(b.dir, '.ask.result.json'));
    await answered(host, 'ses_one', own, 'Red');
    assert.deepEqual([noteIn(a), noteIn(b)], [null, null], 'no pointer: no run');
    pointAt('ses_one', a);
    await answered(host, 'ses_one', own, 'Red');
    assert.deepEqual([noteIn(a), noteIn(b)], [null, null], 'a pointer to a finished run: no run');
    pointAt('ses_one', b);
    await answered(host, 'ses_one', own, 'Red');
    assert.equal(noteIn(a), null);
    assert.deepEqual([noteIn(b).outcome, noteIn(b).questions], ['person', []], 'an answer, and none to a question the run printed');
  });
  assert.deepEqual(lines, [], 'a question of the session\'s own is nothing to report');
});

test('a review brief lists the project folders of both versions as left out', t => {
  const { root } = scratch(t);
  git(root, 'init', '--quiet');
  writeFiles(root, { 'app.js': 'one\n' });
  git(root, 'add', 'app.js');
  git(root, 'commit', '--quiet', '-m', 'start');
  writeFiles(root, { 'app.js': 'two\n', [STATE_2X]: MID_PHASE });
  const dir = path.join(root, PROJECT_DIR, 'tasks/development/2026-01-05-sample');
  const done = verb(['review-brief', `--task-path=${dir}`, '--base=HEAD'], '', {}, root);
  assert.equal(done.code, 0, done.stdout + done.stderr);
  const brief = readJson(done.stdout.split('\n')[0].trim());
  assert.deepEqual(brief.excluded, [`${PROJECT_DIR}/**`, `${OTHER_DIR}/**`]);
  assert.doesNotMatch(JSON.stringify(brief.changed), /\.maister/);
});

/** Every file below `dir`, by its path, with the SHA-256 of its content. */
const contents = dir => Object.fromEntries(fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => path.join(entry.parentPath ?? entry.path, entry.name))
  .sort()
  .map(file => [path.relative(dir, file).split(path.sep).join('/'), createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));

test('both bundles copied by hand into one configuration folder load side by side: no warning, each name its own, the 2.x mockup server where its rules say, nothing written there', async t => {
  const config = ownHome(t);
  assert.ok(config.includes(' '), 'a configuration folder with a space in its path');
  for (const part of ['agents', 'commands', 'skills', 'plugins']) fs.cpSync(path.join(process.env.MAISTER2_BUNDLE, part), path.join(config, part), { recursive: true });
  const three = path.join(config, 'plugins/maister3');
  fs.cpSync(PLUGIN, three, { recursive: true });
  const installed = contents(config);
  // OpenCode's runtime takes the types out as it loads; Node is given that as a second file beside the copy.
  const stripped = path.join(config, 'plugins', OTHER_PLUGIN, 'index.mjs');
  fs.writeFileSync(stripped, stripTypeScriptTypes(fs.readFileSync(path.join(config, 'plugins', OTHER_PLUGIN, 'index.ts'), 'utf8')));
  const { default: two } = await import(pathToFileURL(stripped).href);
  const { default: copy } = await plugin('plugin.mjs', three);

  const lines = await logged(t, async () => {
    const host = await opencode(t, scratch(t).root, [two, copy]);
    // The hidden model copies (`--<slug>`) depend on settings, so they are not counted.
    const registered = Object.fromEntries(Object.entries(host.registered).map(([kind, names]) => [kind, [...names].filter(name => !name.includes('--'))]));
    assert.deepEqual([registered.command.length, registered.skill.length, registered.agent.length], [21, 22, 29], '3.x registers its own');
    for (const name of Object.values(registered).flat()) assert.match(name, /^maister3-/);
    const files = part => fs.readdirSync(path.join(config, part)).filter(name => name.startsWith('maister'));
    assert.deepEqual(['commands', 'skills', 'agents'].map(part => files(part).length), [5, 17, 25], 'and 2.x lies beside it');
    for (const part of ['commands', 'skills', 'agents']) for (const name of files(part)) assert.match(name, /^maister-/, part);

    assert.equal(both(await host.request('ses_new')), GIVEN.none);
    const mockup = await host.request('ses_two', { messages: [message('msg_1', attached('maister-mockup-studio'), 'Draw the login screen')] });
    assert.equal(both(mockup), GIVEN['2.x']);
    assert.ok(mockup.two.join('\n').includes(config), 'the rules name the folder the files were copied into');
    // What the skill asks to run, with the placeholder replaced by that folder, is there.
    const studio = path.join(config, 'skills/maister-mockup-studio');
    const texts = fs.readdirSync(studio, { recursive: true }).filter(name => name.endsWith('.md')).map(name => fs.readFileSync(path.join(studio, name), 'utf8'));
    const servers = [...texts.join('\n').matchAll(/__MAISTER_OPENCODE_CONFIG_DIR__(\/[^\s"'`]*server\/index\.mjs)/g)].map(match => config + match[1]);
    assert.ok(servers.length > 0, 'the skill names its server by the placeholder');
    for (const server of servers) assert.ok(fs.statSync(server).isFile(), server);

    const own = await host.request('ses_three', { messages: [message('msg_2', commandText('3.x', 'maister3-work'), 'Do it')] });
    assert.equal(both(own), GIVEN['3.x']);
    assert.ok(own.three.join('\n').includes(three), 'and 3.x names the folder it was copied to');
  });
  assert.deepEqual(lines, [], 'no plugin error and no warning about the other');
  fs.rmSync(stripped);
  assert.deepEqual(contents(config), installed, 'no file changed or added, no opencode.json and no AGENTS.md');
});

test('one run from its start to a checkpoint, paused, resumed in a new session and answered, through the plugin', async t => {
  ownHome(t);
  const run = atApproval(scratch(t));
  const host = await opencode(t, run.root);
  const resumeCommand = `/maister3-run ${path.relative(run.root, run.dir).split(path.sep).join('/')}`;

  const call = await printed(host, 'ses_first', run);
  assert.ok(call.questions[0].options.some(option => option.label === 'Pause here'));
  const retyped = { questions: [{ ...call.questions[0], header: 'Retyped' }] };
  assert.deepEqual(await answered(host, 'ses_first', retyped, 'Pause here'), call, 'the engine\'s question is what the person sees');
  assert.equal(noteIn(run).answers, 'pause-here');
  const refused = await engine(host, 'ses_first', ['write-state', `--state=${run.state}`], { stdin: CONTINUE });
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /the person chose Pause here/);
  assert.equal(approvalOf(run), 'pending');
  assert.equal(readState(run).task.status, 'in_progress');

  const resumed = await host.request('ses_second', { messages: [message('msg_1', commandText('3.x', 'maister3-run'), resumeCommand)] });
  assert.equal(both(resumed), GIVEN['3.x']);
  const check = await engine(host, 'ses_second', ['resume-check', `--state=${run.state}`, '--no-open']);
  assert.equal(check.code, 0, check.stdout + check.stderr);
  const again = await printed(host, 'ses_second', run);
  assert.deepEqual(again, call, 'the same question');
  await answered(host, 'ses_second', again, 'Continue');
  assert.equal(noteIn(run).answers, 'continue');
  const accepted = await engine(host, 'ses_second', ['write-state', `--state=${run.state}`], { stdin: CONTINUE });
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.equal(approvalOf(run), 'completed');
  const [decision] = readState(run).node_summaries.approval.decisions;
  assert.deepEqual([decision.option, decision.by, decision.answered_by], ['continue', 'operator', OPERATOR]);
});

// ---- carried over from the port: the guard -------------------------------------------------------------

/** One shell action as OpenCode asks for it. */
const evaluate = (host, agent, command) => host.fire('permission.evaluate', { sessionID: 'ses_child', agent, action: 'shell', resources: [command], effect: 'allow' });

test('the guard refuses every POSIX, PowerShell and cmd form for a maister3- subagent and its copy, and denies a maister3- shell call it cannot read', async t => {
  ownHome(t);
  const host = await opencode(t, scratch(t).root);
  const forms = [
    'git stash', 'git reset --hard HEAD', 'git checkout .', 'git clean -fd', 'git push --force', 'rm -rf build',
    'Remove-Item -Recurse -Force build', 'ri -rec -forc build', 'powershell -Command "Remove-Item -Recurse -Force build"',
    'rd /s /q build', 'del /s /q *.tmp', 'cmd /c "rmdir /S /Q build"',
  ];
  for (const agent of ['maister3-task-group-implementer', 'maister3-task-group-implementer--opencode-big-pickle']) {
    for (const command of forms) {
      const asked = await evaluate(host, agent, command);
      assert.deepEqual([asked.effect, asked.message], ['deny', `Destructive command blocked for agent '${agent}': ${command}`]);
    }
    for (const resources of [undefined, [], [42], 'rm -rf build', [{ command: 'rm -rf build' }]]) {
      const unread = await host.fire('permission.evaluate', { sessionID: 'ses_child', agent, action: 'shell', resources, effect: 'ask' });
      assert.equal(unread.effect, 'deny', `${agent} / ${JSON.stringify(resources)}`);
      assert.match(unread.message, /cannot be read/);
    }
  }
});

test('the guard lets maister3-test-suite-runner, its copy, the main session and other agents through, and leaves other evaluations untouched', async t => {
  ownHome(t);
  const host = await opencode(t, scratch(t).root);
  for (const agent of ['maister3-test-suite-runner', 'maister3-test-suite-runner--lm-qwen', 'build', 'general', 'my-own-agent']) {
    const asked = await evaluate(host, agent, 'git clean -fd');
    assert.deepEqual([asked.effect, asked.message], ['allow', undefined], agent);
  }
  assert.equal((await evaluate(host, 'maister3-task-group-implementer', 'git status')).effect, 'allow');
  const other = await host.fire('permission.evaluate', { sessionID: 'ses_child', agent: 'maister3-task-group-implementer', action: 'edit', resources: ['rm -rf build'], effect: 'ask' });
  assert.deepEqual([other.effect, other.message], ['ask', undefined]);
});

// ---- carried over from the port: the shell's session, the hand-over and the answer notes ---------------

test('a shell gets MAISTER_SESSION_ID only for a matching, well-formed session id, and MAISTER_OPENCODE_BIN when the plugin runs in OpenCode', t => {
  const { root: dir } = scratch(t);
  const binary = '/opt/opencode/bin/opencode';
  let now = 1_000_000;
  const jobs = createJobs({ ctx: {}, project: dir, execPath: binary, now: () => now });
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
  assert.equal(shell('echo 2').MAISTER_SESSION_ID, undefined, 'nor for the second shell, which may be either\'s');
  before('ses_old', 'echo 3');
  now += 10 * 60 * 1000;
  assert.equal(shell('echo 3').MAISTER_SESSION_ID, undefined, 'an entry kept too long is forgotten');
  for (let i = 0; i < 1000; i += 1) before('ses_many', `echo many ${i}`);
  assert.equal(shell('echo many 999').MAISTER_SESSION_ID, 'ses_many', 'the list stays bounded and keeps the newest');
  assert.equal(shell('echo many 0').MAISTER_SESSION_ID, undefined, 'the oldest dropped');

  const node = createJobs({ ctx: {}, project: dir, execPath: process.execPath });
  const env = {};
  node.shellCreate({ command: 'x', cwd: dir, env });
  assert.equal(env.MAISTER_OPENCODE_BIN, undefined, 'not OpenCode\'s executable: not set');
  assert.doesNotThrow(() => jobs.shellCreate({ command: 'x', cwd: dir }), 'a payload with no env fails open');
});

const yesNo = question => ({ question, header: 'Pick', options: [{ label: 'Yes (Recommended)', description: 'y' }, { label: 'No', description: 'n' }], multiple: false });
const SCOPE = { question: 'How wide?', header: 'Scope', options: [{ label: 'Wide', description: 'all of it' }, { label: 'Narrow', description: 'one part' }], multiple: false };

/** A run folder with its state and its record of printed calls, both written `ageMs` ago. */
function recorded(root, name, calls, { ageMs = 1000 } = {}) {
  const run = taskFolder(root, { name });
  writeFiles(run.dir, { 'orchestrator-state.yml': 'workflow: {}\n', '.ask.json': `${JSON.stringify({ calls: calls.map(entry => ({ ...entry, used: false })) }, null, 2)}\n` });
  const at = new Date(Date.now() - ageMs);
  for (const file of ['orchestrator-state.yml', '.ask.json']) fs.utimesSync(path.join(run.dir, file), at, at);
  return run;
}
const usedMarks = run => recordIn(run).calls.map(entry => entry.used);
/** The session runs the engine on `run`, which names the run its next question belongs to. */
const works = (host, sessionID, run) => host.call(sessionID, 'shell', { command: `node "${ENGINE}" gate-brief --state=${run.state} --node=approval --ask` });

test('the hand-over acts only for the main session, on a fresh matching record, once per call, first unused first', async t => {
  ownHome(t);
  const { root: dir } = scratch(t);
  const calls = [
    { call: { questions: [yesNo('Keep the cache?')] }, ids: ['cache'], options: [['yes', 'no']] },
    { call: { questions: [yesNo('Keep the logs?')] }, ids: ['logs'], options: [['yes', 'no']] },
  ];
  const run = recorded(dir, '2026-12-10-set', calls);
  const old = recorded(dir, '2026-12-10-stale', [{ call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] }], { ageMs: 11 * 60 * 1000 });
  const host = await opencode(t, dir);
  await host.event('session.created', { sessionID: 'ses_main' });
  await host.event('session.created', { sessionID: 'ses_child', parentID: 'ses_main' });
  const retyped = () => ({ questions: [{ ...yesNo('keep?'), options: [{ label: 'yes (recommended)' }, { label: 'NO' }] }] });
  const ask = (input, options) => host.call(options?.agent ? 'ses_child' : 'ses_main', 'question', input, { open: true, ...options });

  await works(host, 'ses_main', old);
  assert.equal((await ask({ questions: [{ ...SCOPE, question: 'retyped' }] })).questions[0].question, 'retyped', 'a stale record is never handed over');
  await works(host, 'ses_main', run);
  assert.deepEqual(await ask(retyped(), { agent: 'maister3-code-risk-review' }), retyped(), 'a subagent\'s call is left alone');
  assert.equal((await ask({ questions: [{ ...SCOPE, options: [{ label: 'Wide' }] }] })).questions[0].options.length, 1, 'other labels are another question');
  assert.deepEqual(usedMarks(run), [false, false]);

  assert.deepEqual(await ask(retyped()), calls[0].call);
  assert.deepEqual(usedMarks(run), [true, false]);
  assert.deepEqual(await ask(retyped()), calls[1].call, 'the next unused call with the same options');
  assert.ok(fs.existsSync(path.join(run.dir, '.ask.used.json')), 'the record is used up');
  assert.deepEqual(await ask(retyped()), retyped(), 'each call once');
});

test('answer notes: a person\'s answers, a dismissal from form.cancelled and a cancellation, merged per call', async t => {
  ownHome(t);
  const { root: dir } = scratch(t);
  const run = recorded(dir, '2026-12-10-merge', [
    { call: { questions: [SCOPE] }, ids: ['scope'], options: [['wide', 'narrow']] },
    { call: { questions: [yesNo('Keep the logs?')] }, ids: ['logs'], options: [['yes', 'no']] },
  ]);
  const host = await opencode(t, dir);
  await works(host, 'ses_main', run);
  const answers = (...given) => ({ result: { output: { answers: given }, metadata: { answers: given } } });

  await host.call('ses_main', 'question', { questions: [{ ...SCOPE, question: 'How wide, retyped?' }] }, answers(['Narrow']));
  const half = noteIn(run);
  assert.deepEqual([half.outcome, half.answers, half.questions], ['none', undefined, ['scope']], 'page 1 answered, page 2 not asked yet: none, so page 2 is not covered');
  assert.deepEqual([half.parts[0].outcome, half.parts[0].answers], ['person', { scope: 'narrow' }], 'page 1\'s part kept, mapped to its option id');

  await host.call('ses_main', 'question', { questions: [yesNo('Keep the logs?')] }, { id: 'call_p2', open: true });
  await host.event('form.created', { form: { id: 'frm_2', sessionID: 'ses_main', title: 'Questions', metadata: { kind: 'question', tool: { messageID: 'msg_tool', id: 'call_p2' } }, fields: [] } });
  await host.event('form.cancelled', { id: 'frm_2', sessionID: 'ses_main' });
  assert.equal(noteIn(run).outcome, 'none', 'page 2 dismissed: none, though page 1 was answered');

  await host.call('ses_main', 'question', { questions: [yesNo('Keep the logs?')] }, answers(['my own words']));
  const merged = noteIn(run);
  assert.equal(merged.outcome, 'person', 'asked again and answered: the person\'s answer covers both pages');
  assert.deepEqual(merged.questions, ['scope', 'logs']);
  assert.deepEqual(merged.answers, { scope: 'narrow', logs: 'my own words' });
  assert.deepEqual(merged.typed, ['logs']);
  assert.equal('host' in merged, false, 'host is never written');

  await host.fire('tool.execute.after', { tool: 'question', sessionID: 'ses_main', status: 'completed' }); // a payload it cannot tie fails open
});

// ---- carried over from the port: the questions the engine prints ----------------------------------------

const RECOMMENDED = ' (Recommended)';
const WORKFLOWS = path.join(PLUGIN, 'skills/workflow-engine/workflows');
const { QUESTION_LINE } = await plugin('skills/workflow-engine/scripts/lib/ask-record.mjs');
const { questionCallOf } = await plugin('skills/workflow-engine/scripts/lib/checkpoint.mjs');
const gateBrief = (run, node, ...flags) => {
  const done = verb(['gate-brief', `--state=${run.state}`, `--node=${node}`, ...flags]);
  assert.equal(done.code, 0, done.stdout + done.stderr);
  return done.stdout;
};
/** The printed output split into its lines above the call and the call below the first blank line. */
const split = text => { const at = text.indexOf('\n\n'); return { lines: text.slice(0, at).split('\n'), call: JSON.parse(text.slice(at + 2)) }; };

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

/** A run of a checkpoint whose revise carries two suggestions and whose continue is recommended. */
function atDraftGate(t) {
  const run = scratch(t);
  freeze(run, { definition: path.join(FIXTURES, 'pause/checkpoints.yml') });
  write(run, {
    nodes: { draft: { status: 'completed' } },
    node_summaries: {
      draft: {
        summary: 'The draft is written.', recommends: { option: 'polish-fully', reason: 'Nothing blocks a full polish' },
        risks: [{ risk: 'Tags are assumed lowercase', tag: 'open', change: 'Fold tag case on input' }, { risk: 'No migration is assumed', tag: 'open', change: 'Backfill old notes' }],
      },
    },
  });
  return run;
}
/** A question set of `count` single-choice questions, the second option of each recommended, asked by a running step. */
function askSet(t, count) {
  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'running' } } });
  const file = path.join(run.dir, '.state-patch.json');
  fs.writeFileSync(file, JSON.stringify({
    questions: Array.from({ length: count }, (_, index) => ({
      id: `pick-${index + 1}`, question: `Which shape for part ${index + 1}?`, header: `Part ${index + 1}`,
      options: [
        { id: `plain-${index + 1}`, label: 'Plain', description: 'Keeps it as it is' },
        { id: `tidy-${index + 1}`, label: 'Tidy', description: 'Tidies it first', recommended: true },
      ],
    })),
  }));
  return { run, file, stdout: gateBrief(run, 'analysis', '--ask', `--patch-file=${file}`) };
}

test('a checkpoint\'s call: one question, the recommended option first and marked, no preview; the profile, the question line and the record are OpenCode\'s by default', t => {
  const run = atDraftGate(t);
  const picker = JSON.parse(gateBrief(run, 'draft-approval', '--json'));
  assert.equal(picker.picker, 'opencode');
  const plain = JSON.parse(gateBrief(run, 'draft-approval', '--json', '--picker=plain'));
  // With "Pause here" beside a revise there is no room for a More details option, so the question offers it.
  assert.equal(picker.question, `${plain.question} Type "details" for the full brief.`, 'the glance, then the ask: the plain profile\'s question');
  assert.ok(picker.options.every(option => !Object.hasOwn(option, 'preview')));

  const asked = gateBrief(run, 'draft-approval', '--ask');
  assert.equal(asked, gateBrief(run, 'draft-approval', '--ask', '--picker=opencode'));
  const { lines, call } = split(asked);
  assertQuestionCall(call);
  assert.deepEqual(call, questionCallOf(picker));
  const [question] = call.questions;
  assert.deepEqual([question.header, question.multiple], [picker.header, false]);
  assert.deepEqual(question.options.map(option => option.label.endsWith(RECOMMENDED)), question.options.map((_, index) => index === 0));
  assert.equal(lines[0], QUESTION_LINE.opencode);
  const target = `--state=${run.state} --node=draft-approval`;
  assert.ok(lines.some(line => line.startsWith('answer ') && line.endsWith(`ask its note before anything is written, as this prints it — gate-brief ${target} --ask --picker=opencode --note=redo-draft`)), lines.join('\n'));
  assert.ok(lines.some(line => line.startsWith(`answer ${JSON.stringify(question.options[0].label)}: record it through write-state --next: `)), lines.join('\n'));
  const [entry] = recordIn(run).calls;
  assert.deepEqual(entry, { call, ids: ['decision'], options: [picker.options.map(option => option.id)], used: false });

  // A revise's note: its one question is `note`, its options the notes each suggestion sends.
  fs.writeFileSync(path.join(run.dir, '.ask.result.json'), '{"outcome":"person","questions":["decision"]}\n');
  const note = split(gateBrief(run, 'draft-approval', '--ask', '--note=redo-draft')).call;
  assertQuestionCall(note);
  assert.equal(note.questions[0].multiple, true, 'a note takes any of its suggestions');
  const [noted] = recordIn(run).calls;
  assert.deepEqual([noted.ids, noted.options[0].length], [['note'], 2]);
  assert.equal(noteIn(run), null, 'a recorded question retires the earlier note');
  assert.ok(fs.existsSync(path.join(run.dir, '.ask.result.used.json')));
});

test('a question set of six prints two consecutive calls of four and two, in set order, the ids kept in the record', t => {
  const { run, file, stdout } = askSet(t, 6);
  assert.ok(stdout.startsWith(`${QUESTION_LINE.opencode}\n`));
  const calls = stdout.split(/^call \d of 2:\n/m).slice(1).map(text => JSON.parse(text));
  assert.deepEqual(calls.map(call => call.questions.map(question => question.header)), [['Part 1', 'Part 2', 'Part 3', 'Part 4'], ['Part 5', 'Part 6']], stdout);
  for (const call of calls) assertQuestionCall(call);
  assert.deepEqual(calls[0].questions[0].options.map(option => option.label), ['Tidy (Recommended)', 'Plain'], 'the recommended option first');
  assert.ok(stdout.includes('answer to pick-6: "Tidy (Recommended)" is tidy-6, "Plain" is plain-6'), stdout);
  const record = recordIn(run);
  assert.deepEqual(record.calls.map(entry => entry.call), calls);
  assert.deepEqual(record.calls.map(entry => entry.ids), [['pick-1', 'pick-2', 'pick-3', 'pick-4'], ['pick-5', 'pick-6']]);
  assert.deepEqual(record.calls[1].options, [['tidy-5', 'plain-5'], ['tidy-6', 'plain-6']]);
  assert.ok(record.calls.every(entry => entry.used === false));
  assert.equal(fs.existsSync(file), false, 'the set has become the calls');
});

test('answer evidence: an answer after a dismissed or cancelled question is refused, a person\'s is recorded as theirs', t => {
  const outcome = (run, note) => { writeFiles(run.dir, { '.ask.result.json': JSON.stringify({ at: new Date().toISOString(), questions: ['decision'], ...note }) }); return verb(['write-state', `--state=${run.state}`], CONTINUE); };
  const dismissed = atApproval(scratch(t));
  const refused = outcome(dismissed, { outcome: 'none' });
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^state-answer-needs-person: /m);
  assert.match(refused.stderr, /a dismissed, cancelled or failed question — opencode run cancels every question, since it cannot ask — or one never asked with the tool leaves none/);
  assert.match(refused.stderr, /tell the person this needs an interactive OpenCode session and to resume the run in one, then ask it again with the question tool from its brief/);
  assert.doesNotMatch(refused.stderr, /Copilot/, 'OpenCode\'s refusal names no other host');
  assert.equal(approvalOf(dismissed), 'pending');

  const person = atApproval(scratch(t));
  const accepted = outcome(person, { outcome: 'person', answers: { decision: 'continue' } });
  assert.equal(accepted.code, 0, accepted.stderr);
  const [kept] = readState(person).node_summaries.approval.decisions;
  assert.deepEqual([kept.by, kept.answered_by], ['operator', OPERATOR]);
});

test('a set split over two calls: page 1 answered and page 2 never asked covers no page-2 answer; page 2 answered, it is the person\'s', t => {
  // A copy of the plugin that carries the policy which holds the second question for a person's approval.
  const root = pluginCopy(t);
  writeFiles(root, { 'skills/workflow-engine/policy/autonomy-policy.json': fs.readFileSync(path.join(FIXTURES, 'pause/held-policy.json'), 'utf8') });
  const run = scratch(t);
  const send = patch => runScript(engineOf(root), ['write-state', `--state=${run.state}`], patch);
  const sent = patch => { const done = send(patch); assert.equal(done.code, 0, done.stderr); };
  sent(freezePatch({ definition: path.join(FIXTURES, 'pause/held.yml'), orchestrator: { options: { ceiling: 'advice' } } }).patch);
  sent({ nodes: { outline: { status: 'completed' } }, node_summaries: { outline: { summary: 'Outlined.' } } });
  sent({ nodes: { 'outline-approval': { status: 'completed' } }, node_summaries: { 'outline-approval': { decisions: [{ option: 'continue-past-outline' }] } } });
  sent({ nodes: { choosing: { status: 'running' } } });

  const page = (id, question) => ({ call: { questions: [{ question, header: id, options: [{ label: 'Option A', description: 'the first' }, { label: 'Option B', description: 'the second' }], multiple: false }] }, ids: [id], options: [['option-a', 'option-b']], used: false });
  const calls = [page('quick-choice', 'Which quick choice?'), page('finish-choice', 'Which finish?')];
  writeFiles(run.dir, { '.ask.json': JSON.stringify({ calls }) });
  const result = { tool: 'question', status: 'completed', result: { output: { answers: [['Option A']] } } };
  const pick = { node_summaries: { choosing: { decisions: [{ decision: 'Option A', by: 'operator', question_id: 'finish-choice', question: 'Which finish?', answer: 'Option A' }] } } };

  assert.deepEqual(recordOpencodeAnswer({ root: run.root, call: calls[0].call, result }), [run.dir]);
  const before = fs.readFileSync(run.state, 'utf8');
  const refused = send(pick);
  assert.equal(refused.code, 1, refused.stdout + refused.stderr);
  assert.match(refused.stderr, /^state-answer-needs-person: /m);
  assert.match(refused.stderr, /records an answer to finish-choice, which the run's policy classes for approval/);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before, 'nothing was written');

  recordOpencodeAnswer({ root: run.root, call: calls[1].call, result });
  sent(pick);
  const [kept] = readState(run).node_summaries.choosing.decisions;
  assert.deepEqual([kept.question_id, kept.by, kept.answered_by], ['finish-choice', 'operator', OPERATOR]);
});

test('a brief prints the OpenCode line, the note call and the question, and records it; ask with: takes its OpenCode form', t => {
  const run = atDraftGate(t);
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=draft-approval']);
  assert.equal(brief.code, 0, brief.stderr);
  const lines = brief.stdout.split('\n');
  const target = `--state=${run.state} --node=draft-approval`;
  assert.ok(lines.includes(QUESTION_LINE.opencode), brief.stdout);
  assert.ok(lines.some(line => line.endsWith(`gate-brief ${target} --ask --picker=opencode --note=redo-draft`)), brief.stdout);
  assert.ok(lines.includes(`ask again: gate-brief ${target} --ask --picker=opencode`), brief.stdout);
  const call = JSON.parse(brief.stdout.slice(brief.stdout.lastIndexOf('\n{\n') + 1));
  assertQuestionCall(call);
  assert.deepEqual(recordIn(run).calls[0].call, call);

  // A step that asks in session is told how, in the question tool's words.
  const asking = scratch(t);
  freeze(asking, { definition: path.join(WORKFLOWS, 'development.yml'), inputs: { task_description: 'Add a page' } });
  const inSession = verb(['node-brief', `--state=${asking.state}`, '--node=gap-analysis']).stdout.split('\n');
  const at = inSession.findIndex(line => line.startsWith('asks (in session): '));
  assert.ok(at > 0, inSession.join('\n'));
  assert.match(inSession[at + 1], /^ask with: write each question set to /);
  assert.match(inSession[at + 1], /gate-brief --state=\S+ --node=gap-analysis --ask --patch-file=/);
  assert.match(inSession[at + 1], /pass each call it prints to the question tool whole, one after another/);
  assert.doesNotMatch(inSession[at + 1], /requestedSchema/, 'OpenCode\'s call carries no form');
});

test('a decision area: the write-up in the question, its options without previews, recorded under the area\'s question id', t => {
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  const { patch, graph } = freezePatch({ definition: path.join(WORKFLOWS, 'research.yml'), inputs: { question: 'Where do shared calendars live?' } });
  write(run, patch);
  const source = '# Solution exploration\n\n## Storage\n\nSame database or a service of its own.\n';
  const alternative = (id, title, description, pro, con) => ({ id, title, description, pros: [pro], cons: [con], key_pro: pro, key_con: con });
  writeFiles(run.dir, {
    'outputs/solution-exploration.md': source,
    'outputs/decision-areas.json': JSON.stringify({
      version: 1,
      source: { path: 'outputs/solution-exploration.md', sha256: createHash('sha256').update(source).digest('hex') },
      areas: [{
        id: 'storage', area: 'Storage', question: 'Where do shared calendars live?', why: 'It fixes what a later migration costs.', depends_on: [],
        recommendation: { alternative: 'same-db', reason: 'Reuses the schema with no new service' },
        alternatives: [
          alternative('same-db', 'Same database', 'Add a table beside the calendars.', 'No new service', 'Couples the schemas'),
          alternative('own-service', 'Own service', 'Run sharing as its own service.', 'Scales alone', 'One more deploy'),
        ],
      }],
    }),
  });
  const node = graph.nodes.find(each => each.id === 'solution-convergence');
  assert.ok(node, 'the research workflow still settles its areas in one step');
  // Only a running step asks, from the file a completed one left. The state says so directly: the steps before play no part.
  const state = fs.readFileSync(run.state, 'utf8');
  const running = state.replace(/(?<=solution-generation: \{kind: \w+, status: )pending/, 'completed').replace(/(?<=solution-convergence: \{kind: direct, status: )pending/, 'running');
  assert.equal(running.length, state.length + 'completed'.length - 'pending'.length, 'both were found');
  fs.writeFileSync(run.state, running);
  const area = (...flags) => verb(['area-brief', `--state=${run.state}`, '--node=solution-convergence', '--area=storage', ...flags]);
  const picked = area('--json');
  assert.equal(picked.code, 0, picked.stderr);
  const picker = JSON.parse(picked.stdout);
  assert.equal(picker.picker, 'opencode', picked.stdout);
  const plain = JSON.parse(area('--json', '--picker=plain').stdout);
  for (const line of plain.question.split('\n')) assert.ok(picker.question.split('\n').includes(line), `${line} is in the question`);
  assert.ok(picker.options.every(option => !Object.hasOwn(option, 'preview')));

  const { lines, call } = split(area('--ask').stdout);
  assertQuestionCall(call);
  assert.equal(lines[0], QUESTION_LINE.opencode);
  const recommended = picker.options.find(option => option.recommended);
  assert.ok(lines.includes(`answer ${JSON.stringify(recommended.label)}: record it under ${picker.question_id} as option ${recommended.id}`), lines.join('\n'));
  assert.ok(lines.some(line => line.startsWith('answer "More details": never recorded — run area-brief ') && line.includes('--area=storage --ask --details')), lines.join('\n'));
  const [entry] = recordIn(run).calls;
  assert.deepEqual([entry.call, entry.ids, entry.options], [call, [picker.question_id], [picker.options.map(option => option.id)]]);
});
