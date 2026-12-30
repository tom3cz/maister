/**
 * Models in the Maister 3.x bundle. OpenCode's subagent tool takes no model per call, so a set model
 * reaches an agent through a hidden copy `maister3-<agent>--<slug>`, which the plugin registers and
 * the engine names. The models come from the project's `.maister3/config.yml` and from the bundle's
 * own `models.yml`, the project winning.
 *
 * No test runs a real `opencode`: the model list comes from the `MAISTER_OPENCODE_MODELS` seam and
 * the binary named does not exist.
 *
 * The cases after the first seven are carried over from tests/engine/opencode-models.test.mjs and
 * opencode-delegation.test.mjs of the OpenCode port.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';

import {
  PLUGIN, PROJECT_DIR, engineOf, folder, freezePatch, lib, plugin, pluginCopy, readState,
  run as runScript, scratch, taskFolder, writeFiles,
} from './opencode_v3_engine.mjs';

// OpenCode serves this module itself; here its `define` returns what it is given.
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@opencode/plugin') return { url: 'data:text/javascript,export const Plugin = { define: definition => definition };', shortCircuit: true };
  return next(specifier, context);
}`)}`);

const NO_BINARY = '/nonexistent/maister3-test/opencode';
const LIGHT = 'qwen/qwen3-coder-flash';
const STANDARD = 'qwen/qwen3-coder-plus';
const DEEP = 'anthropic/claude-opus-5#high';
const DEEP_COPY = 'anthropic-claude-opus-5-high';
const REVIEWER = 'anthropic/claude-sonnet-5';
const STEP = 'openai/gpt-5#high';

const REGISTRY = JSON.parse(fs.readFileSync(path.join(PLUGIN, 'registry.json'), 'utf8'));
/** Every agent the bundle ships, by its bare name. */
const AGENTS = REGISTRY.agents.map(agent => agent.id.replace(/^maister3-/, ''));

/** The agents the specification gives a tier; the implementer's is its plan tier, standard without one. */
const BY_TIER = {
  light: ['project-analyzer', 'task-classifier', 'test-suite-runner', 'html-companion-writer', 'question-reader'],
  standard: ['task-group-implementer'],
  deep: ['spec-conformance-review', 'code-risk-review', 'simplicity-review', 'spec-auditor'],
};

/** A copy of the plugin whose models.yml is `text`; the shipped file when null. */
function bundleWith(t, text = null) {
  const root = pluginCopy(t);
  if (text !== null) fs.writeFileSync(path.join(root, 'models.yml'), text);
  return root;
}

const tiers = (light, standard, deep) => 'subagents:\n  tiers:\n'
  + [['light', light], ['standard', standard], ['deep', deep]].filter(([, model]) => model)
    .map(([rung, model]) => `    ${rung}: { opencode: "${model}" }\n`).join('');

function config(run, text) {
  writeFiles(path.join(run.root, PROJECT_DIR), { 'config.yml': text });
}

/** The environment of every call: the seamed model list and a binary that cannot run. */
function envOf(run, listed = [], extra = {}) {
  const file = path.join(run.root, 'opencode-models.txt');
  fs.writeFileSync(file, listed.map(model => `${model}\n`).join(''));
  return { MAISTER_OPENCODE_BIN: NO_BINARY, MAISTER_OPENCODE_MODELS: file, ...extra };
}

const engine = (root, run, args, stdin, env) => runScript(engineOf(root), args, stdin, env, run.root);
const freezeOn = (root, run, env, options = {}) => engine(root, run, ['write-state', `--state=${run.state}`], freezePatch(options).patch, env);
const write = (root, run, patch, env) => engine(root, run, ['write-state', `--state=${run.state}`], patch, env);

function dispatch(root, run, env, args, { state = true } = {}) {
  const result = engine(root, run, ['dispatch-model', '--host=opencode', ...(state ? [`--state=${run.state}`] : []), ...args], undefined, env);
  assert.equal(result.code, 0, result.stderr);
  return result;
}

/** Each agent's `{id, model}` as `dispatch-model` prints it. */
function dispatched(root, run, env, agents, options, args = []) {
  const { stdout } = dispatch(root, run, env, [`--agent=${agents.join(',')}`, ...args], options);
  const lines = stdout.split('\n').map(line => line.match(/^([^:]+): agent (\S+), model (\S+) — source: /)).filter(Boolean);
  assert.equal(lines.length, agents.length, stdout);
  return Object.fromEntries(lines.map(([, name, id, model]) => [name, { id, model }]));
}

const slug = model => model.toLowerCase().replace(/[^a-z0-9]+/g, '-');
const warningsAbout = (stderr, start) => stderr.split('\n').filter(line => line.startsWith(`warning: ${start}`));

/** A stand-in OpenCode holding the agents the plugin registers. */
async function registeredAgents(t, root, dir) {
  const agents = new Map();
  const disposable = { dispose() {} };
  const transform = draft => async edit => { edit(draft); return disposable; };
  const none = async () => {};
  const ctx = {
    location: { directory: dir },
    skill: { transform: transform({ list: () => [], add() {} }) },
    agent: { transform: transform({
      list: () => [...agents.values()],
      update: (id, fn) => { const agent = agents.get(id) ?? { id, permissions: [] }; fn(agent); agents.set(id, agent); },
    }) },
    command: { transform: transform({ add() {} }) },
    tool: { hook: none }, permission: { hook: none }, shell: { hook: none },
    session: { hook: none, prompt: none },
    event: { subscribe: () => ({ async *[Symbol.asyncIterator]() {} }) },
  };
  const home = folder(t, 'maister3-models-home-');
  const set = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, 'xdg') };
  const before = Object.fromEntries(Object.keys(set).map(name => [name, process.env[name]]));
  Object.assign(process.env, set);
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  const { default: entry } = await plugin('plugin.mjs', root);
  const dispose = await entry.setup(ctx);
  t.after(() => { if (typeof dispose === 'function') dispose(); });
  return agents;
}

// ---- the specification's cases ----------------------------------------------------------------------

test('with nothing set, every agent runs on the session\'s model and no model is named', async t => {
  const run = scratch(t);
  const env = envOf(run);
  const frozen = freezeOn(PLUGIN, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.doesNotMatch(frozen.stderr, /subagents-|opencode-model/);
  assert.equal(readState(run).orchestrator.options?.subagents, undefined);
  for (const tier of [null, 'light', 'standard', 'deep']) {
    const answers = dispatched(PLUGIN, run, env, AGENTS, undefined, tier ? [`--tier=${tier}`] : []);
    for (const name of AGENTS) assert.deepEqual(answers[name], { id: `maister3-${name}`, model: 'session' }, `${name} at ${tier}`);
  }
  const printed = dispatch(PLUGIN, run, env, [`--agent=${AGENTS.join(',')}`]).stdout;
  assert.doesNotMatch(printed, /\b(haiku|sonnet|opus|fable)\b|claude-/);
  const agents = await registeredAgents(t, PLUGIN, run.root);
  assert.equal(agents.size, AGENTS.length, 'no hidden copy');
  assert.deepEqual([...agents.values()].filter(agent => agent.model !== undefined), []);
});

test('a tier set in the bundle reaches the agents the specification lists for it, and no other', t => {
  const root = bundleWith(t, tiers(LIGHT, STANDARD, DEEP));
  const run = scratch(t);
  const env = envOf(run, [LIGHT, STANDARD, 'anthropic/claude-opus-5']);
  const frozen = freezeOn(root, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.doesNotMatch(frozen.stderr, /subagents-|opencode-model/);

  const models = { light: LIGHT, standard: STANDARD, deep: DEEP };
  const expected = Object.fromEntries(AGENTS.map(name => [name, { id: `maister3-${name}`, model: 'session' }]));
  for (const [tier, names] of Object.entries(BY_TIER)) {
    for (const name of names) {
      assert.ok(AGENTS.includes(name), `the bundle ships ${name}`);
      expected[name] = { id: `maister3-${name}--${slug(models[tier])}`, model: models[tier] };
    }
  }
  assert.deepEqual(dispatched(root, run, env, AGENTS), expected);
  assert.deepEqual(dispatched(root, run, env, AGENTS, { state: false }), expected, 'outside a run too');
  for (const [tier, model] of Object.entries(models)) {
    const planned = dispatched(root, run, env, ['task-group-implementer'], undefined, [`--tier=${tier}`]);
    assert.equal(planned['task-group-implementer'].model, model, `the plan's ${tier} tier`);
  }
});

test('a project that sets only deep keeps the bundle\'s light and standard, and the layers apply in order, a driver\'s ladder first', async t => {
  const root = bundleWith(t, `${tiers(LIGHT, STANDARD, DEEP)}  presets:\n    fast: { opencode: ${REVIEWER} }\n  agents:\n    gap-analyzer: { tier: light }\n  default: { tier: standard }\n`);
  const run = scratch(t);
  // The project remaps one rung, and names a preset only the bundle defines.
  config(run, `subagents:\n  tiers:\n    deep: { opencode: ${STEP.replace('#high', '')} }\n  agents:\n    ascii-mockup-generator: { preset: fast }\n`);
  const env = envOf(run, [LIGHT, STANDARD, REVIEWER, 'openai/gpt-5', 'anthropic/claude-opus-5']);
  const frozen = freezeOn(root, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.doesNotMatch(frozen.stderr, /subagents-/);
  const answers = dispatched(root, run, env, ['project-analyzer', 'task-group-implementer', 'spec-auditor', 'ascii-mockup-generator', 'gap-analyzer', 'information-gatherer']);
  assert.deepEqual(Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, answer.model])), {
    'project-analyzer': LIGHT,
    'task-group-implementer': STANDARD,
    'spec-auditor': 'openai/gpt-5',
    'ascii-mockup-generator': REVIEWER,
    'gap-analyzer': LIGHT,
    'information-gatherer': STANDARD,
  });
  const noted = dispatch(root, run, env, ['--agent=gap-analyzer']);
  assert.doesNotMatch(noted.stdout, /changed since this run started/, 'a project entry naming the bundle\'s preset is not a change');

  // Every layer names one agent; the nearest one answers, and the next when it is gone.
  const { resolveAgent } = await lib('subagents.mjs', root);
  const entry = name => ({ agents: { 'gap-analyzer': { model: `p/${name}` } } });
  const layers = { handed_in: { applied: true, ...entry('handed') }, profile: entry('profile'), overlay: entry('overlay'), ...entry('project'), bundle: entry('bundle') };
  const order = [['handed_in', 'handed'], ['profile', 'profile'], ['overlay', 'overlay'], ['agents', 'project'], ['bundle', 'bundle']];
  const block = { ...layers };
  for (const [key, name] of order) {
    assert.equal(resolveAgent('gap-analyzer', { block, host: 'opencode' }).model, `p/${name}`, name);
    delete block[key];
  }
  assert.equal(resolveAgent('gap-analyzer', { block, host: 'opencode' }).model, 'omit', 'then the shipped table');
  // A rung the driver names: its cell over the bundle's, the project's remap unread.
  const rungs = { tiers: { deep: { opencode: 'p/project' } }, bundle: { tiers: { deep: { opencode: 'p/bundle' } } }, handed_in: { applied: true, tiers: { deep: { opencode: 'p/handed' } } } };
  assert.equal(resolveAgent('spec-auditor', { block: rungs, host: 'opencode' }).model, 'p/handed');
  rungs.handed_in.tiers.deep = { effort: 'high' };
  assert.equal(resolveAgent('spec-auditor', { block: rungs, host: 'opencode' }).model, 'p/bundle');
  // The verification fixes keep the session's model whatever the bundle's rungs are.
  const fixes = resolveAgent('task-group-implementer', { block: { bundle: { tiers: { standard: { opencode: 'p/bundle' } } } }, workflow: 'development', node: 'verification', host: 'opencode' });
  assert.equal(fixes.model, 'omit');
});

test('an error in the bundle\'s block gives one warning and that block is ignored, while the project\'s block still counts', async t => {
  const broken = {
    'two bad cells': 'subagents:\n  tiers:\n    light: { opencode: opus }\n    deep: { opencode: sonnet }\n  agents:\n    gap-analyzer: { model: "p/kept" }\n',
    'text the reader refuses': 'subagents:\n  tiers:\n   light: [\n',
  };
  const { checkModelsFile } = await lib('subagents.mjs');
  for (const [what, text] of Object.entries(broken)) {
    const root = bundleWith(t, text);
    const run = scratch(t);
    config(run, `subagents:\n  tiers:\n    deep: { opencode: ${REVIEWER} }\n`);
    const env = envOf(run, [REVIEWER]);
    const frozen = freezeOn(root, run, env);
    assert.equal(frozen.code, 0, frozen.stderr);
    const warned = warningsAbout(frozen.stderr, 'subagents-');
    assert.equal(warned.length, 1, `${what}: ${frozen.stderr}`);
    assert.match(warned[0], /^warning: subagents-error:.*models\.yml/, what);
    assert.match(warned[0], /the bundle's block is ignored/, what);
    assert.equal(readState(run).orchestrator.options.subagents.bundle, undefined, what);
    const answers = dispatched(root, run, env, ['spec-auditor', 'gap-analyzer', 'project-analyzer']);
    assert.equal(answers['spec-auditor'].model, REVIEWER, what);
    assert.equal(answers['gap-analyzer'].model, 'session', what);
    assert.equal(answers['project-analyzer'].model, 'session', what);
    assert.ok(checkModelsFile(path.join(root, 'models.yml')).errors.length > 0, what);
  }

  // A project's error costs the project's block, not the bundle's.
  const root = bundleWith(t, tiers(LIGHT));
  const run = scratch(t);
  config(run, 'subagents:\n  tiers:\n    deep: { opencode: opus }\n');
  const env = envOf(run, [LIGHT]);
  const frozen = freezeOn(root, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.equal(warningsAbout(frozen.stderr, 'subagents-error:').length, 1, frozen.stderr);
  assert.equal(dispatched(root, run, env, ['project-analyzer'])['project-analyzer'].model, LIGHT);

  // What the check of a settings file returns, for the script's --models.
  const dir = folder(t);
  const check = text => {
    const file = path.join(dir, 'models.yml');
    fs.writeFileSync(file, text);
    return checkModelsFile(file);
  };
  assert.deepEqual(checkModelsFile(path.join(PLUGIN, 'models.yml')), { errors: [], warnings: [] }, 'the shipped file');
  assert.deepEqual(check(`\uFEFF${tiers(LIGHT, STANDARD, DEEP).replaceAll('\n', '\r\n')}`), { errors: [], warnings: [] });
  const bad = check('subagents:\n  tiers:\n    deep: { opencode: opus }\n').errors;
  assert.deepEqual(bad.map(error => error.path), ['subagents.tiers.deep.opencode']);
  assert.match(check(`tiers:\n  deep: { opencode: ${LIGHT} }\n`).errors[0].message, /only the top-level subagents: key is read/);
  assert.match(check('subagents:\n  tier:\n    deep: {}\n').warnings[0], /subagents-unknown-key:/);
  assert.equal(checkModelsFile(path.join(dir, 'absent.yml')).errors.length, 1);
});

test('a model that opencode models does not list gives one warning and the session\'s model', t => {
  const root = bundleWith(t, tiers(LIGHT, undefined, DEEP));
  const run = scratch(t);
  const env = envOf(run, [LIGHT]);
  const frozen = freezeOn(root, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.deepEqual(warningsAbout(frozen.stderr, 'opencode-model'), [`warning: opencode-model-unavailable:${DEEP} — opencode models does not list it, so every agent set to it runs on the session's model, dispatched as its base agent`]);
  const answers = dispatched(root, run, env, ['spec-auditor', 'code-risk-review', 'project-analyzer']);
  assert.deepEqual(answers['spec-auditor'], { id: 'maister3-spec-auditor', model: 'session' });
  assert.deepEqual(answers['code-risk-review'], { id: 'maister3-code-risk-review', model: 'session' });
  assert.equal(answers['project-analyzer'].model, LIGHT);
});

test('the values are frozen with the run: a later edit does not change it', t => {
  const root = bundleWith(t, tiers(LIGHT));
  const run = scratch(t);
  const env = envOf(run, [LIGHT, STANDARD]);
  assert.equal(freezeOn(root, run, env).code, 0);
  assert.deepEqual(readState(run).orchestrator.options.subagents, { bundle: { tiers: { light: { opencode: LIGHT } } } });

  // A run frozen with nothing set records nothing, and a model set later is not its own.
  const bare = taskFolder(run.root, { name: '2026-01-06-bare' });
  fs.writeFileSync(path.join(root, 'models.yml'), '# nothing set\n');
  assert.equal(freezeOn(root, bare, env).code, 0);

  fs.writeFileSync(path.join(root, 'models.yml'), tiers(STANDARD));
  assert.equal(dispatched(root, run, env, ['project-analyzer'])['project-analyzer'].model, LIGHT);
  assert.equal(dispatched(root, bare, env, ['project-analyzer'])['project-analyzer'].model, 'session');
  assert.equal(dispatched(root, run, env, ['project-analyzer'], { state: false })['project-analyzer'].model, STANDARD);
});

test('hidden copies maister3-<agent>--<slug> exist for the bundle\'s models too, and a clash with them refuses a run', async t => {
  const root = bundleWith(t, tiers(undefined, undefined, 'openai/gpt-5.1'));
  const run = scratch(t);
  config(run, `subagents:\n  tiers:\n    light: { opencode: ${LIGHT} }\n`);
  const agents = await registeredAgents(t, root, run.root);
  for (const model of ['openai/gpt-5.1', LIGHT]) {
    for (const name of AGENTS) {
      const copy = agents.get(`maister3-${name}--${slug(model)}`);
      assert.ok(copy, `${name} on ${model}`);
      assert.equal(`${copy.model.providerID}/${copy.model.id}`, model);
      assert.equal(copy.hidden, true);
    }
  }
  assert.equal(agents.size, AGENTS.length * 3);

  config(run, 'subagents:\n  tiers:\n    light: { opencode: openai/gpt-5-1 }\n');
  const refused = freezeOn(root, run, envOf(run, ['openai/gpt-5.1', 'openai/gpt-5-1']));
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^state-opencode-copy-clash: .*openai\/gpt-5-1 .*openai\/gpt-5\.1 \(.*models\.yml\)/);
  assert.equal(fs.existsSync(run.state), false, 'nothing is written');
});

test('a freshly initialised project does not hide the bundle\'s settings', t => {
  const skill = fs.readFileSync(path.join(PLUGIN, 'skills/init/SKILL.md'), 'utf8');
  const block = skill.match(/```yaml\n(# subagents — .*?)\n```/s)[1];
  assert.deepEqual(block.split('\n').filter(line => line.trim() !== '' && !line.startsWith('#')), ['subagents:'], 'every setting is commented out');
  const root = bundleWith(t, `${tiers(LIGHT)}  agents:\n    project-analyzer: { model: "${STANDARD}" }\n`);
  const run = scratch(t);
  config(run, `html_output: true\n\n${block}\n`);
  const env = envOf(run, [LIGHT, STANDARD]);
  const frozen = freezeOn(root, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.doesNotMatch(frozen.stderr, /subagents-/);
  const answers = dispatched(root, run, env, ['project-analyzer', 'task-classifier']);
  assert.equal(answers['project-analyzer'].model, STANDARD);
  assert.equal(answers['task-classifier'].model, LIGHT);

  // Uncommented whole, the block is a valid one.
  config(run, `${block.replace(/^# ?(?=\s*(tiers|agents|workflows|light|standard|deep|explore|project-analyzer|docs-operator|standards-scanner|task-classifier|test-suite-runner|html-companion-writer|question-reader|spec-conformance-review|code-risk-review|simplicity-review|spec-auditor|task-group-implementer|choose|allowed|unassessed|ceiling|claude|copilot|opencode|development|performance|migration)\b[^:]*:)/gm, '').replace(/<provider>\/<model>\[#<variant>\]/g, LIGHT)}\n`);
  const all = dispatch(root, run, env, ['--agent=project-analyzer'], { state: false });
  assert.doesNotMatch(all.stderr, /subagents-/, all.stderr);
  assert.match(all.stdout, /source: project agents\.project-analyzer/);
});

// ---- carried over from opencode-models.test.mjs -----------------------------------------------------

const SET = [
  'subagents:',
  '  tiers:',
  `    light: { opencode: ${LIGHT}, effort: high }`,
  `    deep: { opencode: "${DEEP}" }`,
  '  presets:',
  `    reviewer: { opencode: ${REVIEWER}, effort: low }`,
  '  agents:',
  '    gap-analyzer: { tier: deep }',
  '    spec-auditor: { preset: reviewer }',
  '  workflows:',
  '    development:',
  '      nodes:',
  `        analysis: { agents: { spec-auditor: { model: "${STEP}" } } }`,
  '',
].join('\n');
const SET_LISTED = [LIGHT, 'anthropic/claude-opus-5', REVIEWER, 'openai/gpt-5'];

test('tier, agent and step settings of a project apply in that precedence, each naming its copy, and effort is never printed', t => {
  const run = scratch(t);
  config(run, SET);
  const env = envOf(run, SET_LISTED);
  const frozen = freezeOn(PLUGIN, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.doesNotMatch(frozen.stderr, /opencode-model/, 'every model is listed, a #variant by its provider/model');

  const result = dispatch(PLUGIN, run, env, ['--agent=gap-analyzer,spec-auditor,code-risk-review,project-analyzer,maister3-docs-operator,information-gatherer']);
  assert.equal(result.stdout,
    `gap-analyzer: agent maister3-gap-analyzer--${DEEP_COPY}, model ${DEEP} — source: project agents.gap-analyzer, tier deep\n`
    + `spec-auditor: agent maister3-spec-auditor--anthropic-claude-sonnet-5, model ${REVIEWER} — source: project agents.spec-auditor, preset reviewer\n`
    + `code-risk-review: agent maister3-code-risk-review--${DEEP_COPY}, model ${DEEP} — source: shipped agents.code-risk-review, tier deep\n`
    + `project-analyzer: agent maister3-project-analyzer--qwen-qwen3-coder-flash, model ${LIGHT} — source: shipped agents.project-analyzer, tier light\n`
    + 'maister3-docs-operator: agent maister3-docs-operator, model session — source: shipped agents.docs-operator\n'
    + 'information-gatherer: agent maister3-information-gatherer, model session — source: shipped default\n');

  const step = dispatch(PLUGIN, run, env, ['--agent=spec-auditor', '--node=analysis']);
  assert.equal(step.stdout, `spec-auditor: agent maister3-spec-auditor--openai-gpt-5-high, model ${STEP} — source: project workflows.development.nodes.analysis.agents.spec-auditor\n`);
  const copy = dispatch(PLUGIN, run, env, [`--agent=maister3-gap-analyzer--${DEEP_COPY}`]);
  assert.equal(copy.stdout, `maister3-gap-analyzer--${DEEP_COPY}: agent maister3-gap-analyzer--${DEEP_COPY}, model ${DEEP} — source: project agents.gap-analyzer, tier deep\n`);
});

test('an unlisted model is recorded as models_unavailable, which no patch sets; an unreadable list warns once and uses the models as set', t => {
  const run = scratch(t);
  config(run, SET);
  const env = envOf(run, [LIGHT, REVIEWER, 'openai/gpt-5']);
  assert.equal(freezeOn(PLUGIN, run, env).code, 0);
  assert.deepEqual(readState(run).orchestrator.options.models_unavailable, [DEEP]);
  assert.match(dispatch(PLUGIN, run, env, ['--agent=gap-analyzer,code-risk-review']).stdout,
    new RegExp(`\nnote: ${DEEP} is not in the list opencode models gave when this run started, so gap-analyzer, code-risk-review run on the session's model\n$`));

  const later = write(PLUGIN, run, { orchestrator: { options: { models_unavailable: [] } } }, env);
  assert.equal(later.code, 0, later.stderr);
  assert.match(later.stderr, /note: ignored the supplied orchestrator\.options\.models_unavailable/);
  assert.deepEqual(readState(run).orchestrator.options.models_unavailable, [DEEP]);

  const unreadable = dispatch(PLUGIN, run, { MAISTER_OPENCODE_BIN: NO_BINARY }, ['--agent=gap-analyzer'], { state: false });
  assert.match(unreadable.stdout, new RegExp(`^gap-analyzer: agent maister3-gap-analyzer--${DEEP_COPY}, `));
  assert.equal(warningsAbout(unreadable.stderr, 'opencode-models-unreadable').length, 1, unreadable.stderr);
});

test('an invalid opencode cell is refused with the expected form, and two models with one copy slug are refused naming both', t => {
  const run = scratch(t);
  const env = envOf(run);
  for (const [cell, shown] of [['opus', '"opus"'], ['claude-sonnet-5.5', '"claude-sonnet-5.5"'], ['"openai/gpt 5"', '"openai/gpt 5"']]) {
    config(run, `subagents:\n  tiers:\n    deep: { opencode: ${cell} }\n`);
    const result = dispatch(PLUGIN, run, env, ['--agent=code-risk-review'], { state: false });
    assert.equal(result.stdout, 'code-risk-review: agent maister3-code-risk-review, model session — source: shipped agents.code-risk-review, tier deep\n', cell);
    assert.ok(result.stderr.includes(`warning: subagents-error:${PROJECT_DIR}/config.yml:subagents.tiers.deep.opencode — ${shown} is not an OpenCode model: write provider/model, with an optional #variant, or inherit;`), result.stderr);
  }
  config(run, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n  presets:\n    fast: { opencode: openai/gpt-5-1 }\n');
  const clash = dispatch(PLUGIN, run, env, ['--agent=code-risk-review'], { state: false });
  assert.match(clash.stderr, /warning: subagents-error:\.maister3\/config\.yml:subagents\.presets\.fast\.opencode — the OpenCode models openai\/gpt-5\.1 and openai\/gpt-5-1 give one agent copy name, maister3-<agent>--openai-gpt-5-1, so one would run on the other's model; change one of them;/);
});

test('a freeze clashing with an overlay or the handed-in ladder is refused with state-opencode-copy-clash and writes nothing', t => {
  const overlayRun = scratch(t);
  config(overlayRun, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  writeFiles(path.join(overlayRun.root, PROJECT_DIR, 'workflows'), {
    'research.overlay.yml': 'extends: research\nversion: 1\nprofiles:\n  quick:\n    subagents: { presets: { fast: { opencode: openai/gpt-5-1 } } }\n',
  });
  const both = ['openai/gpt-5.1', 'openai/gpt-5-1'];
  const refused = freezeOn(PLUGIN, overlayRun, envOf(overlayRun, both));
  assert.equal(refused.code, 1, refused.stderr);
  assert.equal(refused.stderr.split('\n')[0], `state-opencode-copy-clash: the OpenCode models openai/gpt-5.1 (${PROJECT_DIR}/config.yml) and openai/gpt-5-1 `
    + `(${PROJECT_DIR}/workflows/research.overlay.yml, profile quick) give one agent copy name, maister3-<agent>--openai-gpt-5-1, `
    + "so one would run on the other's model; change one of them, then start the run again");
  assert.equal(fs.existsSync(overlayRun.state), false, 'nothing is written');

  const handedRun = scratch(t);
  config(handedRun, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  const byLadder = freezeOn(PLUGIN, handedRun, envOf(handedRun, both, { MAISTER_SUBAGENTS: '{"tiers": {"light": {"opencode": "openai/gpt-5-1"}}}' }));
  assert.equal(byLadder.code, 1, byLadder.stderr);
  assert.match(byLadder.stderr, /^state-opencode-copy-clash: the OpenCode models openai\/gpt-5\.1 \(\.maister3\/config\.yml\) and openai\/gpt-5-1 \(MAISTER_SUBAGENTS\) give one agent copy name/);
  assert.equal(fs.existsSync(handedRun.state), false);
});

test('a clash with an unfinished run\'s frozen block says that run\'s model is fixed; an ended run clashes with nothing', t => {
  const run = scratch(t);
  const other = taskFolder(run.root, { name: '2026-01-04-other' });
  const env = envOf(run, ['openai/gpt-5.1', 'openai/gpt-5-1']);
  config(run, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5-1 }\n');
  assert.equal(freezeOn(PLUGIN, other, env).code, 0);

  config(run, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  const refused = freezeOn(PLUGIN, run, env);
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /that run's model is fixed: change the model in your configuration, or finish that run, then start this run again/);
  assert.equal(fs.existsSync(run.state), false);

  write(PLUGIN, other, { task: { status: 'completed' } }, env);
  const frozen = freezeOn(PLUGIN, run, env);
  assert.equal(frozen.code, 0, frozen.stderr);
});

test('two models with one copy slug at the freeze: the project\'s pair is set aside, the handed-in ladder\'s pair too, unless the project names one of them', t => {
  const pair = '{"tiers": {"light": {"opencode": "openai/gpt-5-1"}, "deep": {"opencode": "openai/gpt-5.1"}}}';
  const models = ['openai/gpt-5.1', 'openai/gpt-5-1', LIGHT];

  const own = scratch(t);
  config(own, `subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n    light: { opencode: openai/gpt-5-1 }\n    standard: { opencode: ${LIGHT} }\n`);
  const warned = freezeOn(PLUGIN, own, envOf(own, models));
  assert.equal(warned.code, 0, warned.stderr);
  assert.match(warned.stderr, /warning: subagents-error:\.maister3\/config\.yml.*openai\/gpt-5\.1 and openai\/gpt-5-1/);
  assert.equal(readState(own).orchestrator.options?.subagents, undefined);

  const neither = scratch(t);
  config(neither, `subagents:\n  tiers:\n    deep: { opencode: ${LIGHT} }\n`);
  const env = envOf(neither, models, { MAISTER_SUBAGENTS: pair });
  const aside = freezeOn(PLUGIN, neither, env);
  assert.equal(aside.code, 0, aside.stderr);
  assert.match(aside.stderr, /warning: subagents-error:MAISTER_SUBAGENTS.*openai\/gpt-5-1 and openai\/gpt-5\.1.*the project's settings apply/);
  assert.equal(readState(neither).orchestrator.options.subagents.handed_in.applied, false);
  assert.equal(dispatched(PLUGIN, neither, env, ['code-risk-review'])['code-risk-review'].model, LIGHT);

  const one = scratch(t);
  config(one, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  const refused = freezeOn(PLUGIN, one, envOf(one, models, { MAISTER_SUBAGENTS: pair }));
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^state-opencode-copy-clash: /);
  assert.equal(fs.existsSync(one.state), false, 'nothing is written');
});

test('built-in agent types dispatch by their OpenCode names with no model or copy, and a model set for one gets one note', t => {
  const run = scratch(t);
  const plain = dispatch(PLUGIN, run, envOf(run), ['--agent=Explore,Plan,general-purpose'], { state: false });
  assert.equal(plain.stdout, 'Explore: agent explore, model session — source: shipped agents.Explore, tier light\n'
    + 'Plan: agent general, model session — source: shipped default\n'
    + 'general-purpose: agent general, model session — source: shipped default\n');

  // The bundle's rung reaches no built-in either.
  const root = bundleWith(t, `${tiers(LIGHT, undefined, DEEP)}  agents:\n    Plan: { tier: deep }\n`);
  const set = dispatch(root, run, envOf(run, [LIGHT, 'anthropic/claude-opus-5']), ['--agent=Explore,Plan'], { state: false });
  assert.equal(set.stdout, 'Explore: agent explore, model session — source: shipped agents.Explore, tier light\n'
    + 'Plan: agent general, model session — source: bundle agents.Plan, tier deep\n'
    + '\n'
    + `note: Explore runs as OpenCode's explore agent, which takes no model from Maister: the ${LIGHT} set for it is not sent; set agent.explore.model in OpenCode's configuration to choose its model\n`
    + `note: Plan runs as OpenCode's general agent, which takes no model from Maister: the ${DEEP} set for it is not sent; set agent.general.model in OpenCode's configuration to choose its model\n`);
});

// ---- carried over from opencode-delegation.test.mjs -------------------------------------------------

const MODELS = `subagents:\n  tiers:\n    light: { opencode: ${LIGHT} }\n    deep: { opencode: "${DEEP}" }\n  agents:\n    gap-analyzer: { tier: deep }\n`;
const EXPLORE_NOTE = `Explore runs as OpenCode's explore agent, which takes no model from Maister: the ${LIGHT} set for it is not sent; set agent.explore.model in OpenCode's configuration to choose its model`;

/** A definition: a direct step that declares `delegates`, then an `agent:` step and a `skill:` step. */
function planDefinition(t, delegates, { agent = 'spec-auditor' } = {}) {
  const dir = folder(t, 'maister3-delegation-');
  writeFiles(dir, {
    'plan.yml': [
      'name: plan', 'version: 1', 'description: "Plans a change."',
      `brief:\n  step:\n    delegates: ${JSON.stringify(delegates)}`,
      'nodes:',
      '  step:', '    uses: direct:step', '    needs: []',
      '  audit:', `    uses: agent:${agent}`, '    needs: [step]',
      '  scan:', '    uses: skill:codebase-analyzer', '    needs: [step]',
      '',
    ].join('\n'),
    'plan.md': '# Plan\n\nPlans a change.\n\n## `step`\n\n**Does.** Writes the plan.\n',
  });
  return path.join(dir, 'plan.yml');
}

/** A run of `definition`, the project's config as given, frozen by the bundle's engine. */
function frozenRun(t, definition, { settings = null, listed = [], env: extra = {} } = {}) {
  const run = scratch(t);
  if (settings !== null) config(run, settings);
  const env = envOf(run, listed, extra);
  const frozen = freezeOn(PLUGIN, run, env, definition ? { definition } : {});
  assert.equal(frozen.code, 0, frozen.stderr);
  return { run, env };
}

/** The node's brief, from its `## Node:` header on, as lines. */
function briefLines(run, node, env) {
  const result = engine(PLUGIN, run, ['node-brief', `--state=${run.state}`, `--node=${node}`], undefined, env);
  assert.equal(result.code, 0, result.stderr);
  const all = result.stdout.split('\n');
  return all.slice(all.findIndex(line => line.startsWith('## ')));
}

/** The lines under the `delegates:` line, one per delegate. */
function delegateLines(lines) {
  const at = lines.findIndex(line => line.startsWith('delegates: '));
  assert.ok(at > 0, lines.join('\n'));
  const rest = lines.slice(at + 1);
  return rest.slice(0, rest.findIndex(line => !line.startsWith('- ')));
}

test('a run freezes inline at depth 1 with the OpenCode reason, and the runner keeps the loop inline', async t => {
  const { OPENCODE_REASON } = await lib('state.mjs');
  const { run, env } = frozenRun(t, null, { env: { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '5' } });
  assert.deepEqual(readState(run).orchestrator.options.delegation, { mode: 'inline', depth: 1, source: 'opencode default', reason: OPENCODE_REASON });
  const moved = write(PLUGIN, run, { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'running' } } }, env);
  assert.equal(moved.code, 0, moved.stderr);
  const step = engine(PLUGIN, run, ['runner-step', `--state=${run.state}`, '--node=implementation'], undefined, env);
  assert.equal(step.code, 0, step.stderr);
  assert.deepEqual(JSON.parse(step.stdout), { next: 'inline', reason: OPENCODE_REASON });
});

test('a brief names the agent to dispatch: a copy for a set and listed model, explore and general for the built-ins, no effort, and the notes', t => {
  const definition = planDefinition(t, ['Explore', 'general-purpose', 'Plan', 'information-gatherer', 'gap-analyzer']);
  const { run, env } = frozenRun(t, definition, { settings: MODELS, listed: [LIGHT, 'anthropic/claude-opus-5'] });
  const lines = briefLines(run, 'step', env);
  const delegates = delegateLines(lines);
  assert.deepEqual(delegates.map(line => line.slice(2, line.indexOf(': '))),
    ['explore', 'general', 'general', 'maister3-information-gatherer', `maister3-gap-analyzer--${DEEP_COPY}`]);
  assert.equal(delegates[0], `- explore: agent explore, model session (source: shipped agents.Explore, tier light) — note: ${EXPLORE_NOTE}`);
  assert.equal(lines.filter(line => / effort /.test(line)).length, 0);
  assert.match(briefLines(run, 'audit', env)[1], new RegExp(`^runs: agent:spec-auditor — subagent tool as maister3-spec-auditor--${DEEP_COPY}, `));

  const bare = frozenRun(t, definition);
  assert.match(briefLines(bare.run, 'audit', bare.env)[1], /^runs: agent:spec-auditor — subagent tool as maister3-spec-auditor, agent maister3-spec-auditor, model session /);
  assert.equal(briefLines(bare.run, 'step', bare.env)[1], 'runs: direct:step — inline, its delegates dispatched through the subagent tool');
  assert.equal(briefLines(bare.run, 'scan', bare.env)[1], 'runs: skill:codebase-analyzer — skill tool as maister3-codebase-analyzer');

  const unlisted = frozenRun(t, definition, { settings: MODELS, listed: [LIGHT] });
  assert.equal(delegateLines(briefLines(unlisted.run, 'step', unlisted.env)).at(-1),
    `- maister3-gap-analyzer: agent maister3-gap-analyzer, model session (source: project agents.gap-analyzer, tier deep) — note: ${DEEP} is not in the list opencode models gave when this run started, so gap-analyzer runs on the session's model`);
});

test('the delegate check accepts a prefixed name, a copy id, explore, and general for a declared Plan or general-purpose', t => {
  const definition = planDefinition(t, ['Explore', 'Plan', 'general-purpose', 'gap-analyzer', 'maister:information-gatherer']);
  const closing = delegated => ({
    nodes: { step: { status: 'completed' } },
    node_summaries: { step: { headline: 'The plan is written.', summary: 'One plan.', delegated } },
  });
  const { run, env } = frozenRun(t, definition);
  const before = fs.readFileSync(run.state, 'utf8');
  const short = write(PLUGIN, run, closing(['explore', 'maister3-gap-analyzer']), env);
  assert.equal(short.code, 1, short.stdout);
  assert.match(short.stderr, /state-delegates-unrecorded/);
  assert.match(short.stderr, /does not list Plan, general-purpose, maister:information-gatherer\. Nothing was written\. Dispatch each missing agent through the subagent tool as /);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  const landed = write(PLUGIN, run, closing(['explore', 'general', `maister3-gap-analyzer--${DEEP_COPY}`, 'maister3-information-gatherer']), env);
  assert.equal(landed.code, 0, landed.stderr);
  assert.equal(readState(run).workflow.nodes.step.status, 'completed');
});

test('a maister3- name and a copy id are read as the agent file the plugin ships', t => {
  const definition = planDefinition(t, ['maister3-gap-analyzer', `maister3-information-gatherer--${DEEP_COPY}`], { agent: `maister3-spec-auditor--${DEEP_COPY}` });
  const { run, env } = frozenRun(t, definition);
  for (const node of ['step', 'audit']) {
    const result = engine(PLUGIN, run, ['run-context', `--state=${run.state}`, `--node=${node}`], undefined, env);
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout.split('\n').find(line => line.startsWith('scratch:')), /your instructions carry the rest of the rule$/, node);
  }
});

test('turn.mjs names the studio\'s command as /maister3-mockup-studio', t => {
  const run = scratch(t, { type: 'mockup-studio' });
  fs.writeFileSync(run.state, 'task:\n  title: A turn\n');
  const result = runScript(path.join(PLUGIN, 'skills/mockup-studio/scripts/turn.mjs'), ['begin', `--task-path=${run.dir}`], undefined, {}, run.root);
  assert.equal(result.code, 1, result.stdout + result.stderr);
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.code, 'turn-unrecorded');
  assert.match(parsed.message, /as \/maister3-mockup-studio --turn "<note>" --task=/);
  assert.doesNotMatch(parsed.message, /\/maister:/);
});

test('bareAgent on opencode strips plugin:, maister3- and a --<slug> copy suffix', async () => {
  const { bareAgent } = await lib('subagents.mjs');
  for (const name of ['spec-auditor', 'maister3-spec-auditor', 'maister:spec-auditor', `maister3-spec-auditor--${DEEP_COPY}`]) {
    assert.equal(bareAgent(name, 'opencode'), 'spec-auditor', name);
  }
  assert.equal(bareAgent('explore', 'opencode'), 'explore');
});
