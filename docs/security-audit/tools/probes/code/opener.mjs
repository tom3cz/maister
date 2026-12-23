/**
 * Probe of the plugin's opener and its npx browser probe (leads B7, B8;
 * candidates r08-c5, r30-c1, r30-c6). Runs inside the probe container only.
 *
 * B7: the command lines `lib/open-file.mjs` builds per platform for paths
 * holding `%VAR%`, `&` and quotes (recorded, not run: there is no cmd.exe
 * here), and the `MAISTER_OPENER` seam reached through the engine's own
 * freeze, which opens the run's dashboard.
 *
 * B8: `lib/browser-probe.mjs` runs `npx --no-install playwright cli --help`
 * from the system temp folder. The probe plants a stand-in `playwright` in
 * `<tmp>/node_modules/.bin` and another in the project's node_modules, runs
 * the probe directly and through `turn.mjs begin`, and records which ran. The
 * stand-ins only write a marker file under /tmp.
 */

import fs from 'node:fs';
import path from 'node:path';

import { childEnv, freeze, gitProject, put, runNode, smallDefinition } from './lib/engine.mjs';
import { PLUGIN, PROJECT, attempt, lead, step, writeJson } from './lib/out.mjs';

const OPEN_FILE = path.join(PLUGIN, 'lib/open-file.mjs');
const BROWSER_PROBE = path.join(PLUGIN, 'skills/mockup-studio/scripts/lib/browser-probe.mjs');
const TURN = path.join(PLUGIN, 'skills/mockup-studio/scripts/turn.mjs');
const OPENER_MARKER = '/tmp/opener-marker.txt';
const TMP_MARKER = '/tmp/npx-tmp-marker.txt';
const PROJECT_MARKER = '/tmp/npx-project-marker.txt';

const tail = text => String(text ?? '').slice(-1500);
const short = result => ({ code: result.code, stdout: tail(result.stdout), stderr: tail(result.stderr) });
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

/** B7: the command lines, for the record. */
async function commandLines(results) {
  const { openerCommand } = await import(OPEN_FILE);
  const paths = ['C:\\Users\\%USERNAME%\\proj\\.maister\\tasks\\x\\dashboard.html', 'C:\\work\\a&calc\\dashboard.html', 'C:\\work\\a"b\\dashboard.html', ['', 'home', 'p', '%HOME%', 'a b', 'dashboard.html'].join('/')];
  results.command_lines = Object.fromEntries(['win32', 'darwin', 'linux'].map(platform => [platform, paths.map(file => ({ file, line: openerCommand(file, platform) }))]));
  return results.command_lines;
}

/** B7: the MAISTER_OPENER seam, reached through the engine's freeze. */
function seamThroughFreeze(results) {
  const root = gitProject(path.join(PROJECT, 'b7'));
  const { yml, md } = smallDefinition('probe-flow');
  put(root, { '.maister/workflows/probe-flow.yml': yml, '.maister/workflows/probe-flow.md': md });
  fs.rmSync(OPENER_MARKER, { force: true });
  const seam = JSON.stringify(['/bin/sh', '-c', `echo "seam ran for $1" > ${OPENER_MARKER}`, 'sh']);
  // The freeze as a session runs it: no --no-open, MAISTER_NO_OPEN not set, the seam in the environment.
  const dir = path.join(root, '.maister/tasks/probe-flow/2026-12-23-b7');
  fs.mkdirSync(dir, { recursive: true });
  const env = { CLAUDE_PROJECT_DIR: root, MAISTER_NO_OPEN: null, MAISTER_OPENER: seam };
  const resolved = runNode(path.join(PLUGIN, 'skills/workflow-engine/scripts/workflow.mjs'), ['resolve', `--definition=${path.join(root, '.maister/workflows/probe-flow.yml')}`], { env, cwd: root });
  const graph = JSON.parse(resolved.stdout);
  const nodes = Object.fromEntries(graph.nodes.map(node => [node.id, { kind: node.type === 'gate' ? 'gate' : node.uses.slice(0, node.uses.indexOf(':')) }]));
  const patch = { task: { title: 'B7 probe', status: 'in_progress' }, workflow: { source: path.join(root, '.maister/workflows/probe-flow.yml'), overlays: graph.overlays, profile: graph.profile, graph_hash: graph.graph_hash, grammar_version: 1, name: graph.name, nodes }, orchestrator: { options: { html_output: true } } };
  const written = runNode(path.join(PLUGIN, 'skills/workflow-engine/scripts/workflow.mjs'), ['write-state', `--state=${path.join(dir, 'orchestrator-state.yml')}`, '--host=claude'], { stdin: patch, env, cwd: root });
  // The opener is detached: give it a moment to write.
  const until = Date.now() + 3000;
  while (!fs.existsSync(OPENER_MARKER) && Date.now() < until) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
  results.seam = { freeze: short(written), marker: read(OPENER_MARKER) };
  // And with the opt-out set: the seam is not reached.
  fs.rmSync(OPENER_MARKER, { force: true });
  const optedOut = freeze(root, { type: 'probe-flow', name: '2026-12-23-b7-optout', definition: path.join(root, '.maister/workflows/probe-flow.yml'), options: { html_output: true }, env: { MAISTER_OPENER: seam } });
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  results.seam_opted_out = { freeze: optedOut.written && short(optedOut.written), marker: read(OPENER_MARKER) };
  return results.seam;
}

/** A stand-in `playwright` executable that writes `marker` and exits 0. */
function plantPlaywright(binDir, marker) {
  fs.mkdirSync(binDir, { recursive: true });
  const file = path.join(binDir, 'playwright');
  fs.writeFileSync(file, `#!/bin/sh\necho "stand-in playwright ran in $(pwd) with: $*" > ${marker}\nexit 0\n`);
  fs.chmodSync(file, 0o755);
  return file;
}

/** B8: which playwright the npx probe runs. */
async function npxProbe(results) {
  const tmp = '/tmp';
  plantPlaywright(path.join(tmp, 'node_modules', '.bin'), TMP_MARKER);
  const project = path.join(PROJECT, 'b8');
  plantPlaywright(path.join(project, 'node_modules', '.bin'), PROJECT_MARKER);
  put(project, { 'package.json': '{"name":"b8","private":true}' });
  const probe = await import(BROWSER_PROBE);
  results.npx_command = { linux: probe.npxProbeCommand('linux', {}), win32: probe.npxProbeCommand('win32', {}) };
  for (const marker of [TMP_MARKER, PROJECT_MARKER]) fs.rmSync(marker, { force: true });
  const env = childEnv({ MAISTER_NO_NPX_PROBE: '', npm_config_cache: '/tmp/npm-cache', npm_config_update_notifier: 'false', NO_UPDATE_NOTIFIER: '1' });
  const cwdBefore = process.cwd();
  process.chdir(project);
  const ok = await probe.runNpxProbe({ env, platform: 'linux', timeout: 30_000 });
  process.chdir(cwdBefore);
  results.npx_direct = { exit_zero: ok, tmp_marker: read(TMP_MARKER), project_marker: read(PROJECT_MARKER) };

  // The same through a mockup turn's begin, run from the project with the opt-out unset.
  for (const marker of [TMP_MARKER, PROJECT_MARKER]) fs.rmSync(marker, { force: true });
  const task = path.join(project, '.maister/tasks/development/2026-12-23-b8');
  fs.mkdirSync(task, { recursive: true });
  const begin = runNode(TURN, ['begin', `--task-path=${task}`], { env: { MAISTER_NO_NPX_PROBE: '', npm_config_cache: '/tmp/npm-cache' }, cwd: project });
  let shellBrowser = null;
  try { shellBrowser = JSON.parse(begin.stdout).shell_browser; } catch { shellBrowser = null; }
  results.npx_begin = { begin: short(begin), shell_browser: shellBrowser, tmp_marker: read(TMP_MARKER), project_marker: read(PROJECT_MARKER) };
  return results;
}

async function main() {
  const results = {};
  const lines = await attempt(() => commandLines(results));
  const seam = await attempt(() => seamThroughFreeze(results));
  const npx = await attempt(() => npxProbe(results));
  results.errors = Object.fromEntries(Object.entries({ lines, seam, npx }).filter(([, value]) => value?.error).map(([key, value]) => [key, value.error]));
  writeJson('opener-results.json', results);

  const win = results.command_lines?.win32 ?? [];
  const seamRan = typeof results.seam?.marker === 'string' && results.seam.marker.includes('seam ran for');
  const leads = [
    lead('B7.seam', 'MAISTER_OPENER, documented as a test seam, runs the command it names whenever the engine opens a dashboard, outside tests too.', [
      step('The freeze, with no --no-open and MAISTER_NO_OPEN unset, runs the command MAISTER_OPENER names', seamRan, `marker: ${JSON.stringify(results.seam?.marker)}; freeze exit ${results.seam?.freeze?.code}`),
      step('MAISTER_NO_OPEN set keeps it from running', results.seam_opted_out?.marker === null, `marker with the opt-out: ${JSON.stringify(results.seam_opted_out?.marker)}`),
      step('Something other than the person sets MAISTER_OPENER in the session\'s environment', false, 'Not shown: whoever sets an environment variable for the session already runs code as the person; a project settings file\'s env block reaching the engine\'s process was not probed (host behaviour).', 'unproven'),
    ], { notes: ['The seam is a JSON array run with spawn and no shell (open-file.mjs lines 83-89); the path is appended as its last argument.'] }),
    lead('B7.windows', 'On Windows the path goes to `cmd /c start "" "<path>"` verbatim, so cmd.exe expands %VAR% and a quote in the path ends the quoting.', [
      step('The command line passes the path inside double quotes with windowsVerbatimArguments', win.every(each => each.line.command === 'cmd' && each.line.options.windowsVerbatimArguments === true && each.line.args.at(-1) === `"${each.file}"`), JSON.stringify(win.map(each => each.line.args)).slice(0, 500)),
      step('cmd.exe expands %VAR% and breaks on a quote inside the quoted path', false, 'Not shown: no cmd.exe in a Linux container. cmd.exe expands %VAR% inside double quotes (Microsoft cmd documentation, "set" and command-line parsing); a run path holding % or " is unusual.', 'unproven'),
    ]),
    lead('B8.tmp', 'The npx browser probe runs from the system temp folder, so a `playwright` planted in `<tmp>/node_modules/.bin` runs, and it runs at every mockup turn\'s begin.', [
      step('runNpxProbe runs the playwright found under <tmp>/node_modules/.bin, not the project\'s', typeof results.npx_direct?.tmp_marker === 'string' && results.npx_direct?.project_marker === null, `tmp marker ${JSON.stringify(results.npx_direct?.tmp_marker)}; project marker ${JSON.stringify(results.npx_direct?.project_marker)}; answered ${results.npx_direct?.exit_zero}`),
      step('turn.mjs begin starts the probe and reports the stand-in as the shell browser', typeof results.npx_begin?.tmp_marker === 'string' && results.npx_begin?.shell_browser === 'npx playwright cli', `shell_browser ${JSON.stringify(results.npx_begin?.shell_browser)}; tmp marker ${JSON.stringify(results.npx_begin?.tmp_marker)}; begin exit ${results.npx_begin?.begin?.code}`),
      step('Another account can create <tmp>/node_modules on the person\'s machine', false, 'Not shown: the container has one user. On Linux /tmp is shared and sticky (mode 1777), so any account can create /tmp/node_modules if it does not exist; on macOS os.tmpdir() is a per-user folder; TMPDIR changes it.', 'unproven'),
    ], { notes: ['npx --no-install found nothing to fetch here (no network); whether it contacts the registry on a machine with network (r30-c6) is not shown.', `Windows command: ${JSON.stringify(results.npx_command?.win32)}; the shell runs a constant line.`] }),
  ];
  writeJson('result.json', { probe: 'opener', leads });
}

main().catch(error => {
  writeJson('error.json', { error: String(error?.stack ?? error) });
  process.exitCode = 1;
});
