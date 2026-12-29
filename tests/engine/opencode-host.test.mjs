import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { ENGINE_DIR, FIXTURES, freeze, hostTree, run as runScript, scratch, verb, write } from '../helpers.mjs';
import { refreshIndex } from '../../plugins/maister/skills/workflow-engine/scripts/lib/gate-index.mjs';
import { HOST_ENV, byHost, hostEnv, quotedPath } from '../../plugins/maister/lib/host-env.mjs';
import { HOSTS, OWN_USER_HOME, PROJECT_HOMES } from '../../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs';
import { FINISH_2X, INSTALL_2X, OLD_NODE_TAIL, nodeUnavailable, writtenBy2x } from '../../plugins/maister/skills/workflow-engine/scripts/lib/resume-check.mjs';
import { HOST_LABELS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/items.mjs';
import { LISTS_IMPORTED_INDEX } from '../../plugins/maister/skills/workflow-engine/scripts/lib/run-context.mjs';
import { CELL_KEYS, PIN_TAKEN, SHIPPED } from '../../plugins/maister/skills/workflow-engine/scripts/lib/subagents.mjs';
import { TOOL_WORDS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/brief.mjs';
import { DELEGATION_REASONS, NEEDS_PERSON_WORDS } from '../../plugins/maister/skills/workflow-engine/scripts/lib/state.mjs';
import { ANSWER_NOTE, HOST_PICKER, QUESTION_LINE } from '../../plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs';
import { ASK_FORM, ASK_WITH, FOLDED_PROFILE, FOLDED_QUESTION } from '../../plugins/maister/skills/workflow-engine/scripts/lib/node-brief.mjs';

// The engine on the `opencode` host: the host list, every host-keyed map, the
// environment it reads and the paths it prints. A build for a host differs from
// the source by one line of `lib/host.mjs`, so a test of a host's behaviour runs
// a copy of the plugin with that line set (`hostTree`), never a full build.

const DEFINITIONS = path.join(FIXTURES, 'definitions');
const SAMPLE = path.join(DEFINITIONS, 'sample.yml');
const NODE_BRIEF = path.join(DEFINITIONS, 'node-brief.yml');
const OPTIONAL = path.join(DEFINITIONS, 'optional-step.yml');
const RESEARCH = path.join(ENGINE_DIR, 'workflows/research.yml');
const ENGINE_IN = root => path.join(root, 'skills/workflow-engine/scripts/workflow.mjs');
const LIB_IN = (root, name) => pathToFileURL(path.join(root, 'skills/workflow-engine/scripts/lib', name)).href;
const esc = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Today's quoting on Claude Code and Copilot, written out here so a change to the helper cannot move it. */
const today = file => (/\s/.test(file) ? `'${file.replace(/'/g, "'\\''")}'` : file);

/**
 * Every exported host-keyed map, with the hosts it answers. Groups that teach
 * the engine another host-keyed answer add their map here, so a map that leaves
 * `opencode` out fails this file. A map that names only the hosts it differs
 * for lists them; every other map answers each of `HOSTS`.
 */
const HOST_MAPS = [
  { name: 'host-env.mjs HOST_ENV', map: HOST_ENV },
  { name: 'graph.mjs PROJECT_HOMES', map: PROJECT_HOMES },
  { name: 'graph.mjs OWN_USER_HOME', map: OWN_USER_HOME },
  { name: 'resume-check.mjs INSTALL_2X', map: INSTALL_2X },
  { name: 'resume-check.mjs FINISH_2X', map: FINISH_2X },
  { name: 'resume-check.mjs OLD_NODE_TAIL', map: OLD_NODE_TAIL },
  { name: 'run-context.mjs LISTS_IMPORTED_INDEX', map: LISTS_IMPORTED_INDEX },
  // A label only for a host whose actor id does not read as itself.
  { name: 'items.mjs HOST_LABELS', map: HOST_LABELS, hosts: ['copilot', 'opencode'] },
  // The shipped ladder's cells, and every shipped entry given per host.
  ...Object.entries(SHIPPED.tiers).map(([rung, cell]) => ({ name: `subagents.mjs SHIPPED.tiers.${rung}`, map: cell })),
  ...Object.entries(SHIPPED.agents).flatMap(([agent, entry]) => ['tier', 'ceiling']
    .filter(key => entry[key] !== null && typeof entry[key] === 'object')
    .map(key => ({ name: `subagents.mjs SHIPPED.agents.${agent}.${key}`, map: entry[key] }))),
  // The cells a rung or a preset takes: one per host.
  { name: 'subagents.mjs CELL_KEYS', map: Object.fromEntries(CELL_KEYS.map(key => [key, true])) },
  { name: 'subagents.mjs PIN_TAKEN', map: PIN_TAKEN },
  // The words a brief and a refusal name the dispatch tools by, and why a host's runs never nest.
  { name: 'brief.mjs TOOL_WORDS', map: TOOL_WORDS },
  { name: 'state.mjs DELEGATION_REASONS', map: DELEGATION_REASONS },
  // How each host's question is asked, printed and recorded.
  { name: 'node-brief.mjs ASK_FORM', map: ASK_FORM },
  { name: 'node-brief.mjs FOLDED_QUESTION', map: FOLDED_QUESTION },
  { name: 'node-brief.mjs FOLDED_PROFILE', map: FOLDED_PROFILE },
  { name: 'node-brief.mjs ASK_WITH', map: ASK_WITH },
  { name: 'ask-record.mjs QUESTION_LINE', map: QUESTION_LINE },
  { name: 'ask-record.mjs ANSWER_NOTE', map: ANSWER_NOTE },
  { name: 'ask-record.mjs HOST_PICKER', map: HOST_PICKER },
  { name: 'state.mjs NEEDS_PERSON_WORDS', map: NEEDS_PERSON_WORDS },
];

/** A definition beside its prose companion, in a folder removed when the test ends. */
function definitionIn(t, lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opencode-host-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'acme.yml');
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  fs.writeFileSync(path.join(dir, 'acme.md'), '# Acme — node prose\n\n## `intake`\n\nRead the topic.\n\n## `wrapup`\n\nClose out.\n');
  return file;
}

const ACME = [
  'name: acme',
  'version: 1',
  'nodes:',
  '  intake:',
  '    uses: direct:intake',
  '    needs: []',
  '  wrapup:',
  '    uses: direct:wrapup',
  '    needs: [intake]',
];

// ---------------------------------------------------------------------------
// the host list and the host-keyed maps
// ---------------------------------------------------------------------------

test('HOSTS holds claude, copilot and opencode, and an overlay may tune a provider to each of them and no other', t => {
  assert.deepEqual(HOSTS, ['claude', 'copilot', 'opencode']);
  const file = definitionIn(t, ACME);
  const overlay = path.join(path.dirname(file), 'acme.overlay.yml');
  for (const provider of HOSTS) {
    fs.writeFileSync(overlay, `extends: acme\ntune:\n  wrapup: {provider: ${provider}}\n`);
    // A provider counts only on a node that carries dir:, which this one does not; what is asked is whether the host is known.
    const result = verb(['validate', `--definition=${file}`, `--overlay=${overlay}`]);
    assert.doesNotMatch(result.stdout, /is not a known provider/, provider);
    assert.match(result.stdout, /a provider may only be chosen for a node that carries dir:/, provider);
  }
  fs.writeFileSync(overlay, 'extends: acme\ntune:\n  wrapup: {provider: codex}\n');
  const refused = verb(['validate', `--definition=${file}`, `--overlay=${overlay}`]);
  assert.equal(refused.code, 1);
  assert.ok(JSON.parse(refused.stdout).errors.some(error => error.message === '"codex" is not a known provider'), refused.stdout);
});

test('every host-keyed map answers opencode, and a lookup on a host its table lacks throws naming the host', () => {
  for (const { name, map, hosts = HOSTS } of HOST_MAPS) {
    for (const host of hosts) assert.ok(Object.hasOwn(map, host), `${name} has no ${host} entry`);
    assert.ok(Object.hasOwn(map, 'opencode'), `${name} has no opencode entry`);
  }
  // The maps behind a function: each host answers, none falls back.
  for (const host of HOSTS) assert.equal(typeof quotedPath('/work/x', host), 'string');
  assert.throws(() => byHost({ claude: 1, copilot: 2 }, 'opencode'), /opencode/);
  assert.equal(byHost({ claude: 1, opencode: 3 }, 'opencode'), 3);
});

test('the --host refusals and the missing --host line name claude, copilot or opencode', t => {
  const run = scratch(t);
  const freezing = verb(['write-state', `--state=${run.state}`, '--host=codex', '--no-open'], {});
  assert.equal(freezing.code, 2);
  assert.match(freezing.stderr, /--host is claude, copilot or opencode, not "codex"/);
  assert.equal(fs.existsSync(run.state), false);

  const unknown = verb(['dispatch-model', '--agent=x', '--host=codex']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.stderr, /--host is claude, copilot or opencode, not "codex"/);
  const missing = verb(['dispatch-model', '--agent=x']);
  assert.equal(missing.code, 2);
  assert.match(missing.stderr, /dispatch-model needs --host=claude, --host=copilot or --host=opencode/);
});

// ---------------------------------------------------------------------------
// the environment on opencode
// ---------------------------------------------------------------------------

test('on opencode the session id is MAISTER_SESSION_ID and no CLAUDE_* variable is read', async t => {
  const env = { CLAUDE_CODE_SESSION_ID: 'claude-session', MAISTER_SESSION_ID: 'maister-session', CLAUDE_PID: '4242' };
  const opencode = hostTree('opencode');
  const { hostSession } = await import(LIB_IN(opencode, 'display-files.mjs'));
  const source = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs');
  assert.equal(hostSession(env), 'maister-session');
  assert.equal(source.hostSession(env), 'claude-session', 'Claude Code reads the variable it read before');

  // The process id and the subagent depth: none on opencode.
  assert.equal(hostEnv('processId', env, 'opencode'), undefined);
  assert.equal(hostEnv('processId', env, 'claude'), '4242');
  assert.equal(hostEnv('subagentDepth', { CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH: '5' }, 'opencode'), undefined);
  for (const host of ['opencode']) {
    for (const [key, name] of Object.entries(HOST_ENV[host])) {
      assert.ok(name === null || name.startsWith('MAISTER_'), `${host} ${key} reads ${name}`);
    }
  }

  // The project is the working directory, whatever CLAUDE_PROJECT_DIR says.
  const graph = await import(LIB_IN(opencode, 'graph.mjs'));
  const sourceGraph = await import('../../plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs');
  const declared = path.join(os.tmpdir(), 'declared-project');
  const saved = process.env.CLAUDE_PROJECT_DIR;
  process.env.CLAUDE_PROJECT_DIR = declared;
  try {
    assert.equal(graph.projectRoot(), process.cwd());
    assert.equal(sourceGraph.projectRoot(), path.resolve(declared));
  } finally {
    if (saved === undefined) delete process.env.CLAUDE_PROJECT_DIR;
    else process.env.CLAUDE_PROJECT_DIR = saved;
  }

  // CLAUDE_CONFIG_DIR does not move the operator's folders on opencode: an agent
  // kept only there resolves on Claude Code and is found nowhere on opencode.
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opencode-env-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ['project', 'config/agents', 'home']) fs.mkdirSync(path.join(root, dir), { recursive: true });
  fs.writeFileSync(path.join(root, 'config/agents/team-linter.md'), '---\nname: team-linter\ndescription: A linter.\n---\n');
  const file = definitionIn(t, [...ACME.slice(0, 7), '    uses: agent:team-linter', '    needs: [intake]']);
  const world = {
    CLAUDE_CONFIG_DIR: path.join(root, 'config'), CLAUDE_PROJECT_DIR: path.join(root, 'project'),
    HOME: path.join(root, 'home'), USERPROFILE: path.join(root, 'home'), XDG_CONFIG_HOME: path.join(root, 'home/.config'),
    CLAUDE_PLUGIN_ROOT: undefined, MAISTER_PLUGIN_ROOT: undefined,
  };
  const onClaude = JSON.parse(runScript(ENGINE_IN(hostTree('claude')), ['validate', `--definition=${file}`], undefined, world).stdout);
  assert.deepEqual(onClaude.resolved.find(each => each.node === 'wrapup')?.from, 'user');
  const onOpencode = JSON.parse(runScript(ENGINE_IN(opencode), ['validate', `--definition=${file}`], undefined, world, path.join(root, 'project')).stdout);
  assert.ok(onOpencode.warnings.includes('unresolved-reference:wrapup:agent:team-linter'), JSON.stringify(onOpencode.warnings));
});

// ---------------------------------------------------------------------------
// what an operator reads on opencode
// ---------------------------------------------------------------------------

test('on opencode the 2.x refusal points to Claude Code or Copilot, the Node line offers no 2.x, the label reads OpenCode and the index is listed', async t => {
  const refusal = writtenBy2x('opencode');
  assert.match(refusal, /Claude Code or Copilot/);
  assert.ok(refusal.includes('`/plugin marketplace add SkillPanel/maister#release/2.x`'), refusal);
  assert.ok(refusal.includes('`copilot plugin marketplace add SkillPanel/maister#release/2.x`'), refusal);
  // Claude Code and Copilot keep their own one line.
  assert.ok(writtenBy2x('claude').includes('To finish it, install the 2.x line and resume it there: `/plugin marketplace add'));
  assert.ok(!writtenBy2x('claude').includes('copilot plugin'));
  assert.ok(writtenBy2x('copilot').includes('there: `copilot plugin marketplace add'));

  const old = nodeUnavailable('18.19.0', 'opencode');
  assert.match(old.message, /needs Node\.js 20 or newer, and this is Node\.js 18\.19\.0/);
  assert.doesNotMatch(old.message, /2\.x/);
  assert.match(nodeUnavailable('18.19.0', 'claude').message, /stays on the 2\.x line: `\/plugin marketplace add/);

  const { hostLabel } = await import(LIB_IN(hostTree('opencode'), 'items.mjs'));
  assert.equal(HOST_LABELS.opencode, 'OpenCode');
  assert.equal(hostLabel('opencode'), 'OpenCode');

  // An OpenCode subagent is given no CLAUDE.md, so the listing is its route to the index.
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  freeze(run, { definition: RESEARCH, inputs: { question: 'What?' } });
  const docs = path.join(run.root, '.maister/docs');
  fs.mkdirSync(docs, { recursive: true });
  fs.writeFileSync(path.join(docs, 'INDEX.md'), '# Index\n');
  fs.writeFileSync(path.join(run.root, 'CLAUDE.md'), '# Project\n\n1. Read @.maister/docs/INDEX.md first.\n');
  const listed = runScript(ENGINE_IN(hostTree('opencode')), ['run-context', `--state=${run.state}`, '--node=completion']);
  assert.equal(listed.code, 0, listed.stderr);
  assert.match(listed.stdout, new RegExp(`^- ${esc(path.join(docs, 'INDEX.md'))}$`, 'm'));
  assert.doesNotMatch(verb(['run-context', `--state=${run.state}`, '--node=completion']).stdout, /INDEX\.md/);
});

// ---------------------------------------------------------------------------
// paths in printed commands
// ---------------------------------------------------------------------------

/** A run frozen on optional-step and waiting at its gate, as a driver leaves it. */
function suspended(run) {
  const gate = 'specification-approval';
  freeze(run, { definition: OPTIONAL, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote it.' } } });
  fs.mkdirSync(path.join(run.dir, 'gates'), { recursive: true });
  fs.writeFileSync(path.join(run.dir, 'gates', `${gate}.request.yml`), [
    'version: 1', `node: ${gate}`, 'kind: approval', 'question: "Specification complete. Continue?"', 'multiple: false',
    'options:', '  - {id: continue-to-audit, label: "Continue to the audit"}', 'asked_at: "2026-01-05T09:00:00Z"', 'answer: null', '',
  ].join('\n'));
  refreshIndex(run.dir);
  write(run, {
    orchestrator: { gate_pending: { node: gate, request: `gates/${gate}.request.yml`, since: '2026-01-05T09:00:00Z' } },
    nodes: { [gate]: { status: 'suspended' } },
  });
  return run;
}

/** What each of the five printers prints from the tree at `root`, for a run whose path holds a space. */
async function printed(t, root, host) {
  const engine = ENGINE_IN(root);
  const run = scratch(t, { name: "2026-01-05-a sample's run" });
  freeze(run, { definition: NODE_BRIEF });
  const state = path.resolve(run.state);
  const lines = {};

  const { gateTarget } = await import(LIB_IN(root, 'ask-record.mjs'));
  lines.gateTarget = gateTarget(run.state, 'approval');

  const context = runScript(engine, ['run-context', `--state=${run.state}`, '--node=draft']);
  assert.equal(context.code, 0, context.stderr);
  lines.runContext = context.stdout.split('\n').find(line => line.startsWith('scratch: '));

  const { nodeBrief } = await import(LIB_IN(root, 'node-brief.mjs'));
  const brief = nodeBrief({ state: run.state, node: 'draft' });
  assert.equal(brief.ok, true, JSON.stringify(brief.errors));
  lines.nodeBrief = brief.text.split('\n').find(line => line.startsWith('engine skill: '));

  const resume = runScript(engine, ['resume-check', `--state=${run.state}`, '--no-open']);
  assert.equal(resume.code, 0, resume.stderr);
  lines.resumeCheck = JSON.parse(resume.stdout).step_call;

  // The resuming section's fallback line, printed when the section cannot be.
  const own = hostTree(host, { spaced: true, own: t });
  fs.rmSync(path.join(own, 'skills/workflow-engine/references/gates.md'));
  const waiting = suspended(scratch(t));
  const fallback = runScript(ENGINE_IN(own), ['resume-check', `--state=${waiting.state}`, '--no-open']);
  assert.equal(fallback.code, 0, fallback.stderr);
  lines.shellPath = fallback.stderr.split('\n').find(line => line.includes('the resuming section could not be printed'));
  return { lines, engine, ownEngine: ENGINE_IN(own), state };
}

test('quotedPath: double quotes on opencode for a path with whitespace, single quotes kept with $; the five printers print as today on claude and copilot', async t => {
  assert.equal(quotedPath('/work/my project/x.md', 'opencode'), '"/work/my project/x.md"');
  assert.equal(quotedPath('/work/project/x.md', 'opencode'), '/work/project/x.md');
  assert.equal(quotedPath('/work/my $HOME/x.md', 'opencode'), "'/work/my $HOME/x.md'");
  for (const odd of ['"', '`', '%', '!']) {
    assert.equal(quotedPath(`/work/a ${odd}b`, 'opencode'), today(`/work/a ${odd}b`), odd);
  }
  for (const host of ['claude', 'copilot']) {
    for (const file of ['/work/my project/x.md', '/work/project/x.md', "/work/it's mine/x.md"]) {
      assert.equal(quotedPath(file, host), today(file));
    }
  }

  for (const host of ['claude', 'copilot']) {
    const { lines, engine, ownEngine, state } = await printed(t, hostTree(host, { spaced: true }), host);
    assert.equal(lines.gateTarget, `--state=${today(state)} --node=approval`, host);
    assert.ok(lines.runContext.includes(`node ${today(engine)} scratch-dir --for=<what it holds> --state=${today(state)} makes`), `${host}: ${lines.runContext}`);
    assert.equal(lines.nodeBrief, `engine skill: print it whole now with node ${today(engine)} reference --at=SKILL.md, unless it is in this context`, host);
    assert.equal(lines.resumeCheck, `node ${today(engine)} node-brief --state=${today(state)} --node=scope`, host);
    assert.ok(lines.shellPath.includes(`print it with node ${today(ownEngine)} reference --at="references/gates.md`), `${host}: ${lines.shellPath}`);
    assert.ok(today(engine).startsWith("'"), 'the tree path holds a space');
  }

  const { lines, engine, ownEngine, state } = await printed(t, hostTree('opencode', { spaced: true }), 'opencode');
  assert.equal(lines.gateTarget, `--state="${state}" --node=approval`);
  assert.ok(lines.runContext.includes(`node "${engine}" scratch-dir --for=<what it holds> --state="${state}" makes`), lines.runContext);
  assert.equal(lines.nodeBrief, `engine skill: print it whole now with node "${engine}" reference --at=SKILL.md, unless it is in this context`);
  assert.equal(lines.resumeCheck, `node "${engine}" node-brief --state="${state}" --node=scope`);
  assert.ok(lines.shellPath.includes(`print it with node "${ownEngine}" reference --at=`), lines.shellPath);
});

test('on opencode a rules: pointer whose path holds a space stays single-quoted, and reference --at reads it copied whole', async t => {
  const root = hostTree('opencode', { spaced: true });
  const run = scratch(t);
  freeze(run, { definition: NODE_BRIEF });
  const { nodeBrief } = await import(LIB_IN(root, 'node-brief.mjs'));
  const brief = nodeBrief({ state: run.state, node: 'approval' });
  assert.equal(brief.ok, true, JSON.stringify(brief.errors));
  const conventions = path.join(root, 'skills/workflow-engine/references/node-conventions.md');
  const rules = brief.text.split('\n').find(line => line.startsWith('rules: '));
  assert.equal(rules, `rules: '${conventions}' § Node conventions`);

  const pointer = rules.slice('rules: '.length);
  const read = runScript(ENGINE_IN(root), ['reference', `--at=${pointer}`]);
  assert.equal(read.code, 0, read.stderr);
  assert.match(read.stdout, /§ Node conventions/);
});

// ---------------------------------------------------------------------------
// a project's own agents and skills
// ---------------------------------------------------------------------------

test('a project workflow naming an agent or skill kept only in .opencode/ resolves on opencode and is found nowhere on claude', t => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister-opencode-homes-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const project = path.join(root, 'project');
  const executor = name => `---\nname: ${name}\ndescription: A ${name}.\n---\n`;
  const files = {
    'project/.opencode/agent/license-checker.md': executor('license-checker'),
    'project/.opencode/agents/sbom-builder.md': executor('sbom-builder'),
    'project/.opencode/skill/notes-helper/SKILL.md': executor('notes-helper'),
    'project/.opencode/skills/changelog-writer/SKILL.md': executor('changelog-writer'),
    'home/.config/opencode/agent/team-linter.md': executor('team-linter'),
  };
  for (const [relative, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
    fs.writeFileSync(path.join(root, relative), text);
  }
  fs.mkdirSync(path.join(root, 'config'));
  const targets = {
    singular: 'agent:license-checker', plural: 'agent:sbom-builder',
    'skill-singular': 'skill:notes-helper', 'skill-plural': 'skill:changelog-writer', user: 'agent:team-linter',
  };
  const lines = ['name: lookup', 'version: 1', 'nodes:'];
  let previous = '';
  for (const [node, target] of Object.entries(targets)) {
    lines.push(`  ${node}:`, `    uses: ${target}`, `    needs: [${previous}]`);
    previous = node;
  }
  const file = path.join(root, 'definitions/lookup.yml');
  fs.mkdirSync(path.dirname(file));
  fs.writeFileSync(file, `${lines.join('\n')}\n`);
  const env = {
    CLAUDE_PROJECT_DIR: project, CLAUDE_CONFIG_DIR: path.join(root, 'config'),
    HOME: path.join(root, 'home'), USERPROFILE: path.join(root, 'home'), XDG_CONFIG_HOME: undefined,
    CLAUDE_PLUGIN_ROOT: undefined, MAISTER_PLUGIN_ROOT: undefined,
  };

  const onOpencode = JSON.parse(runScript(ENGINE_IN(hostTree('opencode')), ['validate', `--definition=${file}`], undefined, env, project).stdout);
  assert.deepEqual(onOpencode.warnings, []);
  const found = Object.fromEntries(onOpencode.resolved.map(each => [each.node, { from: each.from, at: each.at }]));
  assert.deepEqual(found, {
    singular: { from: 'project', at: path.join(project, '.opencode/agent/license-checker.md') },
    plural: { from: 'project', at: path.join(project, '.opencode/agents/sbom-builder.md') },
    'skill-singular': { from: 'project', at: path.join(project, '.opencode/skill/notes-helper/SKILL.md') },
    'skill-plural': { from: 'project', at: path.join(project, '.opencode/skills/changelog-writer/SKILL.md') },
    user: { from: 'user', at: path.join(root, 'home/.config/opencode/agent/team-linter.md') },
  });

  const onClaude = JSON.parse(runScript(ENGINE_IN(hostTree('claude')), ['validate', `--definition=${file}`], undefined, env, project).stdout);
  assert.deepEqual(onClaude.resolved, []);
  assert.deepEqual(onClaude.warnings, Object.entries(targets).map(([node, target]) => `unresolved-reference:${node}:${target}`));
});

// ---- gap analysis (group 13) ----------------------------------------------

test('the guard\'s agent naming answers every host, and only opencode judges its own prefix, copies and the Windows forms', async () => {
  const { AGENT_NAMING } = await import('../../plugins/maister/hooks/block-destructive-commands.mjs');
  for (const host of HOSTS) assert.ok(Object.hasOwn(AGENT_NAMING, host), `AGENT_NAMING has no ${host} entry`);
  assert.deepEqual(Object.keys(AGENT_NAMING).sort(), [...HOSTS].sort(), 'no entry for a host that does not exist');
  assert.deepEqual(AGENT_NAMING.opencode, { prefix: 'maister-', ownOnly: true, copies: true, windows: true });
  for (const host of ['claude', 'copilot']) {
    assert.deepEqual([AGENT_NAMING[host].ownOnly, AGENT_NAMING[host].copies, AGENT_NAMING[host].windows], [false, false, false], host);
  }
});
