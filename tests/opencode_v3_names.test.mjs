/**
 * Names and project folder of the Maister 3.x bundle: what it registers, what the bundle check
 * finds, and where a run writes. Run through tests/test_opencode_v3_names.py, which converts the
 * source and names the bundle in MAISTER3_BUNDLE and the changes folder in MAISTER3_KIT.
 *
 * The tests of the second half are the cases of the OpenCode port's opencode-host.test.mjs that
 * still apply, with the names of 3.x.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  FIXTURES, PLUGIN, PROJECT_DIR, engineOf, folder, freeze, freezePatch, git, lib, plugin, pluginCopy,
  readState, run as runScript, scratch, snapshot, taskFolder, verb, write, writeFiles,
} from './opencode_v3_engine.mjs';

// OpenCode serves this module itself; here its `define` returns what it is given, as 2.5.1's does.
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, next) {
  if (specifier === '@opencode/plugin') return { url: 'data:text/javascript,export const Plugin = { define: definition => definition };', shortCircuit: true };
  return next(specifier, context);
}`)}`);

const platform = name => import(pathToFileURL(path.join(process.env.MAISTER3_KIT, 'platform', name)).href);
const { renameProjectFolder } = await platform('build.mjs');
const { checkBundle } = await platform('bundle-check.mjs');

const OPTIONAL = path.join(FIXTURES, 'optional-step.yml');
const NODE_BRIEF = path.join(FIXTURES, 'node-brief.yml');
const readText = file => fs.readFileSync(path.join(PLUGIN, file), 'utf8');
const REGISTRY = JSON.parse(readText('registry.json'));

/** A stand-in OpenCode that keeps what a plugin registers and every prompt a command sends. */
function standIn(directory) {
  const seen = { skills: [], agents: [], commands: [], prompts: [] };
  const kept = list => ({
    transform: async edit => {
      edit({ list: () => [], add: each => list.push(each), update: (id, fill) => { const each = { id }; fill(each); list.push(each); } });
    },
  });
  const hook = { hook: async () => {} };
  return {
    seen,
    ctx: {
      location: { directory }, skill: kept(seen.skills), agent: kept(seen.agents), command: kept(seen.commands),
      tool: hook, permission: hook, shell: hook,
      session: { ...hook, prompt: async request => { seen.prompts.push(request); } },
      event: { subscribe: () => (async function* none() {})() },
    },
  };
}

// ---- the bundle -------------------------------------------------------------------------------

test('the plugin registers 21 commands, 22 skills and 29 agents, all maister3-, each command opening with its marker line', async t => {
  assert.equal(JSON.parse(readText('package.json')).name, 'maister3');
  assert.equal((await plugin('lib/host-env.mjs')).OPENCODE_PREFIX, 'maister3-');
  const { default: entry } = await plugin('plugin.mjs');
  assert.equal(entry.id, 'maister3');

  const { seen, ctx } = standIn(folder(t));
  const errors = t.mock.method(console, 'error', () => {});
  const dispose = await entry.setup(ctx);
  t.after(dispose);
  assert.deepEqual(errors.mock.calls.map(call => call.arguments), [], 'nothing is logged');
  assert.deepEqual([seen.commands.length, seen.skills.length, seen.agents.length], [21, 22, 29]);
  const named = [
    ...seen.commands.map(each => each.name), ...seen.skills.flatMap(each => [each.id, each.name]), ...seen.agents.flatMap(each => [each.id, each.name]),
  ];
  assert.deepEqual(named.filter(name => !/^maister3-[a-z][a-z0-9-]*$/.test(name)), []);

  for (const command of seen.commands) await command.execute({ sessionID: 'ses_1', prompt: { text: 'as typed' } });
  const first = Object.fromEntries(seen.prompts.map((prompt, i) => [seen.commands[i].name, prompt.text.split('\n')[0]]));
  assert.deepEqual(first, Object.fromEntries(seen.commands.map(({ name }) => [name, `<!-- Maister 3.x command: ${name} -->`])));
  assert.match(seen.prompts[0].text, /as typed$/);
});

test('registry.json holds relative paths only, and the plugin root is written as <plugin root>', () => {
  for (const [kind, entries] of Object.entries(REGISTRY)) {
    for (const { id, path: file } of entries) {
      const base = id.slice('maister3-'.length);
      assert.equal(file, kind === 'skills' ? `skills/${base}/SKILL.md` : `${kind}/${base}.md`);
      assert.ok(fs.existsSync(path.join(PLUGIN, file)), file);
    }
  }
  assert.ok(readText('commands/work.md').includes('`node <plugin root>/skills/workflow-engine/scripts/workflow.mjs dispatch-model '));
  assert.ok(readText('skills/update-branch/SKILL.md').includes('(`<plugin root>`)'));
  for (const left of ['interface.json', 'install.mjs', 'hooks/hooks.json', 'types']) assert.ok(!fs.existsSync(path.join(PLUGIN, left)), left);
});

test('one pass renames the project folder, the escaped forms included, and leaves every other name alone', () => {
  for (const [from, to] of [
    ['.maister/tasks', '.maister3/tasks'], ["path.join(root, '.maister', 'docs')", "path.join(root, '.maister3', 'docs')"],
    ['ends in .maister', 'ends in .maister3'], ['`.maister`.', '`.maister3`.'],
    [String.raw`/^@\.maister\/docs\/INDEX\.md$/`, String.raw`/^@\.maister3\/docs\/INDEX\.md$/`],
    [String.raw`"C:\\work\\.maister\\tasks"`, String.raw`"C:\\work\\.maister3\\tasks"`],
  ]) {
    assert.equal(renameProjectFolder(from), to);
    assert.equal(renameProjectFolder(to), to, 'a second pass changes nothing');
  }
  for (const other of ['.maister3/tasks', '.maister-x', '.maister_x', '.maisterly', 'maister/tasks', 'SkillPanel/maister']) {
    assert.equal(renameProjectFolder(other), other);
  }

  assert.ok(readText('lib/maister2.mjs').includes("'.maister'"), 'the names of the other version stay');
  assert.ok(readText('jobs.mjs').includes("'.maister3'"), 'the plugin\'s own files take part');
  assert.ok(readText('skills/workflow-engine/scripts/lib/run-context.mjs').includes(String.raw`@\.maister3\/docs`), 'a pattern is renamed');
});

test('the bundle check passes on the bundle, finds each kind of leftover, and lets each named exception through', t => {
  assert.deepEqual(checkBundle(PLUGIN, { machinePaths: [path.dirname(PLUGIN)] }), []);

  const root = pluginCopy(t);
  const check = () => checkBundle(root, { machinePaths: ['/data/build/work-1', 'C:\\Build\\work 1'] });
  const [md, yml, script] = ['skills/research/SKILL.md', 'skills/workflow-engine/workflows/research.yml', 'jobs.mjs'];
  const plant = (file, line) => {
    const full = path.join(root, file);
    const text = fs.readFileSync(full, 'utf8');
    fs.writeFileSync(full, `${text}${line}\n`);
    try { return check(); } finally { fs.writeFileSync(full, text); }
  };
  for (const [file, line, reason] of [
    [md, 'Look in `.maister/docs/`.', /\.maister\b/],
    [script, "// path.join(project, '.maister', 'tasks')", /\.maister\b/],
    [yml, String.raw`# ^\.maister\/`, /\.maister\b/],
    ['models.yml', '# .maister/config.yml wins', /\.maister\b/],
    [md, 'Type /maister-init.', /maister-init/],
    [script, "// '/maister-whatever'", /\/maister-/],
    [md, 'every `maister-<name>` agent', /maister-/],
    [script, "// 'maister-gap-analyzer'", /maister-gap-analyzer/],
    [yml, '# maister-gap-analyzer', /maister-gap-analyzer/],
    [md, 'Invoke `maister:research`.', /maister:/],
    [md, 'every /maister:* command', /maister:/],
    [script, "// log('maister: the job failed')", /maister:/],
    [yml, '# uses: skill:maister:no-such-skill', /maister:/],
    [md, 'dispatch `maister3-no-such-agent`', /maister3-no-such-agent/],
    [script, '// /home/someone/.opencode/bin/opencode', /path of a machine/],
    [md, 'as in C:\\Users\\someone\\x', /path of a machine/],
    [script, '// /data/build/work-1/plugin', /path of a machine/],
    [script, '// "C:\\\\Build\\\\work 1\\\\plugin"', /path of a machine/],
  ]) {
    const found = plant(file, line);
    assert.equal(found.length, 1, `${file}: ${line}\n${found.join('\n')}`);
    assert.ok(found[0].startsWith(`${file}:`), found[0]);
    assert.match(found[0], reason);
  }
  for (const [file, line] of [
    ['lib/maister2.mjs', "// '.maister' '/maister-development' 'maister-gap-analyzer'"],
    [md, '`maister@maister-plugins`, `maister@maister-plugins-beta`, `maister@maister-plugins-2x`, `maister-copilot@maister-plugins-2x`'],
    ['skills/workflow-engine/scripts/lib/git-tree.mjs', "// path.join(os.tmpdir(), 'maister-snapshot-')"],
    [script, "  claude: '/maister:mockup-studio',"],
    [script, "  copilot: '/maister:mockup-studio',"],
    [yml, '# uses: skill:maister:codebase-analyzer'],
    [md, 'The project folder is `.maister3/`; `.maister-x` is another name; run `/maister3-init`.'],
  ]) assert.deepEqual(plant(file, line), [], `${file}: ${line}`);

  // Beside the names: the parts that make the folder a plugin of 3.x.
  for (const [file, from, to, reason] of [
    ['lib/host-env.mjs', "'maister3-'", "'maister4-'", /OPENCODE_PREFIX/],
    ['package.json', '"maister3"', '"maister"', /package\.json/],
    ['plugin.mjs', "id: 'maister3'", "id: 'maister'", /plugin\.mjs/],
    ['registry.json', '"path": "agents/', '"path": "/x/agents/', /registry\.json/],
    ['lib/host.mjs', "SHIPPED_HOST = 'opencode'", "SHIPPED_HOST = 'claude'", /SHIPPED_HOST/],
    ['commands/work.md', '<!-- Maister 3.x command: maister3-work -->\n', '', /marker line/],
    ['commands/work.md', 'the `skill` tool', 'the Skill tool', /Skill tool/],
  ]) {
    const full = path.join(root, file);
    const text = fs.readFileSync(full, 'utf8');
    assert.ok(text.includes(from), `${file}: ${from}`);
    fs.writeFileSync(full, text.replace(from, to));
    assert.match(check().join('\n'), reason, file);
    fs.writeFileSync(full, text);
  }
  assert.deepEqual(check(), []);
});

// ---- the project folder -----------------------------------------------------------------------

test('a run writes only under .maister3/, and both versions\' folders are left out of what it changed', async t => {
  const root = folder(t);
  const project = path.join(root, 'app');
  writeFiles(project, { 'src/a.js': 'one\n', '.maister/docs/INDEX.md': 'theirs\n', '.maister3/docs/INDEX.md': 'ours\n' });
  git(root, '-c', 'init.defaultBranch=main', 'init', '-q');
  git(root, 'add', '--all', '--force');
  git(root, 'commit', '-q', '-m', 'initial');

  const run = taskFolder(project);
  const before = snapshot(root);
  const session = { MAISTER_SESSION_ID: 'ses_main' };
  freeze(run, { env: session });
  for (const args of [['resume-check', '--no-open'], ['node-brief', '--node=analysis'], ['scratch-dir', '--for=probe']]) {
    const done = verb([args[0], `--state=${run.state}`, ...args.slice(1)], '', session, project);
    assert.equal(done.code, 0, done.stderr);
  }
  write(run, { nodes: { analysis: { status: 'completed' } } });
  assert.equal(readState(run).workflow.nodes.analysis.status, 'completed');
  const written = snapshot(root);
  const changed = Object.keys(written).filter(file => written[file] !== before[file]);
  assert.ok(changed.includes('app/.maister3/display/sessions/ses_main.json'), changed.join('\n'));
  assert.deepEqual(changed.filter(file => !file.startsWith(`app/${PROJECT_DIR}/`)), []);

  const tree = await lib('git-tree.mjs');
  const repo = tree.repoOf(project);
  const base = tree.commitOf(repo, 'HEAD');
  writeFiles(project, {
    'src/a.js': 'two\n', 'src/new.js': 'new\n', '.maister/docs/INDEX.md': 'changed\n', '.maister/new.md': 'x\n', '.maister3/docs/INDEX.md': 'changed\n',
  });
  const own = ['app/src/a.js', 'app/src/new.js'];
  assert.deepEqual(tree.dirtyPaths(repo), { ok: true, dirty: own });
  assert.deepEqual([...tree.untrackedPaths(repo).paths], ['app/src/new.js']);
  const now = tree.snapshot(repo, base);
  assert.equal(now.ok, true, now.error);
  assert.deepEqual(tree.changedBetween(repo, base, now.tree).changed.map(each => each.path), own);
});

test('a task folder under .maister/ is refused before anything is written, and the message says where to go on', t => {
  const root = folder(t);
  const ours = taskFolder(root);
  freeze(ours);
  const [theirs, by2x, fresh] = ['2026-01-05-sample', '2026-01-06-by-2x', '2026-01-07-fresh']
    .map(name => path.join(root, '.maister/tasks/development', name));
  fs.cpSync(ours.dir, theirs, { recursive: true });
  const plan = path.join(by2x, 'implementation/implementation-plan.md');
  writeFiles(by2x, {
    'orchestrator-state.yml': 'task:\n  title: By hand\n', 'implementation/implementation-plan.md': '# Plan\n',
    // An older run's file, which the candidate store would fold in and write back.
    'standard-candidates.json': JSON.stringify({ candidates: [{ id: 'c1', label: 'A rule', line: '- A rule', destination: 'standards/global/a.md' }] }),
    'analysis/mockups/versions/v001/prototype.html':
      "<script id=\"mockup-scenes\">const scenes = [{ id: 'home', title: 'Home' }]; const render = () => '<p>Home</p>';</script>\n",
    // A viewer of the folder's owner that is gone; neither start nor stop may take the file away.
    'analysis/mockups/.companion.pid': '{"pid":0,"port":1}\n',
  });
  fs.mkdirSync(fresh);
  // A folder that only leads there under another name is that folder.
  const linked = path.join(ours.dir, '..', 'linked');
  fs.symlinkSync(theirs, linked, 'junction');
  const before = snapshot(root);

  const stateIn = dir => `--state=${path.join(dir, 'orchestrator-state.yml')}`;
  const { patch } = freezePatch();
  const calls = [
    ...[theirs, by2x, linked].flatMap(dir => [
      ['resume-check', stateIn(dir)], ['node-brief', stateIn(dir), '--node=analysis'], ['write-state', stateIn(dir)],
      ['scratch-dir', '--for=x', stateIn(dir)], ['dispatch-model', '--agent=gap-analyzer', '--host=opencode', stateIn(dir)],
    ]),
    ['write-state', stateIn(fresh), '--no-open'],
    ['sync-plan', `--plan=${plan}`],
    ['draw-pages', `--file=${plan}`],
    ['review-brief', `--task-path=${by2x}`, '--base=HEAD'],
    ['diagram', `--definition=${OPTIONAL}`, `--out=${path.join(by2x, 'analysis/graph.mmd')}`],
  ].map(args => [args, verb(args, args[0] === 'write-state' ? patch : '', {}, root)]);
  // Every other script that writes to a folder or a file it is given. A viewer started by mistake ends by itself.
  const mockups = path.join(by2x, 'analysis/mockups');
  const [studio, candidates, standards] = ['mockup-studio', 'standards-update/scripts/candidates.mjs', 'docs-manager/scripts/standards.mjs'];
  const tasks = path.join(root, '.maister/tasks');
  const inputs = folder(t);
  writeFiles(inputs, { 'decisions.json': '{"version":1,"decisions":[]}', 'edits.json': '{"version":1,"edits":[]}' });
  const report = `--out=${path.join(by2x, 'verification/report.json')}`;
  const scripts = [
    [`${studio}/scripts/turn.mjs`, 'begin', `--task-path=${by2x}`],
    [`${studio}/scripts/turn.mjs`, 'finish', `--task-path=${ours.dir}`, '--version=v001', `--record=${path.join(by2x, 'turn-result.json')}`],
    [`${studio}/scripts/turn.mjs`, 'ground-clear', `--pack=${path.join(by2x, 'analysis/pack')}`],
    [`${studio}/scripts/frames.mjs`, 'export', `--version-dir=${path.join(mockups, 'versions/v001')}`],
    [`${studio}/server/index.mjs`, 'start', `--root=${mockups}`],
    [`${studio}/server/index.mjs`, 'stop', `--root=${mockups}`],
    [candidates, 'file', `--run=${by2x}`],
    [candidates, 'import', `--tasks=${tasks}`],
    [candidates, 'decisions', `--decisions=${path.join(inputs, 'decisions.json')}`, report],
    [standards, 'edits', `--edits=${path.join(inputs, 'edits.json')}`, report],
    [standards, 'copy', '--chosen=global', `--root=${by2x}`],
  ];
  for (const [file, ...args] of scripts) {
    const done = runScript(path.join(PLUGIN, 'skills', file), args, '', { MAISTER_COMPANION_IDLE_MS: '1000' }, root);
    const answer = JSON.parse(done.stdout);
    const [code, message] = answer.errors ? [answer.errors[0].code, answer.errors[0].message] : [answer.code, answer.message ?? answer.refused?.[0]];
    assert.equal(code, 'task-of-another-maister', `${file} ${args.join(' ')}: ${done.stdout}`);
    calls.push([[file, ...args], { ...done, message }]);
  }
  for (const [args, done] of calls) {
    assert.equal(done.code, 1, `${args.join(' ')}: ${done.stdout}${done.stderr}`);
    const said = done.message ?? (args[0] === 'resume-check' ? JSON.parse(done.stdout).message : done.stderr);
    // The folder that holds every task has no one workflow to name.
    const goOn = args.includes(`--tasks=${tasks}`) ? /`\/maister-<workflow> .*\.maister\/tasks`/ : /`\/maister-development .*2026-01-0\d-.*`/;
    assert.match(said, new RegExp(`Maister 2\\.x.*${goOn.source}.*Maister in Claude Code`, 's'), args.join(' '));
    assert.match(said, /`\.maister3\/`/, args.join(' '));
  }
  assert.deepEqual(snapshot(root), before);
  assert.deepEqual(fs.readdirSync(fresh), []);

  // This version's folder goes on, also in a project that itself lies inside a .maister/ folder.
  assert.equal(verb(['resume-check', `--state=${ours.state}`, '--no-open']).code, 0);
  const inside = taskFolder(path.join(root, '.maister/projects/app'));
  freeze(inside);
  assert.equal(verb(['resume-check', `--state=${inside.state}`, '--no-open']).code, 0);
});

test('a folder of the runs that work in other repositories, .maister/umbrella/, is refused too, and nothing is written', t => {
  const root = folder(t);
  const theirs = path.join(root, '.maister/umbrella/2026-01-05-shared');
  writeFiles(theirs, { 'orchestrator-state.yml': 'task:\n  title: Shared\n' });
  const before = snapshot(root);
  const state = `--state=${path.join(theirs, 'orchestrator-state.yml')}`;
  for (const args of [['node-brief', state, '--node=analysis'], ['write-state', state], ['scratch-dir', '--for=x', state]]) {
    const { code, stdout, stderr } = verb(args, '', {}, root);
    assert.equal(code, 1, `${args[0]}: ${stdout}${stderr}`);
    assert.match(stderr, /lies under `\.maister\/`/, args[0]);
    assert.ok(stderr.includes(theirs), `${args[0]} names the folder`);
  }
  assert.deepEqual(snapshot(root), before);
});

test('the mockup viewer uses ports 3857 to 3860, in the server and in its texts', t => {
  const server = path.join(PLUGIN, 'skills/mockup-studio/server/index.mjs');
  const root = `--root=${folder(t)}`;
  const started = runScript(server, ['start', root]);
  try {
    assert.equal(started.code, 0, started.stdout + started.stderr);
    assert.ok([3857, 3858, 3859, 3860].includes(JSON.parse(started.stdout).port), started.stdout);
  } finally {
    runScript(server, ['stop', root]);
  }
  const texts = ['server/index.mjs', 'references/turn-contract.md', 'references/visual-companion.md'].map(file => `skills/mockup-studio/${file}`);
  for (const file of texts) assert.match(readText(file), /3857–3860/, file);
  assert.deepEqual(Object.entries(snapshot(PLUGIN)).filter(([, text]) => /\b38(?:4[789]|50)\b/.test(text)).map(([file]) => file), []);
});

// ---- carried over from the port: the engine on the opencode host -------------------------------

const ACME = [
  'name: acme', 'version: 1', 'nodes:', '  intake:', '    uses: direct:intake', '    needs: []', '  wrapup:', '    uses: direct:wrapup', '    needs: [intake]',
];

/** A definition beside its prose companion, in a folder of its own. */
function definitionIn(t, lines) {
  const dir = folder(t);
  const prose = '# Acme — node prose\n\n## `intake`\n\nRead the topic.\n\n## `wrapup`\n\nClose out.\n';
  writeFiles(dir, { 'acme.yml': `${lines.join('\n')}\n`, 'acme.md': prose });
  return path.join(dir, 'acme.yml');
}

test('the engine knows claude, copilot and opencode, and an overlay may tune a provider to each of them and no other', async t => {
  assert.deepEqual((await lib('graph.mjs')).HOSTS, ['claude', 'copilot', 'opencode']);
  const file = definitionIn(t, ACME);
  const overlay = path.join(path.dirname(file), 'acme.overlay.yml');
  const validated = provider => {
    fs.writeFileSync(overlay, `extends: acme\ntune:\n  wrapup: {provider: ${provider}}\n`);
    return verb(['validate', `--definition=${file}`, `--overlay=${overlay}`]).stdout;
  };
  for (const provider of ['claude', 'copilot', 'opencode']) {
    // A provider counts only on a node that carries dir:, which this one does not; what is asked is whether the host is known.
    assert.doesNotMatch(validated(provider), /is not a known provider/);
    assert.match(validated(provider), /a provider may only be chosen for a node that carries dir:/);
  }
  assert.match(validated('codex'), /\\"codex\\" is not a known provider/);

  const run = scratch(t);
  for (const args of [['write-state', `--state=${run.state}`, '--host=codex', '--no-open'], ['dispatch-model', '--agent=x', '--host=codex']]) {
    const refused = verb(args, {});
    assert.equal(refused.code, 2);
    assert.match(refused.stderr, /--host is claude, copilot or opencode, not "codex"/);
  }
  assert.equal(fs.existsSync(run.state), false);
  assert.match(verb(['dispatch-model', '--agent=x']).stderr, /dispatch-model needs --host=claude, --host=copilot or --host=opencode/);
});

test('every map keyed by host answers opencode, and a lookup on a host its table lacks throws naming the host', async () => {
  const maps = {
    'graph.mjs': ['PROJECT_HOMES', 'OWN_USER_HOME'], 'resume-check.mjs': ['INSTALL_2X', 'FINISH_2X', 'OLD_NODE_TAIL'],
    'run-context.mjs': ['LISTS_IMPORTED_INDEX'], 'items.mjs': ['HOST_LABELS'], 'subagents.mjs': ['PIN_TAKEN'], 'brief.mjs': ['TOOL_WORDS'],
    'state.mjs': ['DELEGATION_REASONS', 'NEEDS_PERSON_WORDS'], 'node-brief.mjs': ['ASK_FORM', 'FOLDED_QUESTION', 'FOLDED_PROFILE', 'ASK_WITH'],
    'ask-record.mjs': ['QUESTION_LINE', 'ANSWER_NOTE', 'HOST_PICKER'],
  };
  for (const [file, names] of Object.entries(maps)) {
    const module = await lib(file);
    for (const name of names) assert.ok(Object.hasOwn(module[name], 'opencode'), `${file} ${name}`);
  }
  const { CELL_KEYS, SHIPPED } = await lib('subagents.mjs');
  assert.ok(CELL_KEYS.includes('opencode'));
  for (const [rung, cell] of Object.entries(SHIPPED.tiers)) assert.ok(Object.hasOwn(cell, 'opencode'), rung);
  for (const [agent, entry] of Object.entries(SHIPPED.agents)) {
    for (const key of ['tier', 'ceiling']) {
      if (entry[key] !== null && typeof entry[key] === 'object') assert.ok(Object.hasOwn(entry[key], 'opencode'), `${agent} ${key}`);
    }
  }
  const { HOST_ENV, byHost } = await plugin('lib/host-env.mjs');
  assert.ok(Object.hasOwn(HOST_ENV, 'opencode'));
  assert.throws(() => byHost({ claude: 1, copilot: 2 }, 'opencode'), /opencode/);
  assert.equal(byHost({ claude: 1, opencode: 3 }, 'opencode'), 3);
});

test('the guard judges maister3- agents and their copies, and nobody else', async () => {
  const { AGENT_NAMING, judge } = await plugin('hooks/block-destructive-commands.mjs');
  assert.deepEqual(AGENT_NAMING.opencode, { prefix: 'maister3-', ownOnly: true, copies: true, windows: true });
  const judged = agent => judge({ agent, command: 'git clean -fd', host: 'opencode' });
  for (const agent of ['maister3-task-group-implementer', 'maister3-task-group-implementer--opencode-big-pickle']) {
    assert.ok(judged(agent).includes(`blocked for agent '${agent}'`), agent);
  }
  const passed = ['maister3-test-suite-runner', 'maister3-test-suite-runner--lm-qwen', 'maister-task-group-implementer', 'general', 'my-own-agent', ''];
  for (const agent of passed) assert.equal(judged(agent), null, agent);
});

test('the engine names agents, copies and skills maister3-, and reads those names back', async t => {
  const { bareAgent, opencodeAgentId, opencodeCopyId } = await lib('subagents.mjs');
  assert.equal(opencodeAgentId('gap-analyzer', 'omit'), 'maister3-gap-analyzer');
  assert.equal(opencodeCopyId('maister3-gap-analyzer', 'lm/Qwen 3.5#high'), 'maister3-gap-analyzer--lm-qwen-3-5-high');
  assert.equal(opencodeAgentId('Explore', 'omit'), 'explore');
  assert.equal(bareAgent('maister3-gap-analyzer--lm-qwen', 'opencode'), 'gap-analyzer');
  assert.match(verb(['dispatch-model', '--agent=maister3-gap-analyzer', '--host=opencode']).stdout, /agent maister3-gap-analyzer, model session/);

  const run = scratch(t);
  freeze(run);
  write(run, { nodes: { analysis: { status: 'completed' } } });
  const brief = verb(['node-brief', `--state=${run.state}`, '--node=implementation']);
  assert.match(brief.stdout, / as maister3-implementation-plan-executor/, brief.stderr);
});

test('on opencode the session is MAISTER_SESSION_ID, the project the working directory, and no CLAUDE_* variable is read', async t => {
  const env = { CLAUDE_CODE_SESSION_ID: 'claude-session', MAISTER_SESSION_ID: 'maister-session', CLAUDE_PID: '4242' };
  assert.equal((await lib('display-files.mjs')).hostSession(env), 'maister-session');
  const { HOST_ENV, hostEnv } = await plugin('lib/host-env.mjs');
  assert.equal(hostEnv('processId', env), undefined);
  for (const [key, name] of Object.entries(HOST_ENV.opencode)) assert.ok(name === null || name.startsWith('MAISTER_'), key);

  // An agent kept only in Claude Code's configuration folder is found nowhere; OpenCode's own folders are read.
  const root = folder(t);
  const executor = name => `---\nname: ${name}\ndescription: A ${name}.\n---\n`;
  const uses = ['agent:license-checker', 'agent:sbom-builder', 'skill:notes-helper', 'skill:changelog-writer', 'agent:team-linter', 'agent:claude-only'];
  const nodes = uses.flatMap((each, i) => [`  n${i}:`, `    uses: ${each}`, `    needs: [${i ? `n${i - 1}` : ''}]`]);
  writeFiles(root, {
    'config/agents/claude-only.md': executor('claude-only'),
    'project/.opencode/agent/license-checker.md': executor('license-checker'),
    'project/.opencode/agents/sbom-builder.md': executor('sbom-builder'),
    'project/.opencode/skill/notes-helper/SKILL.md': executor('notes-helper'),
    'project/.opencode/skills/changelog-writer/SKILL.md': executor('changelog-writer'),
    'home/.config/opencode/agent/team-linter.md': executor('team-linter'),
    'definitions/lookup.yml': ['name: lookup', 'version: 1', 'nodes:', ...nodes, ''].join('\n'),
  });
  const home = path.join(root, 'home');
  const world = { CLAUDE_CONFIG_DIR: path.join(root, 'config'), CLAUDE_PROJECT_DIR: path.join(root, 'elsewhere'), HOME: home, USERPROFILE: home };
  const project = path.join(root, 'project');
  const result = JSON.parse(verb(['validate', `--definition=${path.join(root, 'definitions/lookup.yml')}`], '', world, project).stdout);
  assert.deepEqual(result.warnings, ['unresolved-reference:n5:agent:claude-only']);
  assert.deepEqual(result.resolved.map(each => each.at), [
    path.join(project, '.opencode/agent/license-checker.md'), path.join(project, '.opencode/agents/sbom-builder.md'),
    path.join(project, '.opencode/skill/notes-helper/SKILL.md'), path.join(project, '.opencode/skills/changelog-writer/SKILL.md'),
    path.join(home, '.config/opencode/agent/team-linter.md'),
  ]);
});

test('what an operator reads on opencode: the 2.x refusal, the Node line, the label and the listed index', async t => {
  const { nodeUnavailable, writtenBy2x } = await lib('resume-check.mjs');
  const refusal = writtenBy2x('opencode');
  assert.doesNotMatch(refusal, /does not run on OpenCode|plugin marketplace|on Claude Code or Copilot/);
  assert.match(refusal, /`\.maister\/`.*`\/maister-<workflow>/);
  assert.match(writtenBy2x('claude'), /To finish it, install the 2\.x line and resume it there: `\/plugin marketplace add/);
  const old = nodeUnavailable('18.19.0', 'opencode');
  assert.match(old.message, /needs Node\.js 20 or newer, and this is Node\.js 18\.19\.0/);
  assert.doesNotMatch(old.message, /2\.x/);
  assert.equal((await lib('items.mjs')).hostLabel('opencode'), 'OpenCode');

  // An OpenCode subagent is given no instructions file, so the listing is its route to the index.
  const run = scratch(t, { type: 'research', name: '2026-01-05-research' });
  freeze(run, { definition: path.join(PLUGIN, 'skills/workflow-engine/workflows/research.yml'), inputs: { question: 'What?' } });
  writeFiles(run.root, { [`${PROJECT_DIR}/docs/INDEX.md`]: '# Index\n' });
  const listed = verb(['run-context', `--state=${run.state}`, '--node=completion']);
  assert.equal(listed.code, 0, listed.stderr);
  assert.ok(listed.stdout.includes(`\n- ${path.join(run.root, PROJECT_DIR, 'docs/INDEX.md')}\n`), listed.stdout);
});

/** A run waiting at a gate, as a driver leaves it. */
async function suspended(run) {
  const gate = 'specification-approval';
  const since = '2026-01-05T09:00:00Z';
  freeze(run, { definition: OPTIONAL, orchestrator: { driver: { kind: 'cockpit', cwd: '/work' } } });
  write(run, { nodes: { specification: { status: 'completed' } }, node_summaries: { specification: { summary: 'Wrote it.' } } });
  writeFiles(run.dir, {
    [`gates/${gate}.request.yml`]: [
      'version: 1', `node: ${gate}`, 'kind: approval', 'question: "Specification complete. Continue?"', 'multiple: false',
      'options:', '  - {id: continue-to-audit, label: "Continue to the audit"}', `asked_at: "${since}"`, 'answer: null', '',
    ].join('\n'),
  });
  (await lib('gate-index.mjs')).refreshIndex(run.dir);
  write(run, { orchestrator: { gate_pending: { node: gate, request: `gates/${gate}.request.yml`, since } }, nodes: { [gate]: { status: 'suspended' } } });
}

test('a printed command takes a path with a space as one word in double quotes, and a rules: pointer can be read back', async t => {
  const root = pluginCopy(t, 'a place');
  const engine = engineOf(root);
  const run = scratch(t, { name: "2026-01-05-a sample's run" });
  freeze(run, { definition: NODE_BRIEF });
  const { state } = run;
  assert.equal((await lib('ask-record.mjs', root)).gateTarget(state, 'approval'), `--state="${state}" --node=approval`);
  const context = runScript(engine, ['run-context', `--state=${state}`, '--node=draft']);
  assert.ok(context.stdout.includes(`node "${engine}" scratch-dir --for=<what it holds> --state="${state}" makes`), context.stdout + context.stderr);
  const brief = (await lib('node-brief.mjs', root)).nodeBrief({ state, node: 'approval' });
  assert.equal(brief.ok, true, JSON.stringify(brief.errors));
  assert.ok(brief.text.includes(`node "${engine}" `), brief.text);
  const pointer = brief.text.split('\n').find(line => line.startsWith('rules: ')).slice('rules: '.length);
  const read = runScript(engine, ['reference', `--at=${pointer}`]);
  assert.equal(read.code, 0, read.stderr);
  assert.match(read.stdout, /§ Node conventions/);
  const resumed = JSON.parse(runScript(engine, ['resume-check', `--state=${state}`, '--no-open']).stdout.split('\n\n')[0]);
  assert.equal(resumed.step_call, `node "${engine}" node-brief --state="${state}" --node=scope`);

  // The resuming section's fallback line, printed when the section cannot be.
  fs.rmSync(path.join(root, 'skills/workflow-engine/references/gates.md'));
  const waiting = scratch(t);
  await suspended(waiting);
  const fallback = runScript(engine, ['resume-check', `--state=${waiting.state}`, '--no-open']).stderr;
  assert.ok(fallback.includes(`print it with node "${engine}" reference --at=`), fallback);
});
