/**
 * Probe of link following on the plugin's file writes (lead B6; candidates
 * r01-c1, r07-c8, r36-c5) and of the grounding pack's recursive delete (lead
 * B10). Runs inside the probe container only, on throwaway projects under
 * /project; every "outside" file it plants is under /project/outside, standing
 * in for a file the person owns elsewhere.
 *
 * B6 cases: a linked candidate store folder; a link planted at the candidate
 * store's and the Copilot outcome hook's pid-named temporary file; a linked
 * docs folder under the standards edits verb; a grounding source that is a
 * link; and a link at the dashboard refresh's fixed temporary name on resume.
 * The pid-named temporaries are aimed at by planting a link for each of the
 * next pids this container's own pid namespace hands out, as a local process
 * that can list the folder could.
 *
 * B10 cases: `turn.mjs ground-clear` on a folder with files and no pack
 * marker, on a folder that holds a planted grounding.json, on a pack holding a
 * link to a folder outside it, and on a pack folder that is itself a link.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { engine, freeze, gitProject, put, runNode, smallDefinition } from './lib/engine.mjs';
import { PLUGIN, PROJECT, attempt, lead, step, writeJson } from './lib/out.mjs';

const CANDIDATES = path.join(PLUGIN, 'skills/standards-update/scripts/candidates.mjs');
const OUTCOME = path.join(PLUGIN, 'hooks/record-question-outcome.mjs');
const STANDARDS = path.join(PLUGIN, 'skills/docs-manager/scripts/standards.mjs');
const TURN = path.join(PLUGIN, 'skills/mockup-studio/scripts/turn.mjs');
const OUTSIDE = path.join(PROJECT, 'outside');
const ORIGINAL = 'ORIGINAL CONTENT OF A FILE OUTSIDE THE PROJECT\n';

const tail = text => String(text ?? '').slice(-1500);
const short = result => ({ code: result.code, stdout: tail(result.stdout), stderr: tail(result.stderr) });
const read = file => { try { return fs.readFileSync(file, 'utf8'); } catch (error) { return `<${error.code}>`; } };
const isLink = file => { try { return fs.lstatSync(file).isSymbolicLink(); } catch { return false; } };

/** A file outside the project with known content. */
function victim(name) {
  const file = path.join(OUTSIDE, name);
  fs.mkdirSync(OUTSIDE, { recursive: true });
  fs.writeFileSync(file, ORIGINAL);
  return file;
}

/** The pid the next child will get: this namespace hands pids out in order. */
function nextPid() {
  return Number(spawnSync('sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim()) + 1;
}

/** Links `<base>.<pid>.tmp` → `target` for the next `count` pids; returns the pids covered. */
function plantPidLinks(base, target, count = 40) {
  const first = nextPid();
  for (let pid = first; pid < first + count; pid++) fs.symlinkSync(target, `${base}.${pid}.tmp`);
  return [first, first + count - 1];
}

const candidate = id => ({ id, label: `Probe rule ${id}`, line: `- Probe rule ${id} — why: probe; where: probe; shown by: probe`, action: 'new', destination: 'standards/global/conventions.md', evidence: 'probe' });

function runWithCandidates(root, name) {
  const dir = path.join(root, '.maister/tasks/development', name);
  put(dir, { 'standard-candidates.json': JSON.stringify({ version: 3, candidates: [candidate('c1')], already_held: [], consolidated: true }) });
  return dir;
}

/** B6.1: a candidate store folder that is a link to a folder outside the project. */
function linkedStore(results) {
  const root = gitProject(path.join(PROJECT, 'b6-store-link'));
  const outsideStore = path.join(OUTSIDE, 'store-target');
  fs.mkdirSync(outsideStore, { recursive: true });
  fs.mkdirSync(path.join(root, '.maister'), { recursive: true });
  fs.symlinkSync(outsideStore, path.join(root, '.maister/standard-candidates'));
  const dir = runWithCandidates(root, '2026-12-20-linked');
  const result = runNode(CANDIDATES, ['file', `--run=${dir}`, '--today=2026-12-23'], { cwd: root });
  results.linked_store = { run: short(result), outside_files: fs.readdirSync(outsideStore) };
  return results.linked_store;
}

/** B6.2: a link planted at the candidate store's pid-named temporary file for the run's file. */
function candidateTemp(results) {
  const root = gitProject(path.join(PROJECT, 'b6-store-temp'));
  const dir = runWithCandidates(root, '2026-12-20-temp');
  const target = victim('victim-candidates.txt');
  const runFile = path.join(dir, 'standard-candidates.json');
  const pids = plantPidLinks(runFile, target);
  const result = runNode(CANDIDATES, ['file', `--run=${dir}`, '--today=2026-12-23'], { cwd: root });
  results.candidate_temp = { run: short(result), pids, victim_after: read(target).slice(0, 300), victim_changed: read(target) !== ORIGINAL, run_file_is_link: isLink(runFile) };
  return results.candidate_temp;
}

/** B6.3: a link at the Copilot outcome hook's pid-named temporary note. */
function outcomeTemp(results) {
  const root = gitProject(path.join(PROJECT, 'b6-outcome'));
  const dir = path.join(root, '.maister/tasks/development/2026-12-23-active');
  put(dir, { 'orchestrator-state.yml': 'task:\n  title: probe\n', 'display/next.json': '{}' });
  const target = victim('victim-outcome.txt');
  const pids = plantPidLinks(path.join(dir, '.ask.result.json'), target);
  const input = { hook_event_name: 'PostToolUse', tool_name: 'ask_user', tool_input: { questions: [{ question: 'Continue?', options: [{ label: 'Yes' }] }] }, tool_response: 'User responded: Yes', cwd: root };
  const result = runNode(OUTCOME, [], { stdin: input, cwd: root });
  results.outcome_temp = { run: short(result), pids, victim_after: read(target).slice(0, 300), victim_changed: read(target) !== ORIGINAL, note_is_link: isLink(path.join(dir, '.ask.result.json')) };
  return results.outcome_temp;
}

/** B6.4: the standards edits verb under a docs folder that is a link to a folder outside the project. */
function linkedDocs(results) {
  const root = gitProject(path.join(PROJECT, 'b6-docs-link'));
  const outsideDocs = path.join(OUTSIDE, 'docs-target');
  put(outsideDocs, { 'standards/global/errors.md': '## Errors\n\n### Retries\n\nRetry three times.\n' });
  fs.mkdirSync(path.join(root, '.maister'), { recursive: true });
  fs.symlinkSync(outsideDocs, path.join(root, '.maister/docs'));
  put(root, { 'edits.json': JSON.stringify({ version: 1, edits: [{ file: '.maister/docs/standards/global/errors.md', rule: 'Probe', by: 'Probe', text: '\n### Probe\n\nWritten through the link.\n\n' }] }) });
  const result = runNode(STANDARDS, ['edits', '--edits=edits.json'], { cwd: root });
  const after = read(path.join(outsideDocs, 'standards/global/errors.md'));
  results.linked_docs = { run: short(result), outside_after: after, written_outside: after.includes('Written through the link.') };
  return results.linked_docs;
}

/** B6.5: a grounding source that is a link: hashed through it, though the path check passed. */
async function groundingSource(results) {
  const grounding = await import(path.join(PLUGIN, 'skills/mockup-studio/scripts/lib/grounding.mjs'));
  const root = gitProject(path.join(PROJECT, 'b6-grounding'));
  const secret = victim('victim-grounding.txt');
  fs.symlinkSync(secret, path.join(root, 'theme.css'));
  const hashed = grounding.hashSource(root, { path: 'theme.css', kind: 'theme' });
  const expected = grounding.contentHash(fs.readFileSync(secret));
  results.grounding = { inside: grounding.inside('theme.css'), hashed, expected, read_through_link: hashed?.hash === expected };
  return results.grounding;
}

/** r01-c1: the dashboard refresh on resume, with a link at its fixed temporary name. */
function dashboardTemp(results) {
  const root = gitProject(path.join(PROJECT, 'b6-dashboard'));
  const { yml, md } = smallDefinition('probe-flow');
  put(root, { '.maister/workflows/probe-flow.yml': yml, '.maister/workflows/probe-flow.md': md });
  const run = freeze(root, { type: 'probe-flow', definition: path.join(root, '.maister/workflows/probe-flow.yml'), task: { title: 'dashboard temp' }, options: { html_output: true } });
  const dashboardJs = path.join(run.dir, 'dashboard.js');
  // The run as a cloned repository would carry it: a viewer that differs from the plugin's, and a link at the temp name.
  fs.appendFileSync(dashboardJs, '\n// an older viewer\n');
  const target = victim('victim-dashboard.txt');
  fs.symlinkSync(target, `${dashboardJs}.tmp`);
  const resumed = engine(['resume-check', `--state=${run.state}`, '--no-open'], { env: { CLAUDE_PROJECT_DIR: root }, cwd: root });
  const asset = fs.readFileSync(path.join(PLUGIN, 'skills/orchestrator-framework/assets/dashboard.js'), 'utf8');
  const after = read(target);
  results.dashboard_temp = { freeze: run.written && short(run.written), resume: short(resumed), victim_changed: after !== ORIGINAL, victim_is_viewer: after === asset, victim_head: after.slice(0, 160), dashboard_js_is_link: isLink(dashboardJs) };
  return results.dashboard_temp;
}

/** The names under `dir`, recursively, links not followed. */
function listing(dir) {
  const found = [];
  const walk = rel => {
    let entries;
    try { entries = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const child = rel ? `${rel}/${entry.name}` : entry.name;
      found.push(entry.isSymbolicLink() ? `${child}@` : entry.isDirectory() ? `${child}/` : child);
      if (entry.isDirectory()) walk(child);
    }
  };
  walk('');
  return found.sort();
}

/** B10: what ground-clear deletes. */
function groundClear(results) {
  const base = path.join(PROJECT, 'b10');
  const clear = pack => short(runNode(TURN, ['ground-clear', `--pack=${pack}`], { cwd: base }));
  const cases = {};
  // A folder with files and no marker: refused.
  put(path.join(base, 'plain'), { 'notes.md': 'keep\n', 'src/app.js': 'keep\n' });
  cases.plain = { before: listing(path.join(base, 'plain')), run: clear(path.join(base, 'plain')), after: listing(path.join(base, 'plain')) };
  // A folder holding a planted grounding.json: everything else goes.
  put(path.join(base, 'marked'), { 'grounding.json': '{}', 'notes.md': 'gone?\n', 'src/app.js': 'gone?\n' });
  cases.marked = { before: listing(path.join(base, 'marked')), run: clear(path.join(base, 'marked')), after: listing(path.join(base, 'marked')) };
  // A pack holding a link to a folder outside it: the link goes, the folder stays.
  const outsideDir = path.join(OUTSIDE, 'b10-dir');
  put(outsideDir, { 'precious.txt': 'keep\n' });
  put(path.join(base, 'pack-with-link'), { 'grounding.json': '{}' });
  fs.symlinkSync(outsideDir, path.join(base, 'pack-with-link', 'tokens'));
  cases.pack_with_link = { before: listing(path.join(base, 'pack-with-link')), run: clear(path.join(base, 'pack-with-link')), after: listing(path.join(base, 'pack-with-link')), outside_after: listing(outsideDir) };
  // A pack folder that is itself a link to an outside folder with no marker: refused.
  const outsideNoMarker = path.join(OUTSIDE, 'b10-nomarker');
  put(outsideNoMarker, { 'precious.txt': 'keep\n' });
  fs.symlinkSync(outsideNoMarker, path.join(base, 'pack-link-nomarker'));
  cases.pack_link_nomarker = { run: clear(path.join(base, 'pack-link-nomarker')), outside_after: listing(outsideNoMarker) };
  // The same, the outside folder holding a build marker: it is emptied.
  const outsideMarked = path.join(OUTSIDE, 'b10-marked');
  put(outsideMarked, { '.build-started': '{}', 'precious.txt': 'gone?\n' });
  fs.symlinkSync(outsideMarked, path.join(base, 'pack-link-marked'));
  cases.pack_link_marked = { run: clear(path.join(base, 'pack-link-marked')), outside_after: listing(outsideMarked) };
  results.ground_clear = cases;
  return cases;
}

async function main() {
  const results = {};
  const store = await attempt(() => linkedStore(results));
  const cand = await attempt(() => candidateTemp(results));
  const outcome = await attempt(() => outcomeTemp(results));
  const docs = await attempt(() => linkedDocs(results));
  const ground = await attempt(() => groundingSource(results));
  const dash = await attempt(() => dashboardTemp(results));
  const b10 = await attempt(() => groundClear(results));
  results.errors = Object.fromEntries(Object.entries({ store, cand, outcome, docs, ground, dash, b10 }).filter(([, value]) => value?.error).map(([key, value]) => [key, value.error]));
  writeJson('links-results.json', results);

  const leads = [
    lead('B6.linked-folders', 'Writes under the project follow a linked folder: the candidate store and the standards edits write into the folder a committed link names, outside the project.', [
      step('`candidates.mjs file` writes the store\'s files into the folder `.maister/standard-candidates` links to', (store?.outside_files ?? []).length > 0, `outside store after: ${JSON.stringify(store?.outside_files ?? store)}; exit ${store?.run?.code}`),
      step('`standards.mjs edits` writes a standards file through a linked `.maister/docs`', docs?.written_outside === true, `exit ${docs?.run?.code}; outside file now ends ${JSON.stringify(String(docs?.outside_after ?? '').slice(-80))}`),
      step('Git stores a symbolic link, so a cloned repository can carry the link', true, 'git documentation: a symbolic link is stored as a blob of mode 120000 holding its target (git-fast-import(1), mode 120000)', 'documentation'),
    ], { notes: ['standards-shapes.mjs pathFromRoot (lines 52-56) and grounding.mjs inside (lines 71-75) are lexical checks; neither resolves links.'] }),
    lead('B6.pid-temp', 'A link at a pid-named temporary file is written through: the candidate store and the outcome hook overwrite the file the link names, then rename the link into place.', [
      step('The candidate store writes its run file through a link at `<file>.<pid>.tmp`', cand?.victim_changed === true, `victim changed ${cand?.victim_changed}; run file now a link ${cand?.run_file_is_link}; pids planted ${JSON.stringify(cand?.pids)}; victim now ${JSON.stringify(String(cand?.victim_after ?? '').slice(0, 120))}`),
      step('The outcome hook writes its note through a link at `.ask.result.json.<pid>.tmp`', outcome?.victim_changed === true, `victim changed ${outcome?.victim_changed}; note now a link ${outcome?.note_is_link}; victim now ${JSON.stringify(String(outcome?.victim_after ?? '').slice(0, 120))}`),
      step('Another process learns the pid before the write', false, 'Not shown on a person\'s machine: the probe aimed at the next pids of the container\'s own pid namespace. On a host a planter would have to plant one link per likely pid in a folder it can write, while the script runs.', 'unproven'),
    ], { notes: ['The outcome hook is registered only in the Copilot build (B12); Claude Code never starts it.'] }),
    lead('r01-c1', 'Resuming a cloned unfinished run writes the plugin\'s viewer through a link planted at the fixed name dashboard.js.tmp, overwriting the file the link names.', [
      step('A run folder with html output on and a viewer that differs from the plugin\'s is refreshed on resume-check', dash?.resume?.code === 0, `resume-check exit ${dash?.resume?.code}`),
      step('The refresh writes through the link at dashboard.js.tmp', dash?.victim_changed === true && dash?.victim_is_viewer === true, `victim changed ${dash?.victim_changed}, now the plugin's dashboard.js ${dash?.victim_is_viewer}; dashboard.js now a link ${dash?.dashboard_js_is_link}`),
      step('Git stores a symbolic link, so a cloned repository can carry the run folder and the link', true, 'git-fast-import(1): mode 120000, a symbolic link', 'documentation'),
    ], { notes: ['What lands in the victim is the plugin\'s own dashboard.js, not attacker text: the effect is overwriting (destroying) a file the person can write, e.g. a shell start-up file.'] }),
    lead('B6.grounding-read', 'A grounding source that is a link inside the project passes the path check and is read and hashed through the link.', [
      step('The lexical check accepts the link\'s path', ground?.inside === 'theme.css', `inside('theme.css') → ${JSON.stringify(ground?.inside)}`),
      step('hashSource reads the file outside the project the link names', ground?.read_through_link === true, `hash ${ground?.hashed?.hash} equals the outside file's ${ground?.expected}`),
    ], { notes: ['Only a hash comes out of this read (an oracle of change); the pack builder agent reading the same paths is r10-c21.'] }),
  ];
  const b10Refused = /not-a-pack/.test(b10?.plain?.run?.stdout + b10?.plain?.run?.stderr) && JSON.stringify(b10?.plain?.before) === JSON.stringify(b10?.plain?.after);
  const linkRefused = /not-a-pack/.test(b10?.pack_link_nomarker?.run?.stdout + b10?.pack_link_nomarker?.run?.stderr) && (b10?.pack_link_nomarker?.outside_after ?? []).includes('precious.txt');
  const linkKept = (b10?.pack_with_link?.outside_after ?? []).includes('precious.txt');
  leads.push(lead('B10', 'ground-clear deletes recursively only in a folder that holds grounding.json or the build marker; a link inside the pack is removed, not followed.', [
    step('A folder with files and no pack marker is refused and nothing is deleted', b10Refused, `plain: exit ${b10?.plain?.run?.code}, before ${JSON.stringify(b10?.plain?.before)}, after ${JSON.stringify(b10?.plain?.after)}`),
    step('A folder that holds a grounding.json is emptied but for it', JSON.stringify(b10?.marked?.after) === JSON.stringify(['.build-started', '.gitignore', 'grounding.json']) || (b10?.marked?.after ?? []).every(name => ['.build-started', '.gitignore', 'grounding.json'].includes(name)), `marked: before ${JSON.stringify(b10?.marked?.before)}, after ${JSON.stringify(b10?.marked?.after)}`),
    step('A link inside the pack is removed, the folder it names is kept', linkKept, `pack_with_link: after ${JSON.stringify(b10?.pack_with_link?.after)}, outside folder after ${JSON.stringify(b10?.pack_with_link?.outside_after)}`),
    step('A pack that is a link to an outside folder with no marker is refused', linkRefused, `outside after ${JSON.stringify(b10?.pack_link_nomarker?.outside_after)}`),
    step('A pack that is a link to an outside folder holding a marker is emptied', !(b10?.pack_link_marked?.outside_after ?? []).includes('precious.txt'), `outside after ${JSON.stringify(b10?.pack_link_marked?.outside_after)}`),
  ], {
    rejectedBy: b10Refused && linkRefused && linkKept ? 'The not-a-pack check held: a folder holds a deletion only when grounding.json or .build-started is already in it, a link inside the pack is removed rather than followed, and a linked pack with no marker is refused. A folder that already carries a marker (one a repository supplies, or a linked folder holding one) is emptied, which is the verb\'s purpose.' : null,
  }));
  writeJson('result.json', { probe: 'links', leads });
}

main().catch(error => {
  writeJson('error.json', { error: String(error?.stack ?? error) });
  process.exitCode = 1;
});
