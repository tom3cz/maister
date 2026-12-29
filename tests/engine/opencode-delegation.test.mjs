import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FIXTURES, ROOT, freezePatch, hostTree, readState, run as runScript, scratch, verb } from '../helpers.mjs';
import { runHost } from '../../plugins/maister/skills/workflow-engine/scripts/lib/brief.mjs';
import { COPILOT_REASON, OPENCODE_REASON, frozenHost, frozenOnCopilot } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';

// Delegation and dispatch names on the `opencode` host. OpenCode runs
// subagents one level below the main session, so every run there freezes
// inline at depth 1 and the runners never nest. The session dispatches each
// agent through OpenCode's subagent tool by the agent id the engine prints:
// `maister-<agent>`, its hidden copy `maister-<agent>--<slug>` when the run sets
// it a model, and OpenCode's own `explore` or `general` for a built-in agent
// type, never a copy. Each runs on a copy of the plugin whose `lib/host.mjs`
// reads `opencode` (`hostTree`), never a full build, and never a real binary.

const OVERLAY = path.join(FIXTURES, 'definitions/sample.overlay.yml');
const ENGINE_IN = root => path.join(root, 'skills/workflow-engine/scripts/workflow.mjs');
const TURN_IN = root => path.join(root, 'skills/mockup-studio/scripts/turn.mjs');
const DEPTH_ENV = 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH';

/** No test runs a real `opencode`: a list that is not seamed fails to read, never starts a binary. */
const NO_BINARY = '/nonexistent/maister-test/opencode';
const LIGHT = 'qwen/qwen3-coder-flash';
const DEEP = 'anthropic/claude-opus-5#high';
const DEEP_COPY = 'anthropic-claude-opus-5-high';
const EXPLORE_NOTE = `Explore runs as OpenCode's explore agent, which takes no model from Maister: the ${LIGHT} set for it is not sent; set agent.explore.model in OpenCode's configuration to choose its model`;

const opencode = () => hostTree('opencode');

/** Run the engine of `root` (the source tree when null) with `args`, the patch or request on stdin. */
function engine(root, args, stdin, env = {}) {
  return root === null ? verb(args, stdin, env) : runScript(ENGINE_IN(root), args, stdin, env);
}

/**
 * A definition `plan` beside its prose companion, in a folder removed when the
 * test ends: a direct step whose brief declares `delegates`, then an `agent:`
 * step and a `skill:` step after it.
 */
function planDefinition(t, delegates, { agent = 'spec-auditor' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opencode-delegation-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'plan.yml'), [
    'name: plan', 'version: 1', 'description: "Plans a change."',
    `brief:\n  step:\n    delegates: ${JSON.stringify(delegates)}`,
    'nodes:',
    '  step:', '    uses: direct:step', '    needs: []',
    '  audit:', `    uses: agent:${agent}`, '    needs: [step]',
    '  scan:', '    uses: skill:codebase-analyzer', '    needs: [step]',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'plan.md'), '# Plan\n\nPlans a change.\n\n## `step`\n\n**Does.** Writes the plan.\n');
  return path.join(dir, 'plan.yml');
}

/**
 * A scratch run of `definition` frozen by the engine of `root` (null for the
 * source tree, Claude Code's), with `.maister/config.yml` holding `config`
 * when given and the seamed model list `listed`. Returns the run and the
 * environment every later call takes.
 */
function frozenRun(t, root, definition, { config = null, listed = [], args = [], env: extra = {} } = {}) {
  const run = scratch(t);
  if (config !== null) {
    fs.mkdirSync(path.join(run.root, '.maister'), { recursive: true });
    fs.writeFileSync(path.join(run.root, '.maister', 'config.yml'), config);
  }
  const list = path.join(run.root, 'opencode-models.txt');
  fs.writeFileSync(list, listed.map(model => `${model}\n`).join(''));
  const env = { MAISTER_OPENCODE_BIN: NO_BINARY, MAISTER_OPENCODE_MODELS: list, ...extra };
  const frozen = engine(root, ['write-state', `--state=${run.state}`, ...args], freezePatch({ definition, ...(definition === undefined ? { overlays: [OVERLAY] } : {}) }).patch, env);
  assert.equal(frozen.code, 0, frozen.stderr);
  return { run, env };
}

/** The node's brief, from its `## Node:` header on, as lines. */
function briefLines(root, run, node, env) {
  const result = engine(root, ['node-brief', `--state=${run.state}`, `--node=${node}`], undefined, env);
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

const MODELS = `subagents:\n  tiers:\n    light: { opencode: ${LIGHT} }\n    deep: { opencode: "${DEEP}" }\n  agents:\n    gap-analyzer: { tier: deep }\n`;

// ---------------------------------------------------------------------------
// delegation mode
// ---------------------------------------------------------------------------

test('an OpenCode run freezes inline at depth 1 with the OpenCode reason, runHost reads opencode and the runner keeps the loop inline', t => {
  const expected = { mode: 'inline', depth: 1, source: 'opencode default', reason: OPENCODE_REASON };
  // Claude Code's depth variable is not read on OpenCode.
  const { run, env } = frozenRun(t, opencode(), undefined, { env: { [DEPTH_ENV]: '5' } });
  const doc = readState(run);
  assert.deepEqual(doc.orchestrator.options.delegation, expected);
  // A freeze naming --host=opencode records the same on any build.
  const named = frozenRun(t, null, undefined, { args: ['--host=opencode'] });
  assert.deepEqual(readState(named.run).orchestrator.options.delegation, expected);

  assert.equal(runHost(doc), 'opencode');
  assert.equal(frozenHost(doc.orchestrator.options.delegation), 'opencode');
  assert.equal(frozenHost({ source: 'cockpit driver: SDK nesting checked at 0.3.285 (opencode default)' }), 'opencode');
  assert.equal(frozenHost({ source: 'copilot default' }), 'copilot');
  assert.equal(frozenHost({ source: 'claude default' }), 'claude');
  assert.equal(frozenHost({ source: DEPTH_ENV }), 'claude');
  assert.equal(frozenOnCopilot(doc.orchestrator.options.delegation), false);
  assert.equal(frozenOnCopilot({ source: 'copilot default' }), true);

  // The verifier node runs its loop in the main session, with the host's reason.
  const write = engine(opencode(), ['write-state', `--state=${run.state}`],
    { nodes: { analysis: { status: 'completed' }, approval: { status: 'completed' }, implementation: { status: 'completed' }, review: { status: 'running' } } }, env);
  assert.equal(write.code, 0, write.stderr);
  const step = engine(opencode(), ['runner-step', `--state=${run.state}`, '--node=review'], undefined, env);
  assert.equal(step.code, 0, step.stderr);
  assert.deepEqual(JSON.parse(step.stdout), { next: 'inline', reason: OPENCODE_REASON });
  // A record reading nested, by hand here because no patch can set it, still runs inline there.
  const text = fs.readFileSync(run.state, 'utf8');
  const nested = text.replace(/delegation: \{[^}]*\}/, 'delegation: {mode: nested, depth: 1, source: "opencode default"}');
  assert.notEqual(nested, text);
  fs.writeFileSync(run.state, nested);
  const kept = engine(opencode(), ['runner-step', `--state=${run.state}`, '--node=review'], undefined, env);
  assert.equal(kept.code, 0, kept.stderr);
  assert.deepEqual(JSON.parse(kept.stdout), { next: 'inline', reason: OPENCODE_REASON });

  // Copilot and Claude Code record what they always did.
  assert.deepEqual(readState(frozenRun(t, null, undefined, { args: ['--host=copilot'] }).run).orchestrator.options.delegation,
    { mode: 'inline', depth: 4, source: 'copilot default', reason: COPILOT_REASON });
  assert.deepEqual(readState(frozenRun(t, null, undefined, { args: ['--host=claude'] }).run).orchestrator.options.delegation,
    { mode: 'nested', depth: 3, source: 'claude default' });
});

// ---------------------------------------------------------------------------
// dispatch names and the model text
// ---------------------------------------------------------------------------

test('dispatchName on OpenCode: maister-<agent>, a copy id for a set and listed model, explore for Explore and general for general-purpose and Plan, never a copy', t => {
  const definition = planDefinition(t, ['Explore', 'general-purpose', 'Plan', 'information-gatherer', 'gap-analyzer']);
  // Every model is listed, so each set model dispatches its copy; the built-ins never do.
  const { run, env } = frozenRun(t, opencode(), definition, { config: `${MODELS}    Plan: { tier: deep }\n`, listed: [LIGHT, 'anthropic/claude-opus-5'] });
  const names = delegateLines(briefLines(opencode(), run, 'step', env)).map(line => line.slice(2, line.indexOf(': ')));
  assert.deepEqual(names, ['explore', 'general', 'general', 'maister-information-gatherer', `maister-gap-analyzer--${DEEP_COPY}`]);

  // An agent: step names its copy on the runs line; nothing set, the base agent.
  const audit = briefLines(opencode(), run, 'audit', env)[1];
  assert.match(audit, new RegExp(`^runs: agent:spec-auditor — subagent tool as maister-spec-auditor--${DEEP_COPY}, `), audit);
  const bare = frozenRun(t, opencode(), definition);
  assert.match(briefLines(opencode(), bare.run, 'audit', bare.env)[1], /^runs: agent:spec-auditor — subagent tool as maister-spec-auditor, agent maister-spec-auditor, model session /);

  // A copy whose model opencode models did not list is the base agent.
  const unlisted = frozenRun(t, opencode(), definition, { config: MODELS, listed: [LIGHT] });
  const shown = delegateLines(briefLines(opencode(), unlisted.run, 'step', unlisted.env));
  assert.ok(shown.at(-1).startsWith('- maister-gap-analyzer: agent maister-gap-analyzer, model session '), shown.at(-1));
});

test('modelText on OpenCode prints the agent id form with no effort, and the resolution\'s notes after it', t => {
  const definition = planDefinition(t, ['Explore', 'gap-analyzer']);
  const { run, env } = frozenRun(t, opencode(), definition, { config: MODELS, listed: [LIGHT, 'anthropic/claude-opus-5'] });
  const lines = briefLines(opencode(), run, 'step', env);
  assert.deepEqual(delegateLines(lines), [
    `- explore: agent explore, model session (source: shipped agents.Explore, tier light) — note: ${EXPLORE_NOTE}`,
    `- maister-gap-analyzer--${DEEP_COPY}: agent maister-gap-analyzer--${DEEP_COPY}, model ${DEEP} (source: project agents.gap-analyzer, tier deep)`,
  ]);
  assert.equal(lines.filter(line => / effort /.test(line)).length, 0, 'no line names an effort');

  // A set model the freeze found unlisted dispatches the base agent, saying why.
  const unlisted = frozenRun(t, opencode(), definition, { config: MODELS, listed: [LIGHT] });
  assert.equal(delegateLines(briefLines(opencode(), unlisted.run, 'step', unlisted.env))[1],
    `- maister-gap-analyzer: agent maister-gap-analyzer, model session (source: project agents.gap-analyzer, tier deep) — note: ${DEEP} is not in the list opencode models gave when this run started, so gap-analyzer runs on the session's model`);
});

// ---------------------------------------------------------------------------
// tool words
// ---------------------------------------------------------------------------

test('the tool words on OpenCode are the subagent tool and the skill tool, and a skill: step names maister-<skill>; Claude Code\'s are as before', t => {
  const definition = planDefinition(t, ['gap-analyzer']);
  const { run, env } = frozenRun(t, opencode(), definition);
  const step = briefLines(opencode(), run, 'step', env);
  assert.equal(step[1], 'runs: direct:step — inline, its delegates dispatched through the subagent tool');
  const line = step.find(each => each.startsWith('delegates: '));
  assert.match(line, /^delegates: dispatch each agent below through the subagent tool, as the agent id beside it, whatever the size of the project or the task — never do its work in this session\. /);
  assert.equal(briefLines(opencode(), run, 'scan', env)[1], 'runs: skill:codebase-analyzer — skill tool as maister-codebase-analyzer');
  assert.match(briefLines(opencode(), run, 'audit', env)[1], /^runs: agent:spec-auditor — subagent tool as /);

  const claude = frozenRun(t, null, definition);
  const own = briefLines(null, claude.run, 'step', claude.env);
  assert.equal(own[1], 'runs: direct:step — inline, its delegates dispatched through the Task tool');
  assert.match(own.find(each => each.startsWith('delegates: ')), /^delegates: dispatch each agent below through the Task tool, on the model and effort beside it, whatever /);
  assert.equal(briefLines(null, claude.run, 'scan', claude.env)[1], 'runs: skill:codebase-analyzer — Skill tool');
  assert.match(briefLines(null, claude.run, 'audit', claude.env)[1], /^runs: agent:spec-auditor — Task tool as maister:spec-auditor, model /);
});

test('a brief\'s delegate line prints - explore: for an Explore delegate on OpenCode, and - Explore: on Claude Code', t => {
  const definition = planDefinition(t, ['Explore']);
  const { run, env } = frozenRun(t, opencode(), definition);
  assert.deepEqual(delegateLines(briefLines(opencode(), run, 'step', env)), ['- explore: agent explore, model session (source: shipped agents.Explore, tier light)']);
  const claude = frozenRun(t, null, definition);
  assert.match(delegateLines(briefLines(null, claude.run, 'step', claude.env))[0], /^- Explore: model /);
});

// ---------------------------------------------------------------------------
// the delegate check, own helpers and the studio's command
// ---------------------------------------------------------------------------

test('assertDelegates on OpenCode accepts a prefixed name, a copy id, explore, and general for a declared Plan or general-purpose', t => {
  const definition = planDefinition(t, ['Explore', 'Plan', 'general-purpose', 'gap-analyzer', 'maister:information-gatherer']);
  const closing = delegated => ({
    nodes: { step: { status: 'completed' } },
    node_summaries: { step: { headline: 'The plan is written.', summary: 'One plan.', delegated } },
  });
  const dispatched = ['explore', 'general', `maister-gap-analyzer--${DEEP_COPY}`, 'maister-information-gatherer'];

  const { run, env } = frozenRun(t, opencode(), definition);
  const before = fs.readFileSync(run.state, 'utf8');
  const short = engine(opencode(), ['write-state', `--state=${run.state}`], closing(['explore', 'maister-gap-analyzer']), env);
  assert.equal(short.code, 1, short.stdout);
  assert.match(short.stderr, /state-delegates-unrecorded/);
  assert.match(short.stderr, /does not list Plan, general-purpose, maister:information-gatherer\. Nothing was written\. Dispatch each missing agent through the subagent tool as /);
  assert.equal(fs.readFileSync(run.state, 'utf8'), before);
  const landed = engine(opencode(), ['write-state', `--state=${run.state}`], closing(dispatched), env);
  assert.equal(landed.code, 0, landed.stderr);
  assert.equal(readState(run).workflow.nodes.step.status, 'completed');

  // On Claude Code the OpenCode ids name no declared delegate, and the refusal names the Task tool.
  const claude = frozenRun(t, null, definition);
  const refused = engine(null, ['write-state', `--state=${claude.run.state}`], closing(dispatched), claude.env);
  assert.equal(refused.code, 1, refused.stdout);
  assert.match(refused.stderr, /does not list Explore, Plan, general-purpose, gap-analyzer, maister:information-gatherer\. Nothing was written\. Dispatch each missing agent through the Task tool as /);
});

test('helpersAreOwn on OpenCode reads a maister- name and a copy id as the agent file this plugin ships', t => {
  const definition = planDefinition(t, ['maister-gap-analyzer', `maister-information-gatherer--${DEEP_COPY}`], { agent: `maister-spec-auditor--${DEEP_COPY}` });
  const scratchLine = (root, run, node, env) => {
    const result = engine(root, ['run-context', `--state=${run.state}`, `--node=${node}`], undefined, env);
    assert.equal(result.code, 0, result.stderr);
    return result.stdout.split('\n').find(line => line.startsWith('scratch:'));
  };
  const own = /your instructions carry the rest of the rule$/;

  const { run, env } = frozenRun(t, opencode(), definition);
  assert.match(scratchLine(opencode(), run, 'step', env), own);
  assert.match(scratchLine(opencode(), run, 'audit', env), own);

  // On Claude Code those names are no agent file of this plugin, so the whole rule is printed.
  const claude = frozenRun(t, null, definition);
  assert.doesNotMatch(scratchLine(null, claude.run, 'step', claude.env), own);
  assert.doesNotMatch(scratchLine(null, claude.run, 'audit', claude.env), own);
});

test('turn.mjs names the studio\'s command as each host spells it: /maister-mockup-studio on OpenCode', t => {
  const refusal = root => {
    const run = scratch(t, { type: 'mockup-studio' });
    fs.mkdirSync(run.dir, { recursive: true });
    fs.writeFileSync(run.state, 'task:\n  title: A turn\n');
    const result = runScript(root === null ? path.join(ROOT, 'plugins/maister/skills/mockup-studio/scripts/turn.mjs') : TURN_IN(root),
      ['begin', `--task-path=${run.dir}`], undefined, {}, run.root);
    assert.equal(result.code, 1, result.stdout + result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.code, 'turn-unrecorded');
    return parsed.message;
  };
  assert.match(refusal(opencode()), /start it through the workflow engine, as \/maister-mockup-studio --turn "<note>" --task=/);
  assert.doesNotMatch(refusal(opencode()), /\/maister:/);
  assert.match(refusal(null), /start it through the workflow engine, as \/maister:mockup-studio --turn "<note>" --task=/);
});

// ---- gap analysis (group 13) ----------------------------------------------

test('bareAgent on opencode strips plugin:, maister- and a --<slug> copy suffix; on claude and copilot it strips only the plugin: prefix', async () => {
  const { bareAgent } = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/subagents.mjs');
  for (const name of ['spec-auditor', 'maister-spec-auditor', 'maister:spec-auditor', 'maister-spec-auditor--anthropic-claude-opus-5-high']) {
    assert.equal(bareAgent(name, 'opencode'), 'spec-auditor', name);
  }
  assert.equal(bareAgent('explore', 'opencode'), 'explore', 'a built-in is not a Maister agent: left as it is');
  for (const host of ['claude', 'copilot']) {
    assert.equal(bareAgent('maister:spec-auditor', host), 'spec-auditor', host);
    assert.equal(bareAgent('maister-spec-auditor', host), 'maister-spec-auditor', `${host} keeps a hyphenated name whole`);
    assert.equal(bareAgent('spec-auditor--x', host), 'spec-auditor--x', `${host} keeps a double hyphen`);
  }
});
