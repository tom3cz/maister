import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { freezePatch, readState, scratch, sibling, verb, write } from '../helpers.mjs';

// Model choice on OpenCode. OpenCode's subagent tool takes no model per call,
// so a set model reaches an agent through a hidden copy `maister-<agent>--<slug>`
// the plugin registers, and `dispatch-model --host=opencode` names the agent id
// to dispatch: the base `maister-<agent>` when nothing is set, a copy when a
// model is, OpenCode's own `explore` or `general` for a built-in agent type.
// Effort is never printed. The freeze checks each set model against the list
// `opencode models` gives — read here from the `MAISTER_OPENCODE_MODELS` seam —
// and refuses a block whose model shares a copy name with another model a
// source the plugin registers copies from names.

/** No test runs a real `opencode`: a list that is not seamed fails to read, never starts a binary. */
const NO_BINARY = '/nonexistent/maister-test/opencode';

const DEEP = 'anthropic/claude-opus-5#high';
const LIGHT = 'qwen/qwen3-coder-flash';
const REVIEWER = 'anthropic/claude-sonnet-5';
const STEP = 'openai/gpt-5#high';

function config(run, text) {
  const file = path.join(run.root, '.maister', 'config.yml');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

/** The model list `opencode models --standalone` would print, as the seam's file. */
function listed(run, models) {
  const file = path.join(run.root, 'opencode-models.txt');
  fs.writeFileSync(file, models.map(model => `${model}\n`).join(''));
  return file;
}

/** The environment of every call: the project, the seamed list (or none) and a binary that cannot run. */
function envOf(run, list = null, extra = {}) {
  return { CLAUDE_PROJECT_DIR: run.root, MAISTER_OPENCODE_BIN: NO_BINARY, MAISTER_OPENCODE_MODELS: list ?? '', ...extra };
}

/** Freeze the sample (workflow `development`) for `host`; returns the write-state result. */
function freezeOn(run, host, env, options = {}) {
  return verb(['write-state', `--state=${run.state}`, `--host=${host}`], freezePatch(options).patch, env);
}

function dispatch(run, args, env, { state = true } = {}) {
  return verb(['dispatch-model', '--host=opencode', ...(state ? [`--state=${run.state}`] : []), ...args], undefined, env);
}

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

test('nothing set: every agent, on every tier, deep included, dispatches its base agent with no model, and no list is read', t => {
  const run = scratch(t);
  const env = envOf(run);
  const frozen = freezeOn(run, 'opencode', env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.doesNotMatch(frozen.stderr, /opencode-model/, 'a block naming no OpenCode model reads no list');
  assert.equal(readState(run).orchestrator.options.models_unavailable, undefined);

  const agents = '--agent=project-analyzer,docs-operator,code-risk-review,spec-auditor,gap-analyzer,maister:simplicity-review';
  const expected = 'project-analyzer: agent maister-project-analyzer, model session — source: shipped agents.project-analyzer, tier light\n'
    + 'docs-operator: agent maister-docs-operator, model session — source: shipped agents.docs-operator\n'
    + 'code-risk-review: agent maister-code-risk-review, model session — source: shipped agents.code-risk-review, tier deep\n'
    + 'spec-auditor: agent maister-spec-auditor, model session — source: shipped agents.spec-auditor, tier deep\n'
    + 'gap-analyzer: agent maister-gap-analyzer, model session — source: shipped default\n'
    + 'maister:simplicity-review: agent maister-simplicity-review, model session — source: shipped agents.simplicity-review, tier deep\n';
  for (const state of [true, false]) {
    const result = dispatch(run, [agents], env, { state });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, expected, `state: ${state}`);
    assert.equal(result.stderr, '');
  }
  for (const tier of ['light', 'standard', 'deep']) {
    const result = dispatch(run, ['--agent=task-group-implementer', `--tier=${tier}`], env);
    assert.equal(result.stdout, `task-group-implementer: agent maister-task-group-implementer, model session — source: plan tier ${tier} within shipped agents.task-group-implementer\n`);
  }
  // Claude Code reads the same run as it always did.
  const claude = verb(['dispatch-model', '--host=claude', `--state=${run.state}`, '--agent=code-risk-review'], undefined, env);
  assert.equal(claude.stdout, 'code-risk-review: model opus, effort omit — source: shipped agents.code-risk-review, tier deep\n');
});

test('tier, agent and step settings apply in that precedence, each naming its copy, and effort is never printed', t => {
  const run = scratch(t);
  config(run, SET);
  const env = envOf(run, listed(run, [LIGHT, 'anthropic/claude-opus-5', REVIEWER, 'openai/gpt-5']));
  const frozen = freezeOn(run, 'opencode', env);
  assert.equal(frozen.code, 0, frozen.stderr);
  assert.doesNotMatch(frozen.stderr, /opencode-model/, 'every model is listed, a #variant by its provider/model');

  const agents = '--agent=gap-analyzer,spec-auditor,code-risk-review,project-analyzer,maister-docs-operator,information-gatherer';
  const result = dispatch(run, [agents], env);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout,
    'gap-analyzer: agent maister-gap-analyzer--anthropic-claude-opus-5-high, model anthropic/claude-opus-5#high — source: project agents.gap-analyzer, tier deep\n'
    + 'spec-auditor: agent maister-spec-auditor--anthropic-claude-sonnet-5, model anthropic/claude-sonnet-5 — source: project agents.spec-auditor, preset reviewer\n'
    + 'code-risk-review: agent maister-code-risk-review--anthropic-claude-opus-5-high, model anthropic/claude-opus-5#high — source: shipped agents.code-risk-review, tier deep\n'
    + 'project-analyzer: agent maister-project-analyzer--qwen-qwen3-coder-flash, model qwen/qwen3-coder-flash — source: shipped agents.project-analyzer, tier light\n'
    + 'maister-docs-operator: agent maister-docs-operator, model session — source: shipped agents.docs-operator\n'
    + 'information-gatherer: agent maister-information-gatherer, model session — source: shipped default\n');
  assert.doesNotMatch(result.stdout, /effort/);

  // The step's entry beats the agent's, which beats the tier.
  const step = dispatch(run, ['--agent=spec-auditor', '--node=analysis'], env);
  assert.equal(step.stdout, 'spec-auditor: agent maister-spec-auditor--openai-gpt-5-high, model openai/gpt-5#high — source: project workflows.development.nodes.analysis.agents.spec-auditor\n');
  // A copy id resolves as its base agent.
  const copy = dispatch(run, ['--agent=maister-gap-analyzer--anthropic-claude-opus-5-high'], env);
  assert.match(copy.stdout, /^maister-gap-analyzer--anthropic-claude-opus-5-high: agent maister-gap-analyzer--anthropic-claude-opus-5-high, model anthropic\/claude-opus-5#high — source: project agents\.gap-analyzer, tier deep\n$/);
  // The planner's tier picks the rung, up to deep on OpenCode.
  const planned = dispatch(run, ['--agent=task-group-implementer', '--tier=deep'], env);
  assert.equal(planned.stdout, 'task-group-implementer: agent maister-task-group-implementer--anthropic-claude-opus-5-high, model anthropic/claude-opus-5#high — source: plan tier deep within shipped agents.task-group-implementer\n');

  // The same block on Claude Code and Copilot resolves as it always did: the OpenCode cells and pin are not theirs.
  const claude = verb(['dispatch-model', '--host=claude', `--state=${run.state}`, '--agent=gap-analyzer,spec-auditor', '--node=analysis'], undefined, env);
  assert.equal(claude.stdout, 'gap-analyzer: model opus, effort omit — source: project agents.gap-analyzer, tier deep\n'
    + 'spec-auditor: model omit, effort low — source: project agents.spec-auditor, preset reviewer\n');
});

test('an unlisted model gives one warning at the freeze, is recorded as models_unavailable, and dispatches the base agent', t => {
  const run = scratch(t);
  config(run, SET);
  const env = envOf(run, listed(run, [LIGHT, REVIEWER, 'openai/gpt-5']));
  const frozen = freezeOn(run, 'opencode', env);
  assert.equal(frozen.code, 0, frozen.stderr);
  const warned = frozen.stderr.split('\n').filter(line => line.startsWith('warning: opencode-model'));
  assert.deepEqual(warned, [`warning: opencode-model-unavailable:${DEEP} — opencode models does not list it, so every agent set to it runs on the session's model, dispatched as its base agent`]);
  assert.deepEqual(readState(run).orchestrator.options.models_unavailable, [DEEP]);

  const result = dispatch(run, ['--agent=gap-analyzer,code-risk-review,project-analyzer'], env);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout,
    'gap-analyzer: agent maister-gap-analyzer, model session — source: project agents.gap-analyzer, tier deep\n'
    + 'code-risk-review: agent maister-code-risk-review, model session — source: shipped agents.code-risk-review, tier deep\n'
    + 'project-analyzer: agent maister-project-analyzer--qwen-qwen3-coder-flash, model qwen/qwen3-coder-flash — source: shipped agents.project-analyzer, tier light\n'
    + '\n'
    + `note: ${DEEP} is not in the list opencode models gave when this run started, so gap-analyzer, code-risk-review run on the session's model\n`);

  // No patch sets the record: the freeze alone writes it.
  const later = verb(['write-state', `--state=${run.state}`], { orchestrator: { options: { models_unavailable: [] } } }, env);
  assert.equal(later.code, 0, later.stderr);
  assert.match(later.stderr, /note: ignored the supplied orchestrator\.options\.models_unavailable/);
  assert.deepEqual(readState(run).orchestrator.options.models_unavailable, [DEEP]);

  // Outside a run the verb runs the check on its own call; an unreadable list warns once and uses the models as set.
  const own = dispatch(run, ['--agent=gap-analyzer'], env, { state: false });
  assert.equal(own.stdout.split('\n')[0], 'gap-analyzer: agent maister-gap-analyzer, model session — source: project agents.gap-analyzer, tier deep');
  const unreadable = dispatch(run, ['--agent=gap-analyzer'], envOf(run), { state: false });
  assert.equal(unreadable.stdout, `gap-analyzer: agent maister-gap-analyzer--anthropic-claude-opus-5-high, model ${DEEP} — source: project agents.gap-analyzer, tier deep\n`);
  assert.equal(unreadable.stderr.split('\n').filter(line => line.startsWith('warning: opencode-models-unreadable')).length, 1, unreadable.stderr);
});

test('an invalid opencode cell is refused with the expected form: a Claude alias, a Copilot id with no provider, whitespace', t => {
  const run = scratch(t);
  for (const [cell, shown] of [['opus', '"opus"'], ['claude-sonnet-5.5', '"claude-sonnet-5.5"'], ['"openai/gpt 5"', '"openai/gpt 5"']]) {
    config(run, `subagents:\n  tiers:\n    deep: { opencode: ${cell} }\n`);
    const result = dispatch(run, ['--agent=code-risk-review'], envOf(run), { state: false });
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stdout, 'code-risk-review: agent maister-code-risk-review, model session — source: shipped agents.code-risk-review, tier deep\n', cell);
    assert.ok(result.stderr.includes(`warning: subagents-error:.maister/config.yml:subagents.tiers.deep.opencode — ${shown} is not an OpenCode model: write provider/model, with an optional #variant, or inherit;`), result.stderr);
  }
});

test('a configuration naming two OpenCode models with one copy slug is refused, the message naming both', t => {
  const run = scratch(t);
  config(run, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n  presets:\n    fast: { opencode: openai/gpt-5-1 }\n');
  const result = dispatch(run, ['--agent=code-risk-review'], envOf(run), { state: false });
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.stdout, 'code-risk-review: agent maister-code-risk-review, model session — source: shipped agents.code-risk-review, tier deep\n');
  assert.match(result.stderr, /warning: subagents-error:\.maister\/config\.yml:subagents\.presets\.fast\.opencode — the OpenCode models openai\/gpt-5\.1 and openai\/gpt-5-1 give one agent copy name, maister-<agent>--openai-gpt-5-1, so one would run on the other's model; change one of them;/);
});

test('on opencode a freeze clashing with an overlay or the handed-in ladder is refused with state-opencode-copy-clash and writes nothing; claude and copilot freeze as today', t => {
  const overlayRun = scratch(t);
  config(overlayRun, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  const overlay = path.join(overlayRun.root, '.maister/workflows/research.overlay.yml');
  fs.mkdirSync(path.dirname(overlay), { recursive: true });
  fs.writeFileSync(overlay, 'extends: research\nversion: 1\nprofiles:\n  quick:\n    subagents: { presets: { fast: { opencode: openai/gpt-5-1 } } }\n');
  const env = envOf(overlayRun, listed(overlayRun, ['openai/gpt-5.1', 'openai/gpt-5-1']));
  const refused = freezeOn(overlayRun, 'opencode', env);
  assert.equal(refused.code, 1, refused.stderr);
  assert.equal(refused.stderr.split('\n')[0], 'state-opencode-copy-clash: the OpenCode models openai/gpt-5.1 (.maister/config.yml) and openai/gpt-5-1 '
    + '(.maister/workflows/research.overlay.yml, profile quick) give one agent copy name, maister-<agent>--openai-gpt-5-1, '
    + "so one would run on the other's model; change one of them, then start the run again");
  assert.equal(fs.existsSync(overlayRun.state), false, 'nothing is written');

  const handedRun = scratch(t);
  config(handedRun, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  const handed = envOf(handedRun, listed(handedRun, ['openai/gpt-5.1', 'openai/gpt-5-1']), { MAISTER_SUBAGENTS: '{"tiers": {"light": {"opencode": "openai/gpt-5-1"}}}' });
  const byLadder = freezeOn(handedRun, 'opencode', handed);
  assert.equal(byLadder.code, 1, byLadder.stderr);
  assert.match(byLadder.stderr, /^state-opencode-copy-clash: the OpenCode models openai\/gpt-5\.1 \(\.maister\/config\.yml\) and openai\/gpt-5-1 \(MAISTER_SUBAGENTS\) give one agent copy name/);
  assert.equal(fs.existsSync(handedRun.state), false);

  for (const host of ['claude', 'copilot']) {
    for (const [run, env2] of [[overlayRun, env], [handedRun, handed]]) {
      const frozen = freezeOn(run, host, env2);
      assert.equal(frozen.code, 0, `${host}: ${frozen.stderr}`);
      assert.doesNotMatch(frozen.stderr, /opencode/, host);
      fs.rmSync(run.state);
    }
  }
});

test('a clash with an unfinished run\'s frozen block says that run\'s model is fixed; an ended run clashes with nothing', t => {
  const run = scratch(t);
  const other = sibling(run, { type: 'development', name: '2026-01-04-other' });
  const env = envOf(run, listed(run, ['openai/gpt-5.1', 'openai/gpt-5-1']));
  config(run, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5-1 }\n');
  const first = freezeOn(other, 'opencode', env);
  assert.equal(first.code, 0, first.stderr);

  config(run, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  const refused = freezeOn(run, 'opencode', env);
  assert.equal(refused.code, 1, refused.stderr);
  assert.equal(refused.stderr.split('\n')[0], 'state-opencode-copy-clash: the OpenCode models openai/gpt-5.1 (.maister/config.yml) and openai/gpt-5-1 '
    + '(.maister/tasks/development/2026-01-04-other/orchestrator-state.yml) give one agent copy name, maister-<agent>--openai-gpt-5-1, '
    + "so one would run on the other's model; that run's model is fixed: change the model in your configuration, or finish that run, then start this run again");
  assert.equal(fs.existsSync(run.state), false);

  write(other, { task: { status: 'completed' } });
  const frozen = freezeOn(run, 'opencode', env);
  assert.equal(frozen.code, 0, frozen.stderr);
});

test('two models with one copy slug at the freeze: the project\'s pair is set aside, the handed-in ladder\'s pair too, unless the project names one of them', t => {
  const pair = '{"tiers": {"light": {"opencode": "openai/gpt-5-1"}, "deep": {"opencode": "openai/gpt-5.1"}}}';
  const models = ['openai/gpt-5.1', 'openai/gpt-5-1', LIGHT];

  const own = scratch(t);
  config(own, `subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n    light: { opencode: openai/gpt-5-1 }\n    standard: { opencode: ${LIGHT} }\n`);
  const warned = freezeOn(own, 'opencode', envOf(own, listed(own, models)));
  assert.equal(warned.code, 0, warned.stderr);
  assert.match(warned.stderr, /warning: subagents-error:\.maister\/config\.yml.*openai\/gpt-5\.1 and openai\/gpt-5-1/);
  assert.equal(readState(own).orchestrator.options?.subagents, undefined);

  const neither = scratch(t);
  config(neither, `subagents:\n  tiers:\n    deep: { opencode: ${LIGHT} }\n`);
  const env = envOf(neither, listed(neither, models), { MAISTER_SUBAGENTS: pair });
  const aside = freezeOn(neither, 'opencode', env);
  assert.equal(aside.code, 0, aside.stderr);
  assert.match(aside.stderr, /warning: subagents-error:MAISTER_SUBAGENTS.*openai\/gpt-5-1 and openai\/gpt-5\.1.*the project's settings apply/);
  assert.equal(readState(neither).orchestrator.options.subagents.handed_in.applied, false);
  const dispatched = dispatch(neither, ['--agent=code-risk-review'], env);
  assert.ok(dispatched.stdout.startsWith(`code-risk-review: agent maister-code-risk-review--qwen-qwen3-coder-flash, model ${LIGHT} `), dispatched.stdout);

  const one = scratch(t);
  config(one, 'subagents:\n  tiers:\n    deep: { opencode: openai/gpt-5.1 }\n');
  const refused = freezeOn(one, 'opencode', envOf(one, listed(one, models), { MAISTER_SUBAGENTS: pair }));
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stderr, /^state-opencode-copy-clash: /);
  assert.equal(fs.existsSync(one.state), false, 'nothing is written');
});

test('built-in agent types dispatch by their OpenCode names with no model or copy, and a model set for one gets one note', t => {
  const run = scratch(t);
  const plain = dispatch(run, ['--agent=Explore,Plan,general-purpose'], envOf(run), { state: false });
  assert.equal(plain.stdout, 'Explore: agent explore, model session — source: shipped agents.Explore, tier light\n'
    + 'Plan: agent general, model session — source: shipped default\n'
    + 'general-purpose: agent general, model session — source: shipped default\n');
  assert.equal(plain.stderr, '');

  config(run, `subagents:\n  tiers:\n    light: { opencode: ${LIGHT} }\n    deep: { opencode: "${DEEP}" }\n  agents:\n    Plan: { tier: deep }\n`);
  const env = envOf(run, listed(run, [LIGHT, 'anthropic/claude-opus-5']));
  const set = dispatch(run, ['--agent=Explore,Plan'], env, { state: false });
  assert.equal(set.code, 0, set.stderr);
  assert.equal(set.stdout, 'Explore: agent explore, model session — source: shipped agents.Explore, tier light\n'
    + 'Plan: agent general, model session — source: project agents.Plan, tier deep\n'
    + '\n'
    + `note: Explore runs as OpenCode's explore agent, which takes no model from Maister: the ${LIGHT} set for it is not sent; set agent.explore.model in OpenCode's configuration to choose its model\n`
    + `note: Plan runs as OpenCode's general agent, which takes no model from Maister: the ${DEEP} set for it is not sent; set agent.general.model in OpenCode's configuration to choose its model\n`);
  assert.doesNotMatch(set.stdout, /--/, 'no copy id for a built-in');
});
