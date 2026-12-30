/**
 * Start, move on and read a run of the bundle's engine, for tests/opencode_v3_*.test.mjs.
 *
 * Every verb runs as OpenCode's shell runs it: `node workflow.mjs <verb>` in a child process, a
 * patch as JSON on stdin. A child sees an empty home, an empty git configuration and no session, so
 * neither the person's settings nor a surrounding session reaches it, and nothing opens a browser.
 *
 *     const run = scratch(t);                         // a project with one task folder, removed after the test
 *     freeze(run, { definition: SAMPLE });            // start it
 *     write(run, { nodes: { analysis: { status: 'completed' } } });
 *     verb(['node-brief', `--state=${run.state}`, '--node=approval']).stdout;
 *     readState(run).workflow.nodes;
 *
 * The bundle comes from MAISTER3_BUNDLE, which `run_node_tests` of opencode_v3_support.py sets.
 * Adapted from tests/helpers.mjs of the OpenCode port.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

if (!process.env.MAISTER3_BUNDLE) throw new Error('MAISTER3_BUNDLE names no bundle; run this through tests/test_opencode_v3_*.py');

/** The plugin folder of the bundle, links resolved, as the engine prints its own paths. */
export const PLUGIN = path.join(fs.realpathSync(process.env.MAISTER3_BUNDLE), 'plugins', 'maister3');
const ENGINE_PATH = 'skills/workflow-engine/scripts/workflow.mjs';
export const ENGINE = path.join(PLUGIN, ENGINE_PATH);
export const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'maister3');
export const SAMPLE = path.join(FIXTURES, 'sample.yml');
/** The project folder of 3.x. */
export const PROJECT_DIR = '.maister3';
/** Whom every child answers as; the engine stamps an answer that names nobody with it. */
export const OPERATOR = 'tester';

const HOME = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maister3-home-')));
process.on('exit', () => fs.rmSync(HOME, { recursive: true, force: true }));
fs.writeFileSync(path.join(HOME, 'gitconfig'), '');

const MACHINE_ONLY = /^(?:CLAUDE_|GIT_|XDG_|OPENCODE_|MAISTER_)/;

/** The environment every child sees: nothing of the person's own, with `env` laid over it. */
export function isolated(env = {}) {
  const kept = Object.fromEntries(Object.entries(process.env).filter(([name]) => !MACHINE_ONLY.test(name)));
  return {
    ...kept, HOME, USERPROFILE: HOME, USER: OPERATOR,
    GIT_CONFIG_GLOBAL: path.join(HOME, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
    MAISTER_NO_OPEN: '1', MAISTER_NO_NPX_PROBE: '1', ...env,
  };
}

/**
 * Run a Node script to its end: `{code, stdout, stderr}`. `stdin` is sent as JSON unless it is a string.
 * On OpenCode the engine takes the working directory for the project when no state is named; by default
 * it is an empty folder, never this repository.
 */
export function run(script, args, stdin = '', env = {}, cwd = HOME) {
  const input = typeof stdin === 'string' ? stdin : JSON.stringify(stdin);
  const result = spawnSync(process.execPath, [script, ...args], { input, encoding: 'utf8', env: isolated(env), cwd, timeout: 60_000, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** Run one engine verb of the bundle. */
export const verb = (args, stdin, env, cwd) => run(ENGINE, args, stdin, env, cwd);

/** Import a module of the plugin by its path in it, or of a copy of the plugin at `root`. */
export const plugin = (file, root = PLUGIN) => import(pathToFileURL(path.join(root, file)).href);
/** Import a module of the engine's `scripts/lib/`. */
export const lib = (name, root = PLUGIN) => plugin(`skills/workflow-engine/scripts/lib/${name}`, root);
export const engineOf = root => path.join(root, ENGINE_PATH);

/** A temporary folder, links resolved, removed when the test ends. */
export function folder(t, prefix = 'maister3-test-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A copy of the plugin folder, for a test that changes a file in it or needs an odd `place`, such as one with a space. */
export function pluginCopy(t, place = 'copy') {
  const root = path.join(folder(t), place, 'maister3');
  fs.cpSync(PLUGIN, root, { recursive: true });
  return root;
}

/** Write `files` (path to text) below `root`. */
export function writeFiles(root, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
}

/** Every file below `dir`, `/`-separated, with its content, to compare before and after. Git's own folder is left out. */
export function snapshot(dir) {
  const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => path.join(entry.parentPath ?? entry.path, entry.name))
    .filter(file => !file.split(path.sep).includes('.git'));
  return Object.fromEntries(files.sort().map(file => [path.relative(dir, file).split(path.sep).join('/'), fs.readFileSync(file, 'latin1')]));
}

/** A project with one empty task folder: `{root, dir, state}`. */
export function scratch(t, options) {
  return taskFolder(folder(t), options);
}

/** Another task folder in the project at `root`, for a second run beside the first. */
export function taskFolder(root, { type = 'development', name = '2026-01-05-sample' } = {}) {
  const dir = path.join(root, PROJECT_DIR, 'tasks', type, name);
  fs.mkdirSync(dir, { recursive: true });
  return { root, dir, state: path.join(dir, 'orchestrator-state.yml') };
}

/** Run git in `root`; its stdout. */
export function git(root, ...args) {
  const who = { GIT_AUTHOR_NAME: OPERATOR, GIT_AUTHOR_EMAIL: 'tester@example.com', GIT_COMMITTER_NAME: OPERATOR, GIT_COMMITTER_EMAIL: 'tester@example.com' };
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: isolated(who) });
  if (result.status !== 0) throw new Error(`git ${args.join(' ')} exited ${result.status}: ${result.stderr}`);
  return result.stdout;
}

/** Send a patch through `write-state`; throws when it is refused. */
export function write(run, patch, env) {
  const result = verb(['write-state', `--state=${run.state}`], patch, env);
  if (result.code !== 0) throw new Error(`write-state exited ${result.code}: ${result.stderr}`);
  return result;
}

/**
 * Start a run: `resolve` the definition, then the one write that records the task, the graph with
 * every node pending and the run's inputs. Returns the resolved graph.
 */
export function freeze(run, { definition = SAMPLE, task = {}, orchestrator = {}, inputs = null, env = {} } = {}) {
  const { patch, graph } = freezePatch({ definition, task, orchestrator, inputs });
  write(run, patch, env);
  return graph;
}

/** The patch `freeze` sends, and the graph it was built from. */
export function freezePatch({ definition = SAMPLE, task = {}, orchestrator = {}, inputs = null } = {}) {
  const resolved = verb(['resolve', `--definition=${definition}`]);
  if (resolved.code !== 0) throw new Error(`resolve exited ${resolved.code}: ${resolved.stdout}${resolved.stderr}`);
  const graph = JSON.parse(resolved.stdout);
  const kind = node => (node.type === 'gate' ? 'gate' : node.uses.slice(0, node.uses.indexOf(':')));
  const patch = {
    task: { title: 'Sample run', status: 'in_progress', ...task },
    workflow: {
      source: definition, overlays: graph.overlays, profile: graph.profile, graph_hash: graph.graph_hash, grammar_version: 1,
      name: graph.name, nodes: Object.fromEntries(graph.nodes.map(node => [node.id, { kind: kind(node) }])),
    },
    orchestrator: { ...orchestrator, ...(inputs ? { options: { ...orchestrator.options, inputs } } : {}) },
  };
  return { patch, graph };
}

const { parse } = await lib('state-read.mjs');

/** The run's state as the engine reads it, as plain objects. */
export const readState = run => JSON.parse(JSON.stringify(parse(fs.readFileSync(run.state, 'utf8'))));
