/**
 * Paths of the Maister 3.x bundle: the plugin's folder is written `<plugin root>` in every shipped
 * text and filled in memory, by the plugin at registration and by the engine when it prints. Run
 * through tests/test_opencode_v3_paths.py, which names the bundle in MAISTER3_BUNDLE and the
 * changes folder in MAISTER3_KIT.
 *
 * The tests of the second half are the registration, session rule and refresh cases of the OpenCode
 * port's opencode-plugin.test.mjs, with the names of 3.x.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { register } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  FIXTURES, PLUGIN, PROJECT_DIR, engineOf, folder, freezePatch, isolated, lib, plugin, run as runScript,
  scratch, snapshot, writeFiles,
} from './opencode_v3_engine.mjs';

// OpenCode serves this module itself; here its `define` returns what it is given, as 2.5.1's does.
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@opencode/plugin') return { url: 'data:text/javascript,export const Plugin = { define: definition => definition };', shortCircuit: true };
  return next(specifier, context);
}`)}`);

const { default: entry } = await plugin('plugin.mjs');
const { createJobs } = await plugin('jobs.mjs');
const { fillPluginRoot, pluginRootLine, quotedPath } = await plugin('lib/host-env.mjs');
const { sessionRules } = await plugin('hooks/skill-invocation-reminder.mjs');
const { compactReminder } = await plugin('hooks/post-compact-reminder.mjs');
const { checkBundle } = await import(pathToFileURL(path.join(process.env.MAISTER3_KIT, 'platform', 'bundle-check.mjs')).href);

/** The messages of a session that uses Maister 3.x, by a command it ran: only such a session gets the full rules. */
const SIGN = [{ id: 'msg_1', role: 'user', content: [{ type: 'text', text: '<!-- Maister 3.x command: maister3-work -->' }] }];

const REGISTRY = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'registry.json'), 'utf8'));
const NODE_BRIEF = path.join(FIXTURES, 'node-brief.yml');
const ENGINE_SCRIPT = 'skills/workflow-engine/scripts/workflow.mjs';
/** Shipped text names the plugin's folder in these two spellings. */
const UNFILLED = /<plugin[ _]root>/;
/** A folder name with a space, letters of other languages and an apostrophe. */
const ODD = "d'Artagnan Żółć 東京";

const settle = () => new Promise(resolve => setImmediate(resolve));

/** A throwaway home for this process, so that no global folder of the person running it is read. */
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
  return { home, user: path.join(set.XDG_CONFIG_HOME, 'opencode') };
}

function project(t, { tasks = true } = {}) {
  const root = folder(t, 'maister3 project ');
  if (tasks) fs.mkdirSync(path.join(root, PROJECT_DIR, 'tasks'), { recursive: true });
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

/** A stand-in OpenCode: the drafts, hooks, events and prompts the plugin touches. `skills` and `agents` exist already, from another source. */
function standIn(dir, { skills = [], agents = [] } = {}) {
  const host = {
    skills: new Map(skills.map(id => [id, { id, name: id, description: 'theirs', content: 'their body' }])),
    agents: new Map(agents.map(id => [id, { ...defaultAgent(id), system: 'their system' }])),
    commands: new Map(),
    hooks: new Map(),
    prompts: [],
    events: eventStream(),
  };
  const transform = make => async edit => {
    const added = new Set();
    edit(make(added));
    return { dispose: () => { for (const id of added) { host.skills.delete(id); host.agents.delete(id); } } };
  };
  const hook = kind => async (name, fn) => { host.hooks.set(`${kind}.${name}`, fn); };
  host.ctx = {
    location: { directory: dir },
    skill: { transform: transform(added => ({ list: () => [...host.skills.values()], add: info => { host.skills.set(info.id, info); added.add(info.id); } })) },
    agent: {
      transform: transform(added => ({
        list: () => [...host.agents.values()],
        update: (id, fn) => {
          const agent = host.agents.get(id) ?? defaultAgent(id);
          fn(agent);
          if (!host.agents.has(id)) added.add(id);
          host.agents.set(id, agent);
        },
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

/** The plugin of `from` set up on a stand-in OpenCode in the project `dir`. */
async function started(t, dir, options, from = entry) {
  const host = standIn(dir, options);
  const dispose = await from.setup(host.ctx);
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

/** Every file and folder below `dir`, `dir` included. */
const everyPath = dir => [dir, ...fs.readdirSync(dir, { recursive: true }).map(name => path.join(dir, name))];

/** A copy of the plugin in a folder named `place`, read-only when asked, and removed after the test. */
function copyIn(t, place, { readOnly = false } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister3-paths-')));
  const root = path.join(base, place, 'maister3');
  const writable = on => { for (const each of everyPath(root)) fs.chmodSync(each, fs.statSync(each).isDirectory() ? (on ? 0o755 : 0o555) : (on ? 0o644 : 0o444)); };
  t.after(() => {
    if (readOnly) writable(true);
    fs.rmSync(base, { recursive: true, force: true });
  });
  fs.cpSync(PLUGIN, root, { recursive: true });
  if (readOnly) writable(false);
  return root;
}

/** Every text a plugin registered, by what holds it; a command's text is what it sends when nothing is typed. */
async function registeredTexts(host) {
  const texts = new Map();
  for (const skill of host.skills.values()) texts.set(skill.id, skill.content);
  for (const agent of host.agents.values()) texts.set(`agent ${agent.id}`, agent.system);
  for (const command of host.commands.values()) {
    await command.execute({ sessionID: 'ses_1', prompt: { text: '' } });
    texts.set(`command ${command.name}`, host.prompts.pop().text);
  }
  return texts;
}

/** What a shell makes of `command`, from an empty folder. */
const inShell = (t, command) => spawnSync('sh', ['-c', command], { cwd: folder(t), encoding: 'utf8', env: isolated() });

// ---- the plugin's folder in every text --------------------------------------------------------------

test('a path is written bare, in double quotes or in single quotes by what it holds, always with forward slashes', t => {
  const table = {
    '/home/anna/.config/opencode/plugins/maister3': '/home/anna/.config/opencode/plugins/maister3',
    '/home/Żółć/東京/हिन्दी/v1.2_x-y:z+a@b~c': '/home/Żółć/東京/हिन्दी/v1.2_x-y:z+a@b~c',
    'C:\\Users\\RUNNER~1\\maister3': 'C:/Users/RUNNER~1/maister3',
    '/home/anna b/maister3': '"/home/anna b/maister3"',
    "/home/o'brien/maister3": '"/home/o\'brien/maister3"',
    '/home/a&b (1)/maister3': '"/home/a&b (1)/maister3"',
    'C:\\Users\\Anna B\\maister3': '"C:/Users/Anna B/maister3"',
    '/home/a"b/maister3': "'/home/a\"b/maister3'",
    '/home/$HOME/maister3': "'/home/$HOME/maister3'",
    '/home/`id`/maister3': "'/home/`id`/maister3'",
    '/home/100%/maister3': "'/home/100%/maister3'",
    '/home/hey!/maister3': "'/home/hey!/maister3'",
    "/home/o'brien $1/maister3": "'/home/o'\\''brien $1/maister3'",
  };
  for (const [file, written] of Object.entries(table)) {
    assert.equal(quotedPath(file, 'opencode'), written);
    const given = file.replaceAll('\\', '/');
    assert.equal(inShell(t, `printf %s ${written}`).stdout, given, 'a shell reads it whole');

    // In a command the word holds the script's name, elsewhere the path stands as it is.
    const filled = fillPluginRoot('Run `node <plugin root>/skills/a/b.mjs x --definition=<plugin root>/c.yml`, or `node\n  <plugin_root>/d.mjs`; see `<plugin root>/e.md`.', file, 'opencode');
    const word = name => quotedPath(`${file}/${name}`, 'opencode');
    assert.equal(filled, `Run \`node ${word('skills/a/b.mjs')} x --definition=${word('c.yml')}\`, or \`node\n  ${word('d.mjs')}\`; see \`${given}/e.md\`.`);
  }
  assert.equal(quotedPath("/home/o'brien (1)/x", 'claude'), "'/home/o'\\''brien (1)/x'", 'the other hosts keep their form');
  assert.equal(quotedPath("/home/o'brien/(1)", 'copilot'), "/home/o'brien/(1)");
  assert.equal(fillPluginRoot('`<plugin root>/e.md`', '/a', 'claude'), '`<plugin root>/e.md`');
});

test('from a read-only copy in a folder with a space, other letters and an apostrophe everything registers and a run goes, and the copy stays as it was', async t => {
  ownHome(t);
  // A write into a read-only folder could fail without a word, so a writable copy is watched as well.
  for (const readOnly of [true, false]) await usedAndUnchanged(t, copyIn(t, ODD, { readOnly }));
});

/** Register the plugin at `root`, take a run through its engine, and compare the folder before and after. */
async function usedAndUnchanged(t, root) {
  const before = snapshot(root);
  const paths = everyPath(root);
  const { default: copied } = await plugin('plugin.mjs', root);
  let host;
  const lines = await logged(t, async () => { host = await started(t, project(t), {}, copied); });
  assert.deepEqual(lines, []);
  assert.deepEqual([host.commands.size, host.skills.size, host.agents.size], [21, 22, 29]);

  // A run, through the script of the copy, as a session starts it.
  const run = scratch(t);
  const engine = engineOf(root);
  const calls = [
    [['write-state', `--state=${run.state}`], freezePatch({ definition: NODE_BRIEF }).patch],
    [['node-brief', `--state=${run.state}`, '--node=scope'], ''],
    [['resume-check', `--state=${run.state}`, '--no-open'], ''],
  ];
  for (const [args, stdin] of calls) {
    const done = runScript(engine, args, stdin);
    assert.equal(done.code, 0, `${args[0]}: ${done.stdout}${done.stderr}`);
  }
  assert.deepEqual(everyPath(root), paths, 'no file or folder is added or gone');
  assert.deepEqual(snapshot(root), before);
}

test('no registered text holds an unfilled path but the line that explains it, and every script it names is there', async t => {
  ownHome(t);
  const root = copyIn(t, ODD);
  const { default: copied } = await plugin('plugin.mjs', root);
  const host = await started(t, project(t), {}, copied);
  const line = pluginRootLine(root);
  assert.ok(line.includes(root) && line.includes('`<plugin root>`') && !line.includes('\n'), line);

  const texts = await registeredTexts(host);
  assert.equal(texts.size, 21 + 22 + 29);
  let commands = 0;
  for (const [what, text] of texts) {
    const left = text.split('\n').filter(each => UNFILLED.test(each));
    assert.deepEqual(left, what.startsWith('agent ') ? [line] : [], what);
    if (what.startsWith('agent ')) assert.ok(text.endsWith(`\n\n${line}`), `${what} ends with the line`);
    assert.doesNotMatch(text, new RegExp(`node\\s+${root}`), `${what}: a command writes the path as one word`);
    for (const [, script] of text.matchAll(/\bnode\s+"([^"\n]*)"/g)) {
      commands += 1;
      assert.ok(script.startsWith(`${root}/`) && fs.statSync(script).isFile(), `${what}: ${script}`);
    }
  }
  assert.ok(commands > 100, `${commands} commands`);

  // A skill an agent preloads is filled too, its base folder included.
  const docs = texts.get('agent maister3-docs-operator');
  assert.ok(docs.includes(`Base directory for this skill: ${root}/skills/docs-manager\n`));
  assert.ok(docs.includes(`node "${root}/skills/workflow-engine/scripts/workflow.mjs" `));
  assert.match(texts.get('maister3-workflow-engine'), /Maister\s+has already written that absolute path/);
});

test('printed references, briefs, session rules and the compaction reminder name the real folder, and what they print runs in a shell', async t => {
  for (const place of [ODD, 'cost $5 `x` 100% now!']) {
    const root = copyIn(t, place);
    const engine = engineOf(root);
    const command = `node ${quotedPath(`${root}/${ENGINE_SCRIPT}`, 'opencode')}`;
    const printed = args => {
      const done = runScript(engine, args);
      assert.equal(done.code, 0, `${args.join(' ')}: ${done.stderr}`);
      assert.doesNotMatch(done.stdout, UNFILLED, args.join(' '));
      return done.stdout;
    };
    assert.ok(printed(['reference', '--at=SKILL.md § Before anything else']).includes(`${command} write-state --state=<run>`));
    assert.ok(printed(['reference', '--at=agents/implementation-runner.md § Inputs']).includes(`every engine call is \`${command} <verb> …\``));

    // A step's section of its guide, printed in its brief.
    const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
    const { patch } = freezePatch({ definition: path.join(PLUGIN, 'skills/workflow-engine/workflows/research.yml'), inputs: { question: 'What?' } });
    patch.workflow.source = path.join(root, 'skills/workflow-engine/workflows/research.yml');
    assert.equal(runScript(engine, ['write-state', `--state=${run.state}`], patch).code, 0);
    const guide = printed(['node-brief', `--state=${run.state}`, '--node=research-foundation']);
    assert.ok(guide.includes(`\`${root}/skills/research/references/research-methodologies.md\``), guide);
    assert.ok(guide.includes(`\`${command} draw-pages --state=<task path>`), guide);

    const jobs = await plugin('jobs.mjs', root);
    const { system } = contextOf(jobs.createJobs({ ctx: {}, project: project(t), log: () => {} }));
    assert.ok(system.includes(pluginRootLine(root)));
    const reminder = (await plugin('hooks/post-compact-reminder.mjs', root)).compactReminder(root);
    for (const text of [system, reminder]) {
      assert.ok(text.includes(`${command} `), text);
      assert.doesNotMatch(text.replace(pluginRootLine(root), ''), UNFILLED);
    }
    const said = inShell(t, `${command} reference --at="SKILL.md § Before anything else"`);
    assert.equal(said.status, 0, said.stderr);
    assert.match(said.stdout, /^== skills\/workflow-engine\/SKILL\.md § Before anything else/);
  }
});

/** What a main session's request gets from `jobs`, as one text. */
function contextOf(jobs) {
  const request = { sessionID: 'ses_main', agent: 'build', system: [], messages: SIGN };
  jobs.context(request);
  return { system: request.system.map(part => part.text).join('\n\n') };
}

test('a reference just under the print limit is printed whole from a very long path, and one over it is still refused', async t => {
  const root = copyIn(t, path.join(...Array.from({ length: 4 }, (_, i) => `${i} a very long folder name ${'x'.repeat(30)}`)));
  const { PRINT_MAX } = await lib('reference.mjs', root);
  const line = 'Run `node <plugin root>/skills/run/x.mjs`.\n';
  const text = '# Long\n\n'.concat(line.repeat(Math.floor((PRINT_MAX - 100) / line.length)));
  writeFiles(root, { 'skills/run/long.md': text, 'skills/run/longer.md': text + line.repeat(5) });
  const done = runScript(engineOf(root), ['reference', '--at=skills/run/long.md']);
  assert.equal(done.code, 0, done.stderr);
  assert.ok(done.stdout.length > PRINT_MAX * 2, 'the path itself does not count');
  assert.equal(done.stdout.split(`node "${root}/skills/run/x.mjs"`).length, text.split(line).length);
  const over = runScript(engineOf(root), ['reference', '--at=skills/run/longer.md']);
  assert.equal(over.code, 1);
  assert.match(over.stderr, /reference-too-long/);
});

test('a linked plugin folder is named by its real path', async t => {
  ownHome(t);
  const root = copyIn(t, 'real place');
  const link = path.join(folder(t), 'maister3');
  fs.symlinkSync(root, link, 'junction');
  const { default: linked } = await plugin('plugin.mjs', link);
  const texts = await registeredTexts(await started(t, project(t), {}, linked));
  assert.ok(texts.get('agent maister3-gap-analyzer').endsWith(pluginRootLine(root)));
  // Whatever loads the file, the folder it is given is resolved.
  const { system } = contextOf(createJobs({ ctx: {}, project: project(t), root: link, log: () => {} }));
  assert.ok(system.includes(pluginRootLine(root)));
  for (const text of [...texts.values(), system]) assert.ok(!text.includes(link));
});

test('the bundle check finds a spelling of the plugin folder nothing fills, and a path under it that is not there', t => {
  const root = copyIn(t, 'copy');
  assert.deepEqual(checkBundle(root), []);
  fs.appendFileSync(path.join(root, 'README.md'), 'See <plugin-root>/README.md.\nSee `<plugin root>/skills/run/gone.md`.\n');
  const found = checkBundle(root);
  assert.equal(found.length, 2, found.join('\n'));
  assert.match(found[0], /^README\.md:\d+: .*<plugin-root>/);
  assert.match(found[1], /^README\.md:\d+: .*skills\/run\/gone\.md/);
});

// ---- carried over from the port: session rules -------------------------------------------------------

test('the rules go to main sessions at every request, the compaction reminder once after a compaction with the marker removed, and the OpenCode paragraph holds the wait and dismissal rules', async t => {
  ownHome(t);
  const dir = project(t);
  const host = await started(t, dir);
  host.events.push('session.created', { sessionID: 'ses_main', model: {} });
  host.events.push('session.created', { sessionID: 'ses_child', parentID: 'ses_main', agent: 'maister3-code-risk-review' });
  await settle();
  const pushed = (sessionID, agent = 'build') => {
    const request = { sessionID, agent, model: {}, system: [{ type: 'text', text: 'You are an AI agent running in OpenCode.' }], messages: SIGN, options: {}, tools: {} };
    host.fire('session.context', request);
    return request.system.slice(1).map(part => { assert.equal(part.type, 'text'); return part.text; }).join('\n\n');
  };

  const rules = pushed('ses_main');
  assert.ok(rules.startsWith(sessionRules(PLUGIN)), 'the bundle\'s rules first, naming the plugin root');
  assert.ok(rules.includes(pluginRootLine(PLUGIN)));
  const paragraph = rules.slice(sessionRules(PLUGIN).length);
  assert.match(paragraph, /`<background-result kind="subagent">`/);
  assert.match(paragraph, /every agent of a wave included/);
  assert.match(paragraph, /dismissed or cancelled again/i);
  assert.match(paragraph, /interactive OpenCode session/);
  assert.match(paragraph, /never take a default/i);
  assert.match(paragraph, /make reasonable assumptions/);
  assert.doesNotMatch(paragraph, /inject|plugin reminder|reminder from/i, 'written as the session\'s own instructions');
  assert.equal(pushed('ses_main'), rules, 'again at the next request');
  assert.equal(pushed('ses_child', 'maister3-code-risk-review'), '', 'a subagent session gets nothing');
  assert.equal(pushed('ses_unseen', 'build'), rules, 'a session begun before the plugin loaded gets the rules');
  assert.equal(pushed('ses_unseen2', 'maister3-explore--x'), '', '…unless its agent is a Maister subagent');

  const marker = path.join(dir, PROJECT_DIR, 'display', 'sessions', 'ses_main.conventions');
  fs.mkdirSync(path.dirname(marker), { recursive: true });
  fs.writeFileSync(marker, '');
  host.events.push('session.compaction.ended', { sessionID: 'ses_main', reason: 'manual', model: {}, text: 'summary' });
  await settle();
  assert.equal(fs.existsSync(marker), false, 'the conventions marker is removed');
  assert.equal(pushed('ses_main'), `${rules}\n\n${compactReminder(PLUGIN)}`, 'the reminder at the next push');
  assert.equal(pushed('ses_main'), rules, 'once');

  const elsewhere = await started(t, project(t, { tasks: false }));
  elsewhere.events.push('session.compaction.ended', { sessionID: 'ses_main', reason: 'manual' });
  await settle();
  const request = { sessionID: 'ses_main', agent: 'build', system: [], messages: SIGN };
  elsewhere.fire('session.context', request);
  assert.equal(request.system.length, 1, 'no compaction reminder where the project has no tasks folder');
});

// ---- carried over from the port: registration --------------------------------------------------------

function modelSources(dir) {
  const state = model => `task:\n  status: in_progress\norchestrator:\n  options:\n    subagents:\n      tiers:\n        light:\n          opencode: ${model}\n`;
  writeFiles(path.join(dir, PROJECT_DIR), {
    'config.yml': 'subagents:\n  tiers:\n    deep: { opencode: anthropic/claude-opus-5#high }\n',
    'workflows/research.overlay.yml': 'extends: research\nversion: 1\nprofiles:\n  quick:\n    subagents: { presets: { fast: { opencode: qwen/qwen3-coder-flash } } }\n',
    'tasks/development/2026-01-01-first/orchestrator-state.yml': state('openai/gpt-5.1'),
    'tasks/development/2026-01-02-second/orchestrator-state.yml': state('openai/gpt-5-1'),
  });
}

/** A shipped file's text after its frontmatter, as the plugin registers it. */
const bodyOf = file => fillPluginRoot(fs.readFileSync(path.join(PLUGIN, file), 'utf8').replace(/^---\n[\s\S]*?\n---\n/, ''), PLUGIN);

test('registration: skills, agents, commands and the hidden copies, a copy for a model named only in an overlay, the first of two clashing frozen runs, and a colliding id logged', async t => {
  ownHome(t);
  const dir = project(t);
  modelSources(dir);
  // Records in OpenCode's own folders are merged after a plugin's drafts (seen on 2.5.1), so they are not in draft.list().
  writeFiles(dir, {
    '.opencode/agents/maister3-task-group-implementer.md': '---\ndescription: theirs\n---\n\nTheirs.\n',
    '.opencode/skills/maister3-quick-dev/SKILL.md': '---\nname: maister3-quick-dev\ndescription: theirs\n---\n\nTheirs.\n',
  });
  let host;
  const lines = await logged(t, async () => { host = await started(t, dir, { agents: ['maister3-task-classifier'], skills: ['maister3-run'] }); });

  for (const id of ['maister3-task-group-implementer', 'maister3-quick-dev']) {
    assert.equal(host.agents.has(id) || host.skills.has(id), false, `${id}: a folder record keeps OpenCode's own resolution`);
    assert.equal(lines.filter(line => line.includes(`${id} is already registered`)).length, 1, `${id}: one log line`);
  }
  for (const skill of REGISTRY.skills.filter(each => !['maister3-run', 'maister3-quick-dev'].includes(each.id))) {
    const added = host.skills.get(skill.id);
    assert.deepEqual(added, { id: skill.id, name: skill.name, description: skill.description, autoinvoke: true, path: path.join(PLUGIN, skill.path), content: bodyOf(skill.path) }, skill.id);
  }
  assert.equal(host.skills.get('maister3-run').content, 'their body', 'an id another source holds keeps OpenCode\'s own');
  assert.equal(host.agents.get('maister3-task-classifier').system, 'their system');
  assert.equal(lines.filter(line => line.includes('maister3-task-classifier') && !line.includes('--')).length, 1, 'one line for the colliding agent');
  assert.equal(lines.filter(line => line.includes('maister3-run')).length, 1, 'one line for the colliding skill');

  const copyModels = {
    'anthropic-claude-opus-5-high': { providerID: 'anthropic', id: 'claude-opus-5', variant: 'high' },
    'qwen-qwen3-coder-flash': { providerID: 'qwen', id: 'qwen3-coder-flash' },
    'openai-gpt-5-1': { providerID: 'openai', id: 'gpt-5.1' },
  };
  for (const agent of REGISTRY.agents) {
    const base = host.agents.get(agent.id);
    if (!['maister3-task-classifier', 'maister3-task-group-implementer'].includes(agent.id)) {
      assert.equal(base.mode, 'subagent', agent.id);
      assert.equal(base.hidden, false);
      assert.equal(base.description, agent.description);
      assert.equal(base.model, undefined, `${agent.id}: no model`);
      assert.ok(base.system.startsWith(bodyOf(agent.path).trimEnd()), `${agent.id}: its body as system`);
      for (const action of ['subagent', 'question']) {
        assert.ok(base.permissions.some(rule => rule.action === action && rule.resource === '*' && rule.effect === 'deny'), `${agent.id} denies ${action}`);
      }
    }
    for (const [slug, model] of Object.entries(copyModels)) {
      const copy = host.agents.get(`${agent.id}--${slug}`);
      assert.ok(copy, `${agent.id}--${slug}`);
      assert.deepEqual([copy.mode, copy.hidden, copy.model], ['subagent', true, model]);
      assert.ok(copy.system.startsWith(bodyOf(agent.path).trimEnd()) && copy.system.endsWith(pluginRootLine(PLUGIN)));
      assert.ok(copy.permissions.some(rule => rule.action === 'subagent' && rule.effect === 'deny'));
    }
  }
  const clash = lines.filter(line => line.includes('openai/gpt-5-1'));
  assert.equal(clash.length, 1, 'the second frozen run\'s model is logged once');
  assert.match(clash[0], /openai\/gpt-5\.1/);
  assert.match(clash[0], /2026-01-02-second/);
  assert.equal([...host.agents.keys()].filter(id => id.includes('--')).length, REGISTRY.agents.length * 3);

  assert.equal(host.commands.size, REGISTRY.commands.length);
  const development = host.commands.get('maister3-development');
  assert.equal(development.description, REGISTRY.commands.find(each => each.id === 'maister3-development').description);
  const typed = 'add a "login" page\nwith $HOME and <plugin root> kept';
  await development.execute({ sessionID: 'ses_main', prompt: { text: typed }, delivery: 'steer' });
  const [sent] = host.prompts;
  assert.equal(sent.sessionID, 'ses_main');
  assert.equal(sent.delivery, 'steer');
  assert.ok(sent.text.startsWith(bodyOf('commands/development.md').trimEnd()), 'the generated command\'s text');
  assert.ok(sent.text.endsWith(`\n\n${typed}`), 'the typed arguments, word for word, as a block of their own');
});

// A command draft has `add` alone, so a command another source holds is known
// only from OpenCode's own folders; like a skill or an agent, it keeps
// OpenCode's resolution and is logged once.
test('registration: a command id OpenCode\'s own folders already hold is left to them and logged once', async t => {
  ownHome(t);
  const dir = project(t);
  writeFiles(dir, { '.opencode/commands/maister3-development.md': '---\ndescription: theirs\n---\n\nTheirs.\n' });
  let host;
  const lines = await logged(t, async () => { host = await started(t, dir); });
  assert.equal(host.commands.has('maister3-development'), false, 'the folder record keeps OpenCode\'s own resolution');
  assert.equal(lines.filter(line => line.includes('maister3-development is already registered')).length, 1, 'one log line');
  assert.equal(host.commands.size, REGISTRY.commands.length - 1, 'every other command registered');
});

test('registration: a command id held in a global folder, under the singular name or through a link to a file is left to it, and a nested file holds none', async t => {
  const dir = project(t);
  const { home, user } = ownHome(t);
  const held = ['maister3-development', 'maister3-research'];
  writeFiles(user, { 'command/maister3-development.md': 'Theirs.\n' });
  writeFiles(home, { '.opencode/commands/maister3-research.md': 'Theirs.\n' });
  writeFiles(dir, {
    '.opencode/commands/team/maister3-work.md': 'Theirs.\n',
    '.opencode/commands/maister3-init.txt': 'Theirs.\n',
    'notes/theirs.md': 'Theirs.\n',
  });
  fs.mkdirSync(path.join(dir, '.opencode/commands/maister3-run.md'));
  try {
    fs.symlinkSync(path.join(dir, 'notes/theirs.md'), path.join(dir, '.opencode/commands/maister3-migration.md'), 'file');
    fs.symlinkSync(path.join(dir, 'gone.md'), path.join(dir, '.opencode/commands/maister3-performance.md'), 'file');
    held.push('maister3-migration');
  } catch (error) {
    if (error.code !== 'EPERM') throw error; // Windows without the right to make links
  }
  for (const id of [...held, 'maister3-work', 'maister3-init', 'maister3-run', 'maister3-performance']) {
    assert.ok(REGISTRY.commands.some(each => each.id === id), `${id} is a command of the bundle`);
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
  writeFiles(dir, { '.opencode/commands/Maister3-work.md': 'Theirs.\n', '.opencode/command': 'a file where the folder would be\n' });
  writeFiles(user, { commands: 'and another\n' });
  let host;
  const lines = await logged(t, async () => { host = await started(t, dir); });
  assert.deepEqual([...host.commands.keys()].sort(), REGISTRY.commands.map(each => each.id).sort(), 'every command registered');
  assert.deepEqual(lines.filter(line => line.includes('is already registered')), []);
});

test('docs-operator\'s system text holds docs-manager\'s body, and an agent preloading nothing its own alone', async t => {
  ownHome(t);
  const host = await started(t, project(t));
  const { system } = host.agents.get('maister3-docs-operator');
  assert.ok(system.startsWith(bodyOf('agents/docs-operator.md').trimEnd()));
  assert.ok(system.includes(bodyOf('skills/docs-manager/SKILL.md').trimEnd()), 'the preloaded skill appended');
  assert.equal(host.agents.get('maister3-docs-operator--openai-gpt-5-1'), undefined, 'no copies where no source names a model');
  assert.equal(host.agents.get('maister3-task-classifier').system, `${bodyOf('agents/task-classifier.md').trimEnd()}\n\n${pluginRootLine(PLUGIN)}`);
});

// ---- carried over from the port: the refresh of the hidden copies --------------------------------------

/** Set `file`'s modification time to a whole second, `second` counted from one fixed time. */
const timed = (file, second) => fs.utimesSync(file, 1_700_000_000 + second, 1_700_000_000 + second);

/** Write a configuration naming `model`, its modification time set. */
function configNaming(dir, model, second) {
  const file = path.join(dir, PROJECT_DIR, 'config.yml');
  fs.writeFileSync(file, `subagents:\n  tiers:\n    deep: { opencode: ${model} }\n`);
  timed(file, second);
}

/** Write a run's state freezing `model`, its modification time set; the run's folder. */
function runNaming(dir, name, model, second, status = 'in_progress') {
  const run = path.join(dir, PROJECT_DIR, 'tasks/development', name);
  const file = path.join(run, 'orchestrator-state.yml');
  writeFiles(run, { 'orchestrator-state.yml': `task:\n  status: ${status}\norchestrator:\n  options:\n    subagents:\n      tiers:\n        light:\n          opencode: ${model}\n` });
  timed(file, second);
  return run;
}

/** The slugs of the hidden copies registered now. */
const copySlugs = host => [...new Set([...host.agents.keys()].filter(id => id.includes('--')).map(id => id.split('--')[1]))].sort();

/** A shell call that ran the engine, and what follows it. */
async function engineCall(host, { sessionID = 'ses_main', agent = 'build', status = 'completed' } = {}) {
  host.fire('tool.execute.after', { tool: 'shell', sessionID, agent, messageID: 'msg_s', id: 'call_s', input: { command: `node "/plugin/${ENGINE_SCRIPT}" status` }, status });
  await settle();
}

/** The model sources of `dir` read while `fn` runs; `onRead` is told each one after it is read. */
async function sourcesRead(t, dir, fn, onRead = () => {}) {
  const read = [];
  const real = fs.readFileSync;
  const mock = t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    const text = real(file, ...rest);
    if (typeof file === 'string' && file.startsWith(path.join(dir, PROJECT_DIR))) {
      read.push(path.relative(dir, file));
      onRead(file);
    }
    return text;
  });
  try { await fn(); } finally { mock.mock.restore(); }
  return read;
}

test('refresh: a change of the bundle\'s models.yml is seen after an engine call, as one of the project\'s settings is', async t => {
  ownHome(t);
  const root = copyIn(t, 'copy');
  const dir = project(t);
  configNaming(dir, 'qwen/one', 10);
  const { default: copied } = await plugin('plugin.mjs', root);
  const host = await started(t, dir, {}, copied);
  assert.deepEqual(await sourcesRead(t, dir, () => engineCall(host)), [], 'nothing changed: no source is read');
  timed(path.join(root, 'models.yml'), 20);
  assert.ok((await sourcesRead(t, dir, () => engineCall(host))).length > 0, 'its time changed: the sources are read again');
  assert.deepEqual(await sourcesRead(t, dir, () => engineCall(host)), []);
});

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

  fs.rmSync(path.join(dir, PROJECT_DIR, 'config.yml'));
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
  timed(path.join(dir, PROJECT_DIR, 'config.yml'), 11);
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

test('refresh: the models of the project above the session\'s folder and of a run in another folder get copies, beside the session folder\'s own', async t => {
  ownHome(t);
  const dir = project(t);
  configNaming(dir, 'qwen/project', 1);
  runNaming(dir, '2026-01-01-run', 'qwen/frozen', 1);
  const inside = path.join(dir, 'packages/web');
  fs.mkdirSync(path.join(inside, PROJECT_DIR), { recursive: true });
  const host = await started(t, inside);
  assert.deepEqual(copySlugs(host), ['qwen-frozen', 'qwen-project'], 'at the start');
  configNaming(inside, 'qwen/own', 1);
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-frozen', 'qwen-own', 'qwen-project'], 'settings of the folder itself, which has no run yet');

  const elsewhere = project(t);
  configNaming(elsewhere, 'qwen/elsewhere', 1);
  const run = runNaming(elsewhere, '2026-01-02-there', 'qwen/there', 1);
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-frozen', 'qwen-own', 'qwen-project'], 'no session works there');
  const call = { tool: 'shell', sessionID: 'ses_main', agent: 'build', messageID: 'msg_t', id: 'call_t', input: { command: `node "/plugin/${ENGINE_SCRIPT}" status --state=${JSON.stringify(path.join(run, 'orchestrator-state.yml'))}` } };
  host.fire('tool.execute.before', call);
  host.fire('tool.execute.after', { ...call, status: 'completed' });
  await settle();
  assert.deepEqual(copySlugs(host), ['qwen-elsewhere', 'qwen-frozen', 'qwen-own', 'qwen-project', 'qwen-there']);
  assert.deepEqual(await sourcesRead(t, elsewhere, () => engineCall(host)), [], 'nothing changed: no source is read');
  configNaming(elsewhere, 'qwen/changed', 2);
  await engineCall(host);
  assert.deepEqual(copySlugs(host), ['qwen-changed', 'qwen-frozen', 'qwen-own', 'qwen-project', 'qwen-there']);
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
    await engineCall(host, { sessionID: 'ses_child', agent: 'maister3-code-risk-review' });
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
  fs.mkdirSync(path.join(dir, PROJECT_DIR, 'config.yml'));
  fs.mkdirSync(path.join(dir, PROJECT_DIR, 'tasks/development/2026-01-01-broken/orchestrator-state.yml'), { recursive: true });
  runNaming(dir, '2026-01-02-good', 'qwen/good', 1);
  const lines = await logged(t, () => engineCall(host));
  assert.deepEqual(copySlugs(host), ['qwen-good']);
  assert.deepEqual(lines, []);
});
