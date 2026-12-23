/**
 * Shared by the code probes that drive the plugin's workflow engine inside a
 * probe container: running a plugin script as a child with a small, named
 * environment (no host variables), a throwaway git project, and the freeze the
 * engine's own Step 4 makes (`resolve`, then one `write-state`).
 *
 * The child's home folder is HOME_DIR on the container's tmpfs, so whatever
 * the engine reads under `~/.claude` or `~/.copilot` is what a probe planted
 * there and nothing of this host's.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { PLUGIN } from './out.mjs';

export const ENGINE = path.join(PLUGIN, 'skills/workflow-engine/scripts/workflow.mjs');
export const HOME_DIR = '/tmp/userdir';

/** The whole environment a plugin child gets: these names and `extra`, nothing inherited but PATH. */
export function childEnv(extra = {}) {
  return {
    PATH: process.env.PATH,
    HOME: HOME_DIR,
    LANG: 'C.UTF-8',
    MAISTER_NO_OPEN: '1',
    MAISTER_NO_NPX_PROBE: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(HOME_DIR, '.gitconfig'),
    ...extra,
  };
}

/** Run one plugin script as a child; `{code, signal, stdout, stderr}`. `env` values of null remove a name. */
export function runNode(script, args = [], { stdin, env = {}, cwd, nodeArgs = [], timeout = 60_000 } = {}) {
  const merged = childEnv(env);
  for (const [key, value] of Object.entries(merged)) if (value === null) delete merged[key];
  fs.mkdirSync(HOME_DIR, { recursive: true });
  const result = spawnSync(process.execPath, [...nodeArgs, script, ...args], {
    input: stdin === undefined ? '' : typeof stdin === 'string' ? stdin : JSON.stringify(stdin),
    encoding: 'utf8', env: merged, cwd, timeout, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024,
  });
  return { code: result.status, signal: result.signal, stdout: result.stdout ?? '', stderr: result.stderr ?? '', error: result.error ? String(result.error.message) : null };
}

/** One engine verb. */
export function engine(args, options = {}) {
  return runNode(ENGINE, args, options);
}

/** A throwaway git project at `root` whose local config names `name` as its user. */
export function gitProject(root, name = 'Probe Git Name') {
  fs.mkdirSync(root, { recursive: true });
  const git = args => spawnSync('git', args, { cwd: root, encoding: 'utf8', env: childEnv() });
  git(['init', '-q']);
  git(['config', 'user.name', name]);
  git(['config', 'user.email', 'probe@example.invalid']);
  git(['config', 'commit.gpgsign', 'false']);
  return root;
}

/** Write `files` (path from `root` → text) under `root`. */
export function put(root, files) {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

/**
 * Freeze `definition` into a new run under `root`: resolve it, then the one
 * write-state that installs the task, every node pending and the options.
 * Returns the run's folder, state file, the resolved graph and both results.
 */
export function freeze(root, { type = 'development', name = '2026-12-23-probe', definition, task = {}, options = {}, env = {}, nodeArgs = [] }) {
  const dir = path.join(root, '.maister', 'tasks', type, name);
  fs.mkdirSync(dir, { recursive: true });
  const state = path.join(dir, 'orchestrator-state.yml');
  const projectEnv = { CLAUDE_PROJECT_DIR: root, ...env };
  const resolved = engine(['resolve', `--definition=${definition}`], { env: projectEnv, cwd: root, nodeArgs });
  let graph = null;
  try { graph = JSON.parse(resolved.stdout); } catch { graph = null; }
  if (!graph) return { dir, state, graph, resolved, written: null };
  const nodes = {};
  for (const node of graph.nodes) nodes[node.id] = { kind: node.type === 'gate' ? 'gate' : node.uses.slice(0, node.uses.indexOf(':')) };
  const patch = {
    task: { title: 'Probe run', status: 'in_progress', ...task },
    workflow: { source: definition, overlays: graph.overlays, profile: graph.profile, graph_hash: graph.graph_hash, grammar_version: 1, name: graph.name, nodes },
    orchestrator: { options },
  };
  const written = engine(['write-state', `--state=${state}`, '--host=claude', '--no-open'], { stdin: patch, env: projectEnv, cwd: root, nodeArgs });
  return { dir, state, graph, resolved, written };
}

/** One write-state patch on a frozen run. */
export function writeState(run, patch, { env = {}, root, nodeArgs = [] } = {}) {
  return engine(['write-state', `--state=${run.state}`], { stdin: patch, env: { ...(root ? { CLAUDE_PROJECT_DIR: root } : {}), ...env }, cwd: root, nodeArgs });
}

/**
 * A small project workflow in the grammar of the plugin's own fixtures: two
 * steps, a plain approval gate, a step after it. `name` is what it is looked
 * up by; `prose` is the node prose file beside it.
 */
export function smallDefinition(name, { specProse = 'Write `implementation/spec.md`.' } = {}) {
  const yml = [
    `name: ${name}`,
    'version: 1',
    'display:',
    '  titles:',
    '    plan-approval: "Approve implementation plan"',
    'html_companions:',
    '  spec: [spec]',
    'nodes:',
    '  spec:',
    '    uses: direct:spec',
    '    needs: []',
    '    outputs:',
    '      artifacts:',
    '        spec: implementation/spec.md',
    '  plan:',
    '    uses: direct:plan',
    '    needs: [spec]',
    '    outputs:',
    '      artifacts:',
    '        plan: implementation/implementation-plan.md',
    '  plan-approval:',
    '    type: gate',
    '    needs: [plan]',
    '    ask: "Plan complete. Continue to the build?"',
    '    options:',
    '      continue-to-build: continue',
    '      revise-plan: {effect: revise, reruns: plan}',
    '      stop-here: stop',
    '  build:',
    '    uses: direct:build',
    '    needs: [plan-approval]',
    '',
  ].join('\n');
  const md = [`# ${name} — node prose`, '', '## `spec`', '', specProse, '', '## `plan`', '', 'Write `implementation/implementation-plan.md`.', '', '## `build`', '', 'Build it.', ''].join('\n');
  return { yml, md };
}

/** Every regular file under `dir` (relative, `/`-separated) whose text contains `needle`. */
export function filesHolding(dir, needle) {
  const found = [];
  const walk = rel => {
    let entries;
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(child);
      else if (entry.isFile()) {
        try { if (fs.readFileSync(path.join(dir, child), 'utf8').includes(needle)) found.push(child); } catch { /* unreadable */ }
      }
    }
  };
  walk('');
  return found.sort();
}
