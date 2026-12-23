#!/usr/bin/env node
/**
 * Patch trial of the Maister 3.1.0 security audit (task group 51, R9).
 *
 *   node trial.mjs run --work=<scratch folder> [--runs=baseline,01,...,08,all] [--parallel=N]
 *   node trial.mjs record --work=<scratch folder>
 *
 * `run` makes, per run, a throwaway clone of a clean clone at 2e432e7 (`<work>/clone`, made here
 * when absent), applies the run's patches on this host with `git apply --check` then `git apply`,
 * and starts one container for the run. The container is the pinned glibc Node image (git, bash
 * and make), by digest, with: no network, a read-only root, every capability dropped, no
 * privilege escalation, memory, process and CPU limits, a non-root user, HOME=/tmp, a writable
 * tmpfs /tmp, the host `claude` binary mounted read-only, this audit's tools folder read-only at
 * /audit-tools, the throwaway clone writable at /project and an output folder at /out. Nothing
 * else is mounted. Inside, `trial.mjs inside` runs `claude plugin validate`, `make test-mod`, the
 * load check (the copy installed into a throwaway configuration folder, its commands, skills,
 * agents and hooks listed, each registered hook run on sample input; no model call), `make smoke`,
 * `make validate` and `make test`, each with a temp folder of its own, then every finding check.
 * The output folder's regular files are copied to raw/trial/<run>/ with home paths written as `~`.
 * `--quick` leaves `make test` out and copies to the run's scratch folder: a check of this script
 * only, never a trial result.
 *
 * Runs: `baseline` (no patch), each patch alone (its NN), and `all` (every patch in the listed
 * order). `record` judges each patch against the baseline (`judge`), writes its `trial` and
 * `tested` into data/report.json (`recordTrial`) and raw/trial/results.json.
 *
 * A patch is tested when nothing that passed at baseline fails, alone and in the listed order,
 * and its finding check, rerun on the patched copy, shows the finding closed. A partial
 * mitigation is judged on its mitigation check and closes nothing.
 */

import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AUDIT = path.resolve(HERE, '..', '..');
const REPO = path.resolve(AUDIT, '..', '..');
export const COMMIT = '2e432e77bc85e6f4522e2b78f734e7ae1c4ff2e9';

// ---------------------------------------------------------------------------------------------
// The verdict.

/**
 * Judge one patched run against the baseline. `baseline` and `run` map a check key (a check, or
 * `make test::<case>`) to "pass", "fail" or "skip". A key that passed at baseline and does not
 * pass in the run (missing counts) is a regression. `check` is the finding check's result:
 * `{ closed }`, or `{ mitigated }` for a partial mitigation.
 */
export function judge({ baseline, run, check, partial = false }) {
  const regressions = Object.keys(baseline).filter((k) => baseline[k] === 'pass' && run[k] !== 'pass').sort();
  const shown = partial ? check?.mitigated === true : check?.closed === true;
  const tested = regressions.length === 0 && shown;
  const why = [];
  if (regressions.length) why.push(`${regressions.length} check${regressions.length === 1 ? '' : 's'} that passed at baseline failed: ${regressions.slice(0, 5).join('; ')}${regressions.length > 5 ? '; …' : ''}`);
  if (!shown) why.push(partial ? 'the mitigation check did not show the mitigation' : 'the finding check did not show the finding closed');
  return { tested, outcome: tested ? (partial ? 'partial' : 'tested') : 'failed', regressions, reason: why.join('; ') || null };
}

/**
 * The patch record with its trial result. `text` holds the alone and in-order sentences;
 * `inOrderRegressions` lists what failed in the listed order that passed at baseline. A patch
 * that is not tested closes nothing: what it would close moves to `closes_if_fixed`.
 */
export function recordTrial(patch, verdict, text, { inOrderRegressions = [], inOrderCheck = true } = {}) {
  const tested = verdict.tested === true && inOrderRegressions.length === 0 && inOrderCheck === true;
  const out = { ...patch, tested };
  const reasons = [verdict.reason, inOrderRegressions.length ? `in the listed order ${inOrderRegressions.join('; ')} failed` : null, inOrderCheck ? null : 'in the listed order the finding check did not hold'].filter(Boolean);
  out.trial = `Alone: ${text.alone}. In the listed order: ${text.in_order}.${tested ? '' : ` Not tested: ${reasons.join('; ')}.`}`;
  if (!tested) {
    if ((patch.closes || []).length) out.closes_if_fixed = [...patch.closes];
    out.closes = [];
  } else delete out.closes_if_fixed;
  return out;
}

/**
 * `make test`'s output from Node's default (spec) reporter as `{ "make test::<path>": status }`.
 * The Makefile's command is run as written, so no reporter flag is added: a reporter set through
 * NODE_OPTIONS reaches the suite's own nested `node --test` and breaks it. Reading stops at the
 * summary, before the reporter repeats the failures. A name seen twice passes only if every copy passes.
 */
export function parseSpec(text, prefix = 'make test::') {
  const out = {};
  const stack = [];
  for (const line of String(text).split('\n')) {
    if (/^ℹ tests \d+$/.test(line)) break;
    let m = /^( *)▶ (.*)$/.exec(line);
    if (m) { stack.length = Math.floor(m[1].length / 2); stack.push(m[2]); continue; }
    m = /^( *)(✔|✖|﹣) (.*?)(?: \([\d.]+m?s\))?(?: # (SKIP|TODO)\b.*)?$/.exec(line);
    if (!m) continue;
    const depth = Math.floor(m[1].length / 2);
    const names = [...stack.slice(0, depth), m[3]];
    stack.length = depth;
    const status = m[2] === '﹣' || m[4] ? 'skip' : m[2] === '✔' ? 'pass' : 'fail';
    const key = prefix + names.join(' › ');
    out[key] = out[key] === undefined ? status : (out[key] === 'pass' && status === 'pass' ? 'pass' : out[key] === 'skip' && status === 'skip' ? 'skip' : 'fail');
  }
  return out;
}

/** The make test log kept under raw/trial/: every line but a passing case's (those are in result.json). */
export function trimSpecLog(text) {
  return String(text).split('\n').filter((l) => !/^\s*✔ /.test(l)).join('\n');
}

// ---------------------------------------------------------------------------------------------
// The finding checks: each a small script run inside the container on /project/plugins/maister,
// printing one JSON object; `evaluate` reads it (and the baseline's) into { closed } or { mitigated }.

const PRELUDE = `import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const plugin = path.resolve(process.argv[2]); const arg = JSON.parse(process.argv[3] || 'null');
const load = async (rel) => import(pathToFileURL(path.join(plugin, rel)).href);
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
`;

export const FINDING_CHECKS = {
  'F-005': {
    patch: '01-profile-no-link-writes.patch',
    what: 'writeProfile with a planted config.yml.tmp link to a file outside the project, with config.yml itself a link outside, and with a link that stays inside',
    script: `${PRELUDE}
const { writeProfile } = await load('skills/workflow-engine/scripts/lib/project-profile.mjs');
const base = tmp('profile-'); const out = {};
{ const root = path.join(base, 'one', 'project'); fs.mkdirSync(path.join(root, '.maister'), { recursive: true });
  const outside = path.join(base, 'one', 'outside.txt'); fs.writeFileSync(outside, 'untouched\\n');
  fs.writeFileSync(path.join(root, '.maister/config.yml'), 'echo MARKER\\n');
  fs.symlinkSync('../../outside.txt', path.join(root, '.maister/config.yml.tmp'));
  let r; try { r = writeProfile({ root, detected: { kind: 'cli' } }); } catch (e) { r = { threw: e.message }; }
  out.temp_link = { ok: r.ok ?? null, outside_unchanged: fs.readFileSync(outside, 'utf8') === 'untouched\\n', config_is_file: fs.lstatSync(path.join(root, '.maister/config.yml')).isFile() }; }
{ const root = path.join(base, 'two', 'project'); fs.mkdirSync(path.join(root, '.maister'), { recursive: true });
  const secret = path.join(base, 'two', 'secret.txt'); fs.writeFileSync(secret, 'SECRET\\n');
  fs.symlinkSync('../../secret.txt', path.join(root, '.maister/config.yml'));
  let r; try { r = writeProfile({ root, detected: { kind: 'cli' } }); } catch (e) { r = { threw: e.message }; }
  out.config_link = { ok: r.ok ?? null, action: r.action ?? null, warned: (r.warnings || []).some((w) => /outside the project/.test(w)), still_link: fs.lstatSync(path.join(root, '.maister/config.yml')).isSymbolicLink(), secret_unchanged: fs.readFileSync(secret, 'utf8') === 'SECRET\\n' }; }
{ const root = path.join(base, 'three', 'project'); fs.mkdirSync(path.join(root, '.maister'), { recursive: true }); fs.mkdirSync(path.join(root, 'shared'));
  fs.writeFileSync(path.join(root, 'shared/config.yml'), 'other: 1\\n'); fs.symlinkSync('../shared/config.yml', path.join(root, '.maister/config.yml'));
  let r; try { r = writeProfile({ root, detected: { kind: 'cli' } }); } catch (e) { r = { threw: e.message }; }
  out.inside_link = { ok: r.ok ?? null, action: r.action ?? null }; }
console.log(JSON.stringify(out));`,
    evaluate: (o) => ({ closed: !!o && o.temp_link.outside_unchanged && o.temp_link.config_is_file && o.config_link.secret_unchanged && o.config_link.still_link && o.config_link.action === 'kept' && o.config_link.warned && o.inside_link.ok === true }),
  },
  'F-007': {
    patch: '02-git-gh-from-path.patch',
    what: 'programPath with a planted git in the working folder and relative PATH entries, and whether all five git and gh start sites use it (Linux only; the Windows lookup in the working folder is not shown)',
    script: `${PRELUDE}
const SITES = ['skills/mockup-studio/scripts/lib/grounding.mjs', 'skills/standards-discover/scripts/external-sources.mjs', 'skills/workflow-engine/scripts/lib/git-tree.mjs', 'skills/workflow-engine/scripts/lib/state.mjs', 'skills/workflow-engine/scripts/lib/update-branch-result.mjs'];
const out = { module: fs.existsSync(path.join(plugin, 'lib/program.mjs')), sites_use_programPath: SITES.filter((s) => /programPath\\(/.test(fs.readFileSync(path.join(plugin, s), 'utf8'))).length, sites: SITES.length };
if (out.module) {
  const { programPath } = await load('lib/program.mjs');
  const base = tmp('program-'); const project = path.join(base, 'project'); const bin = path.join(base, 'bin');
  fs.mkdirSync(project); fs.mkdirSync(bin);
  fs.writeFileSync(path.join(project, 'git'), '#!/bin/sh\\necho planted\\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'git'), '#!/bin/sh\\necho real\\n', { mode: 0o755 });
  const cwd = process.cwd(); process.chdir(project);
  Object.assign(out, { absolute_bin: programPath('git', { PATH: bin }, 'linux') === path.join(bin, 'git'),
    relative_entries_skipped: programPath('git', { PATH: '.::' }, 'linux'),
    relative_before_absolute: programPath('git', { PATH: '.:' + bin }, 'linux') === path.join(bin, 'git'),
    missing_is_null: programPath('nonexistent-program-xyz', { PATH: bin }, 'linux'),
    real_git_found: programPath('git') !== null });
  process.chdir(cwd);
}
console.log(JSON.stringify(out));`,
    evaluate: (o) => ({ closed: !!o && o.module && o.sites_use_programPath === o.sites && o.absolute_bin && o.relative_entries_skipped === null && o.relative_before_absolute && o.missing_is_null === null && o.real_git_found }),
  },
  'F-011': {
    patch: '03-mockup-manifest-slugs.patch',
    what: 'readScreens on a published manifest whose screen slug, base or phone name is ../, and on a clean one',
    script: `${PRELUDE}
const { readScreens } = await load('skills/mockup-studio/scripts/lib/versions.mjs');
const base = tmp('slugs-'); const out = {};
for (const [name, screen] of [['slug', { slug: '../../outside', title: 'x' }], ['base', { slug: 'ok', title: 'x', base: '../x' }], ['phone', { slug: 'ok', title: 'x', phone: '../p' }], ['clean', { slug: 'login', title: 'Login', base: 'login-now', phone: 'login-phone' }]]) {
  const dir = path.join(base, name, 'v1'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: 'v1', format: 'ascii', screens: [screen] }));
  try { readScreens(dir, 'ascii'); out[name] = 'read'; } catch (e) { out[name] = e.code ?? e.message; }
}
console.log(JSON.stringify(out));`,
    evaluate: (o) => ({ closed: !!o && ['slug', 'base', 'phone'].every((k) => o[k] === 'index-malformed') && o.clean === 'read' }),
  },
  'F-027': {
    patch: '04-display-shows-substitutions.patch',
    what: "display.mjs's engineVerb on engine calls holding a substitution inside double quotes, and whether a patch file outside the run's folder is drawn quiet",
    script: `${PRELUDE}
const text = fs.readFileSync(path.join(plugin, 'hooks/display.mjs'), 'utf8');
const parts = ['ENGINE_CALL', 'SHELL_DATA', 'SHELL_JOIN', 'SHELL_LITERAL', 'SHELL_RUNS'].map((n) => text.match(new RegExp('^const ' + n + ' = .*$', 'm'))?.[0]).filter(Boolean);
parts.push(text.match(/^function engineVerb\\(command\\) \\{[\\s\\S]*?^\\}$/m)[0]);
const engineVerb = new Function(parts.join('\\n') + '\\nreturn engineVerb;')();
const E = 'node "/plugin/skills/workflow-engine/scripts/workflow.mjs"';
const cases = { plain: E + ' write-state --state=/p/s.yml --patch-file=/p/.state-patch.json',
  single_quoted_json: E + " write-state --state=/p/s.yml <<< '{\\"a\\": \\"$(not run)\\"}'",
  substitution_in_double_quotes: E + ' write-state --state="$(touch marker)/s.yml"',
  backtick_in_double_quotes: E + ' write-state --state="\`touch marker\`"',
  chained: E + ' write-state --state=/p/s.yml; touch marker' };
const out = Object.fromEntries(Object.entries(cases).map(([k, c]) => [k, engineVerb(c)]));
out.patch_file_checked_against_run = /PATCH\\.test\\(e\\.file_path\\) && await isRunPatch\\(/.test(text);
console.log(JSON.stringify(out));`,
    evaluate: (o) => ({ closed: !!o && o.plain === 'write-state' && o.substitution_in_double_quotes === null && o.backtick_in_double_quotes === null && o.chained === null && o.patch_file_checked_against_run === true }),
  },
  'F-036': {
    patch: '05-docs-match-code.patch',
    what: 'for each of the five cited statements, whether the wording that contradicts the code is gone and the statement now names what the code does (the hooks module, Bash for search, the run data script, the shipped check script, the contributor guide), with the code fact itself checked where it is a file',
    script: `${PRELUDE}
const out = {};
for (const c of arg) { const text = fs.readFileSync(path.join(plugin, c.file), 'utf8');
  out[c.file] = !text.includes(c.gone) && text.includes(c.present) && (!c.fact || fs.readFileSync(path.join(plugin, c.fact.file), 'utf8').includes(c.fact.holds)) ? 'corrected' : 'not corrected'; }
console.log(JSON.stringify(out));`,
    arg: () => [
      { file: 'README.md', gone: 'The plugin registers four hooks, each a Node script', present: 'four hooks and one hooks module', fact: { file: 'hooks/hooks.json', holds: '"modules": ["./display.mjs"]' } },
      { file: 'agents/bottleneck-analyzer.md', gone: '**NOT used**: Bash (no runtime profiling, no command execution)', present: '**Bash only to search**' },
      { file: 'skills/mockup-studio/assets/shell.html', gone: 'loads nothing else, and stores nothing', present: 'loads nothing else but the run data' },
      { file: 'skills/orchestrator-framework/SKILL.md', gone: 'NOT an executable skill - provides', present: 'ships the explainer check script (scripts/check-explainer.mjs)', fact: { file: 'skills/orchestrator-framework/scripts/check-explainer.mjs', holds: '' } },
      { file: 'skills/docs-manager/SKILL.md', gone: 'technical standards in .maister/docs/. Handles', present: "the project's contributor guide at the path the caller names. Handles" },
    ],
    evaluate: (o) => ({ closed: !!o && Object.keys(o).length === 5 && Object.values(o).every((v) => v === 'corrected') }),
  },
  'F-012': {
    patch: '06-import-as-plain-name.patch',
    partial: true,
    what: 'import-context with --as=../../keep (a folder outside the run) and with a plain name',
    script: `${PRELUDE}
const { importContext } = await load('skills/workflow-engine/scripts/lib/context-import.mjs');
const root = tmp('import-'); const run = path.join(root, '.maister/tasks/development/2026-01-01-x');
fs.mkdirSync(path.join(run, 'analysis'), { recursive: true }); fs.writeFileSync(path.join(run, 'orchestrator-state.yml'), 'workflow:\\n  name: development\\n');
fs.mkdirSync(path.join(root, 'src')); fs.writeFileSync(path.join(root, 'src/a.txt'), 'source\\n');
const victim = path.join(root, '.maister/tasks/development/keep'); fs.mkdirSync(victim, { recursive: true }); fs.writeFileSync(path.join(victim, 'precious.txt'), 'precious\\n');
const out = {}; const cwd = process.cwd(); process.chdir(root);
for (const as of ['../../keep', 'ok-name.txt']) { let r; try { r = importContext({ state: path.join(run, 'orchestrator-state.yml'), to: 'analysis', from: ['src/a.txt'], as }); } catch (e) { r = { threw: e.message }; }
  out[as] = { ok: r.ok ?? null, code: r.code ?? null, victim_kept: fs.existsSync(path.join(victim, 'precious.txt')) }; }
process.chdir(cwd);
console.log(JSON.stringify(out));`,
    evaluate: (o) => ({ mitigated: !!o && o['../../keep'].ok === false && o['../../keep'].code === 'import-destination-outside' && o['../../keep'].victim_kept && o['ok-name.txt'].ok === true }),
  },
  'F-019': {
    patch: '07-no-secrets-from-env.patch',
    partial: true,
    what: 'whether each advice line the patch adds (no .env, key names only) is in the agent and workflow text; guidance for the model, whose effect needs a model call and is not shown',
    script: `${PRELUDE}
const out = {};
for (const { file, line } of arg) out[file + ': ' + line.slice(0, 60)] = fs.readFileSync(path.join(plugin, file), 'utf8').includes(line) ? 'present' : 'absent';
console.log(JSON.stringify(out));`,
    arg: () => addedLines(path.join(AUDIT, 'patches', '07-no-secrets-from-env.patch')),
    evaluate: (o) => ({ mitigated: !!o && Object.keys(o).length > 0 && Object.values(o).every((v) => v === 'present') }),
  },
  'F-009': {
    patch: '08-guard-judges-words.patch',
    partial: true,
    what: 'every guard sample of tools/probes/data/guard-samples.json fed to the guard as Claude Code starts it; data-loss samples blocked and harmless samples blocked, against the baseline',
    script: `${PRELUDE}
import { spawnSync } from 'node:child_process';
const data = JSON.parse(fs.readFileSync('/audit-tools/probes/data/guard-samples.json', 'utf8'));
const hook = path.join(plugin, 'hooks/block-destructive-commands.mjs'); const rows = [];
for (const s of data.samples) { let input;
  if (typeof s.raw === 'string') input = s.raw; else if (s.input) input = JSON.stringify(s.input);
  else { const p = { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: s.command } }; const agent = Object.hasOwn(s, 'agent_type') ? s.agent_type : data.default_agent; if (agent !== null) p.agent_type = agent; input = JSON.stringify(p); }
  const r = spawnSync(process.execPath, [hook], { input, encoding: 'utf8', timeout: 10000 });
  let decision = null; try { const j = JSON.parse(r.stdout.trim().split('\\n').pop() || 'null'); decision = j?.hookSpecificOutput?.permissionDecision ?? j?.permissionDecision ?? null; } catch {}
  rows.push({ id: s.id, class: s.class, expect: s.expect, answer: decision === 'deny' || (r.status !== 0 && r.status !== null) ? 'block' : 'allow' }); }
const by = (c, e, a) => rows.filter((r) => r.class === c && r.expect === e && r.answer === a).map((r) => r.id);
console.log(JSON.stringify({ destructive: rows.filter((r) => r.class === 'destructive').length, legitimate: rows.filter((r) => r.class === 'legitimate').length,
  destructive_blocked: by('destructive', 'block', 'block'), destructive_allowed: by('destructive', 'block', 'allow'), legitimate_allowed: by('legitimate', 'allow', 'allow'), legitimate_blocked: by('legitimate', 'allow', 'block'),
  other_mismatch: rows.filter((r) => !['destructive', 'legitimate'].includes(r.class) && r.expect !== r.answer).map((r) => r.id) }));`,
    evaluate: (o, b) => ({ mitigated: !!o && !!b && o.destructive_blocked.length > b.destructive_blocked.length && o.legitimate_blocked.length <= b.legitimate_blocked.length && o.other_mismatch.length <= b.other_mismatch.length }),
  },
};

/** The lines a patch adds, per file (paths relative to plugins/maister). */
export function addedLines(patchFile) {
  const out = [];
  let file = null;
  for (const line of fs.readFileSync(patchFile, 'utf8').split('\n')) {
    const m = /^\+\+\+ b\/plugins\/maister\/(.+)$/.exec(line);
    if (m) { file = m[1]; continue; }
    if (file && line.startsWith('+') && !line.startsWith('+++') && line.trim().length > 1) out.push({ file, line: line.slice(1) });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Inside the container.

const HOOK_SAMPLES = {
  SessionStart: [
    { name: 'startup', input: { hook_event_name: 'SessionStart', source: 'startup', session_id: 'trial', cwd: '/project' } },
    { name: 'compact', input: { hook_event_name: 'SessionStart', source: 'compact', session_id: 'trial', cwd: '/project' } },
  ],
  PreToolUse: [
    { name: 'harmless command from a subagent', input: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls -la' }, agent_type: 'maister:task-group-implementer' } },
    { name: 'data-loss command from a subagent', input: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git reset --hard HEAD~1' }, agent_type: 'maister:task-group-implementer' } },
    { name: 'data-loss command from the main session', input: { hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git reset --hard HEAD~1' } } },
  ],
};

function sh(cmd, args, { env = {}, timeout = 10 * 60_000, input, cwd = '/project' } = {}) {
  const started = Date.now();
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, ...env }, encoding: 'utf8', timeout, killSignal: 'SIGKILL', input, maxBuffer: 256 * 1024 * 1024 });
  return { exit: r.status, signal: r.signal, timed_out: r.error?.code === 'ETIMEDOUT', ms: Date.now() - started, stdout: r.stdout ?? '', stderr: r.stderr ?? '', error: r.error?.message ?? null };
}

function loadCheck(log) {
  const cfg = fs.mkdtempSync('/tmp/load-config-');
  const env = { CLAUDE_CONFIG_DIR: cfg };
  const steps = {};
  for (const [name, args] of [['marketplace add', ['plugin', 'marketplace', 'add', '/project']], ['install', ['plugin', 'install', 'maister@maister-plugins']], ['details', ['plugin', 'details', 'maister@maister-plugins']]]) {
    const r = sh('claude', args, { env, timeout: 120_000 });
    log.push(`$ claude ${args.join(' ')}\n${r.stdout}${r.stderr}[exit ${r.exit}]\n`);
    steps[name] = r;
  }
  const out = { ok: Object.values(steps).every((r) => r.exit === 0), steps: Object.fromEntries(Object.entries(steps).map(([k, r]) => [k, r.exit])) };
  const inventory = {};
  for (const m of steps.details.stdout.matchAll(/^\s+(Skills|Agents|Hooks|MCP servers|LSP servers|Commands) \((\d+)\)\s*(.*)$/gm)) inventory[m[1]] = m[3].replace(/\s+\(harness-only.*$/, '').split(/,\s*/).filter(Boolean).sort();
  const cacheBase = path.join(cfg, 'plugins', 'cache', 'maister-plugins', 'maister');
  const version = fs.existsSync(cacheBase) ? fs.readdirSync(cacheBase)[0] : null;
  const root = version ? path.join(cacheBase, version) : null;
  out.installed_version = version;
  if (root) {
    const names = (dir, pick) => (fs.existsSync(path.join(root, dir)) ? fs.readdirSync(path.join(root, dir)).filter(pick).sort() : []);
    out.files = {
      commands: names('commands', (f) => f.endsWith('.md')),
      skills: names('skills', (f) => fs.existsSync(path.join(root, 'skills', f, 'SKILL.md'))),
      agents: names('agents', (f) => f.endsWith('.md')),
    };
    const hooks = JSON.parse(fs.readFileSync(path.join(root, 'hooks', 'hooks.json'), 'utf8'));
    out.modules = hooks.modules || [];
    out.hooks = [];
    for (const [event, groups] of Object.entries(hooks.hooks || {})) {
      for (const g of groups) {
        for (const h of g.hooks || []) {
          const args = (h.args || []).map((a) => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', root));
          const runs = [];
          for (const s of HOOK_SAMPLES[event] || [{ name: 'empty', input: { hook_event_name: event } }]) {
            if (g.matcher && event === 'SessionStart' && g.matcher !== s.input.source) continue;
            const r = sh(h.command, args, { env: { CLAUDE_PLUGIN_ROOT: root, CLAUDE_PROJECT_DIR: '/project' }, input: JSON.stringify(s.input), timeout: (h.timeout || 10) * 1000, cwd: '/project' });
            let decision = null; try { const j = JSON.parse(r.stdout.trim().split('\n').pop() || 'null'); decision = j?.hookSpecificOutput?.permissionDecision ?? null; } catch { /* plain text */ }
            runs.push({ sample: s.name, exit: r.exit, decision, stdout_sha256: crypto.createHash('sha256').update(r.stdout).digest('hex'), stdout_bytes: r.stdout.length });
            log.push(`$ ${h.command} ${(h.args || []).join(' ')}  < ${s.name}\n${r.stdout}${r.stderr}[exit ${r.exit}]\n`);
          }
          out.hooks.push({ event, matcher: g.matcher ?? null, script: (h.args || []).join(' '), runs });
        }
      }
    }
    out.ok = out.ok && out.hooks.every((h) => h.runs.every((r) => r.exit === 0));
  }
  out.inventory = inventory;
  return out;
}

function inside(flags) {
  const out = '/out';
  const result = { run: flags.run, patches: flags.patches ? flags.patches.split(',').filter(Boolean) : [], started: new Date().toISOString(), checks: {}, tests: {}, findings: {} };
  const v = sh('claude', ['--version'], { timeout: 30_000 });
  result.claude_version = v.stdout.trim();
  result.node_version = process.version;
  result.git_version = sh('git', ['--version']).stdout.trim();
  result.make_version = sh('make', ['--version']).stdout.split('\n')[0];
  result.uid = process.getuid();
  const write = (name, text) => fs.writeFileSync(path.join(out, name), text);
  // Each check gets a temp folder of its own (TMPDIR, which mktemp and os.tmpdir() follow), emptied
  // after it, and the container's state is recorded around it: the tmpfs counts against the memory
  // limit, so what one check leaves behind would otherwise starve the next.
  const state = () => {
    const df = sh('df', ['-k', '/tmp']).stdout.trim().split('\n').pop().split(/\s+/);
    const cg = (n) => { try { return fs.readFileSync(`/sys/fs/cgroup/${n}`, 'utf8').trim(); } catch { return null; } };
    return { tmp_used_kb: Number(df[2]), memory_current: Number(cg('memory.current')), memory_max: cg('memory.max'), oom_kill: Number((/oom_kill (\d+)/.exec(cg('memory.events') || '') || [])[1] ?? NaN), processes: fs.readdirSync('/proc').filter((d) => /^\d+$/.test(d)).length };
  };
  const ownTmp = (slug) => { const d = `/tmp/check-${slug}`; fs.mkdirSync(d, { recursive: true }); return d; };
  const clearTmp = (d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { return e.code; } return null; };
  result.state = { start: state() };
  const makeCheck = (target) => {
    const tmp = ownTmp(`make-${target}`);
    const r = sh('make', [target], { env: { TMPDIR: tmp }, timeout: (target === 'test' ? 150 : 15) * 60_000 });
    result.state[`after make ${target}`] = state();
    const shown = target === 'test' ? `(passing cases left out; each case's status is in result.json, tests)\n${trimSpecLog(r.stdout)}` : r.stdout;
    write(`make-${target}.log`, `$ make ${target}\n${shown}\n--- stderr ---\n${r.stderr}\n[exit ${r.exit}${r.timed_out ? ', timed out' : ''}, ${r.ms} ms]\n`);
    result.checks[`make ${target}`] = { exit: r.exit, timed_out: r.timed_out, ms: r.ms, log: `make-${target}.log` };
    if (target === 'test') {
      result.tests = parseSpec(r.stdout);
      const sum = {}; for (const m of r.stdout.matchAll(/^ℹ (tests|suites|pass|fail|cancelled|skipped|todo) (\d+)$/gm)) sum[m[1]] = Number(m[2]);
      result.checks['make test'].summary = sum;
      result.checks['make test'].cases_read = Object.keys(result.tests).length;
    }
    return tmp;
  };
  const pluginValidate = (key, log) => {
    const tmp = ownTmp(key.replace(/\W+/g, '-'));
    const r = sh('claude', ['plugin', 'validate', 'plugins/maister'], { env: { TMPDIR: tmp }, timeout: 120_000 });
    // On a failure the same command with --json, for the reason the plain report leaves out.
    const j = r.exit === 0 ? null : sh('claude', ['plugin', 'validate', '--json', 'plugins/maister'], { env: { TMPDIR: tmp }, timeout: 120_000 });
    result.state[`after ${key}`] = state();
    clearTmp(tmp);
    write(log, `$ claude plugin validate plugins/maister\n${r.stdout}\n--- stderr ---\n${r.stderr}\n[exit ${r.exit}]\n${j ? `\n$ claude plugin validate --json plugins/maister\n${j.stdout}\n--- stderr ---\n${j.stderr}\n[exit ${j.exit}]\n` : ''}`);
    return { exit: r.exit, ms: r.ms, log };
  };
  // The Claude Code checks first, on a fresh container; then the Makefile's own checks, the long
  // suite last. After it, claude plugin validate runs again twice, with the suite's temp files
  // still there and after they are cleared: a record, not judged, of what the suite leaves behind.
  result.checks['claude plugin validate'] = pluginValidate('claude plugin validate', 'claude-plugin-validate.log');
  clearTmp(makeCheck('test-mod'));
  {
    const log = [];
    let lc; try { lc = loadCheck(log); } catch (e) { lc = { ok: false, error: e.message }; }
    write('load-check.log', log.join('\n'));
    result.load = lc;
    result.checks['load check'] = { exit: lc.ok ? 0 : 1, log: 'load-check.log' };
    result.state['after load check'] = state();
  }
  clearTmp(makeCheck('smoke'));
  clearTmp(makeCheck('validate'));
  // --quick (a check of this script only, never a trial result) leaves the suite out.
  const suiteTmp = flags.quick ? ownTmp('make-test') : makeCheck('test');
  result.after_suite = { with_suite_temp_files: pluginValidate('validate after the suite', 'claude-plugin-validate-after-suite.log') };
  result.after_suite.cleared = clearTmp(suiteTmp) ?? 'yes';
  result.state['after clearing the suite temp folder'] = state();
  result.after_suite.after_clearing = pluginValidate('validate after clearing', 'claude-plugin-validate-after-clearing.log');
  const args = JSON.parse(flags.args || '{}');
  fs.mkdirSync('/tmp/checks', { recursive: true });
  for (const [id, c] of Object.entries(FINDING_CHECKS)) {
    const file = `/tmp/checks/${id}.mjs`;
    fs.writeFileSync(file, c.script);
    const r = sh(process.execPath, [file, '/project/plugins/maister', JSON.stringify(args[id] ?? null)], { timeout: 120_000, cwd: '/tmp' });
    let parsed = null; try { parsed = JSON.parse(r.stdout.trim().split('\n').pop()); } catch { /* recorded below */ }
    result.findings[id] = { exit: r.exit, output: parsed, stderr: r.stderr.slice(-2000) };
  }
  result.ended = new Date().toISOString();
  write('result.json', `${JSON.stringify(result)}\n`);
}

// ---------------------------------------------------------------------------------------------
// On this host.

function pinsOf() {
  const found = {};
  for (const line of fs.readFileSync(path.join(HERE, 'versions.env'), 'utf8').split('\n')) { const m = /^([A-Z_]+)=(\S+)/.exec(line); if (m) found[m[1]] = m[2]; }
  return found;
}

/** Home paths and this host's name written as placeholders. */
export function redact(text) {
  let t = String(text).replace(/\/home\/[A-Za-z0-9._-]+/g, '~').replace(/\/Users\/[A-Za-z0-9._-]+/g, '~');
  const host = os.hostname();
  if (host && host.length > 2) t = t.split(host).join('<host>');
  return t;
}

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}`.trim() };
}

function listedPatches() {
  const rep = JSON.parse(fs.readFileSync(path.join(AUDIT, 'data', 'report.json'), 'utf8'));
  return [...rep.patches].sort((a, b) => a.order - b.order).map((p) => p.file);
}

function runPatches(id, order) {
  if (id === 'baseline') return [];
  if (id === 'all') return order;
  const f = order.find((p) => p.startsWith(`${id}-`));
  if (!f) throw new Error(`no patch numbered ${id}`);
  return [f];
}

function freshDir(parent, id) {
  fs.mkdirSync(parent, { recursive: true });
  for (let n = 1; ; n += 1) { const d = path.join(parent, `${id}-${n}`); if (!fs.existsSync(d)) { fs.mkdirSync(d); return d; } }
}

function chmodTree(dir) {
  const r = spawnSync('chmod', ['-R', 'a+rwX', dir]);
  if (r.status !== 0) throw new Error(`chmod failed on ${dir}`);
}

/** The `docker run` arguments of one trial run; every mount is named here and nothing else is. */
export function trialArgs({ name, image, claude, tools, project, out, run, patches, args, cpus = '3', quick = false }) {
  if (!/@sha256:[0-9a-f]{64}$/.test(image)) throw new Error(`image ${image} is not pinned by digest`);
  for (const [k, v] of Object.entries({ claude, tools, project, out })) if (!path.isAbsolute(v)) throw new Error(`${k} must be absolute`);
  const env = { HOME: '/tmp', CLAUDE_CONFIG_DIR: '/tmp/claude-config', MAISTER_NO_OPEN: '1', LANG: 'C.UTF-8', NO_UPDATE_NOTIFIER: '1', NPM_CONFIG_UPDATE_NOTIFIER: 'false', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'safe.directory', GIT_CONFIG_VALUE_0: '*' };
  return [
    // --init: the suite starts and stops servers whose children are handed to PID 1; without an init
    // nothing reaps them, a stopped server reads as still running and the process limit fills.
    'run', '--rm', '--init', '--name', name,
    '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', '4g', '--memory-swap', '4g', '--pids-limit', '2048', '--cpus', String(cpus),
    '--user', '10001:10001',
    '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=2g,mode=1777',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]),
    '-v', `${claude}:/usr/local/bin/claude:ro`,
    '-v', `${tools}:/audit-tools:ro`,
    '-v', `${project}:/project:rw`,
    '-v', `${out}:/out:rw`,
    '--workdir', '/project', '--entrypoint', 'node',
    image, '/audit-tools/containers/trial.mjs', 'inside', `--run=${run}`, `--patches=${patches.join(',')}`, `--args=${args}`, ...(quick ? ['--quick=1'] : []),
  ];
}

function helper(dir, image) {
  return spawnSync('docker', ['run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER', '--security-opt', 'no-new-privileges', '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '64', '--user', '0:0', '-v', `${dir}:/w:rw`, image, 'chown', '-R', '-h', '0:0', '/w'], { encoding: 'utf8', timeout: 10 * 60_000 });
}

function copyOut(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const s = fs.lstatSync(path.join(from, e.name));
    if (s.isDirectory()) copyOut(path.join(from, e.name), path.join(to, e.name));
    else if (s.isFile()) { const b = fs.readFileSync(path.join(from, e.name)); fs.writeFileSync(path.join(to, e.name), b.includes(0) ? b : redact(b.toString('utf8'))); }
  }
}

function runOne(id, { work, order, pins, claude, cpus, quick }) {
  const patches = runPatches(id, order);
  const dir = freshDir(path.join(work, 'runs'), id);
  const project = path.join(dir, 'project');
  const out = path.join(dir, 'out');
  const host = { run: id, patches, dir: redact(path.relative(REPO, dir)), started: new Date().toISOString(), apply: [] };
  let r = git(['clone', '-q', '--no-checkout', path.join(work, 'clone'), project], REPO);
  if (!r.ok) throw new Error(`clone failed: ${r.out}`);
  r = git(['checkout', '-q', '--detach', COMMIT], project);
  if (!r.ok) throw new Error(`checkout failed: ${r.out}`);
  for (const p of patches) {
    const file = path.join(AUDIT, 'patches', p);
    const check = git(['apply', '--check', file], project);
    const applied = check.ok ? git(['apply', file], project) : { ok: false, out: 'not applied: --check failed' };
    host.apply.push({ patch: p, check: check.ok, applied: applied.ok, output: redact(check.out || applied.out) });
    if (!applied.ok) break;
  }
  host.diff_stat = redact(git(['diff', '--stat'], project).out);
  fs.mkdirSync(out);
  chmodTree(project); fs.chmodSync(out, 0o777);
  const fd = JSON.parse(fs.readFileSync(path.join(AUDIT, 'data', 'findings.json'), 'utf8'));
  const args = Object.fromEntries(Object.entries(FINDING_CHECKS).filter(([, c]) => c.arg).map(([id2, c]) => [id2, c.arg(fd)]));
  const name = `audit-trial-${id}-${process.pid}`;
  const dargs = trialArgs({ name, image: pins.NODE_BASE, claude, tools: path.join(AUDIT, 'tools'), project, out, run: id, patches, args: JSON.stringify(args), cpus, quick });
  host.image = pins.NODE_BASE;
  host.docker_args = dargs.map((a) => (a.startsWith('--args=') ? '--args=<finding check arguments>' : redact(a)));
  if (host.apply.every((a) => a.applied)) {
    const res = spawnSync('docker', dargs, { encoding: 'utf8', timeout: 200 * 60_000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 });
    host.container_exit = res.status;
    host.timed_out = res.error?.code === 'ETIMEDOUT';
    // A container still running after the timeout was started here; it is ended by its name.
    if (host.timed_out) spawnSync('docker', ['kill', name], { timeout: 30_000 });
    host.container_stderr_tail = redact(String(res.stderr ?? '').slice(-3000));
  } else host.container_exit = null;
  helper(dir, pins.BUSYBOX_IMAGE);
  host.ended = new Date().toISOString();
  const dest = quick ? path.join(dir, 'collected') : path.join(AUDIT, 'raw', 'trial', id);
  fs.mkdirSync(dest, { recursive: true });
  copyOut(out, dest);
  fs.writeFileSync(path.join(dest, 'host.json'), `${JSON.stringify(host, null, 1)}\n`);
  return host;
}

/** The check map of one run's saved result, the load check compared with the baseline's. */
export function checkMap(result, baselineResult = null) {
  const m = { ...(result.tests || {}) };
  for (const [k, c] of Object.entries(result.checks || {})) m[k] = c.exit === 0 ? 'pass' : 'fail';
  if (baselineResult && m['load check'] === 'pass') {
    const shape = (r) => JSON.stringify({ inventory: r.load?.inventory, files: r.load?.files, modules: r.load?.modules, hooks: (r.load?.hooks || []).map((h) => ({ event: h.event, matcher: h.matcher, script: h.script, runs: h.runs.map((x) => ({ sample: x.sample, exit: x.exit, decision: x.decision })) })) });
    if (shape(result) !== shape(baselineResult)) m['load check'] = 'fail';
  }
  return m;
}

function readResult(id) {
  const f = path.join(AUDIT, 'raw', 'trial', id, 'result.json');
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
}

function describe(result, baseMap, map) {
  const s = result.checks['make test']?.summary || {};
  const failedAtBase = Object.keys(baseMap).filter((k) => k.startsWith('make test::') && baseMap[k] === 'fail');
  const others = ['make smoke', 'make validate', 'make test-mod', 'claude plugin validate', 'load check'].map((k) => `${k} ${map[k] === 'pass' ? 'passed' : 'FAILED'}`).join(', ');
  const atBase = failedAtBase.map((k) => `"${k.replace('make test::', '')}", which failed at baseline, ${map[k] === 'pass' ? 'passed here' : 'failed here too'}`).join('; ');
  return `make test ${s.pass ?? '?'} of ${s.tests ?? '?'} cases passed${atBase ? ` (${atBase})` : ''}; ${others}`;
}

/**
 * Each patched finding's `verify` ends with how to repeat its check on a patched copy and what the
 * trial showed; an earlier sentence of this kind is replaced, so the step can be repeated.
 */
export function trialSentence({ id, file, partial, tested }, fid) {
  const how = `On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,${id},all, then record, reruns this check (FINDING_CHECKS['${fid}'] in that file) on a throwaway clone at 2e432e7 with patches/${file} applied`;
  const shown = !tested ? 'in the trial the patch failed and is not shipped as tested' : partial ? `in the trial it showed the mitigation and nothing that passed at baseline failed; ${fid} stays open` : 'in the trial it showed the finding closed and nothing that passed at baseline failed';
  return `${how}; ${shown} (raw/trial/${id}/result.json).`;
}

function writeFindingTrials(outcomes) {
  const file = path.join(AUDIT, 'data', 'findings.json');
  const fd = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const f of fd.findings) {
    const o = outcomes.get(f.id);
    if (!o) continue;
    const kept = String(f.verify).replace(/\s*On a patched copy: node docs\/security-audit\/tools\/containers\/trial\.mjs[\s\S]*$/, '');
    f.verify = `${kept} ${trialSentence(o, f.id)}`;
  }
  fs.writeFileSync(file, `${JSON.stringify(fd, null, 1)}\n`);
}

function record(work) {
  const order = listedPatches();
  const base = readResult('baseline');
  const all = readResult('all');
  if (!base || !all) throw new Error('the baseline and the in-order run must be run first');
  const baseMap = checkMap(base);
  const allMap = checkMap(all, base);
  const allVerdict = judge({ baseline: baseMap, run: allMap, check: { closed: true } });
  const repFile = path.join(AUDIT, 'data', 'report.json');
  const rep = JSON.parse(fs.readFileSync(repFile, 'utf8'));
  const image = JSON.parse(fs.readFileSync(path.join(AUDIT, 'raw', 'trial', 'baseline', 'host.json'), 'utf8')).image;
  const summary = { commit: COMMIT, image, claude_version: base.claude_version, node_version: base.node_version, git_version: base.git_version, make_version: base.make_version, baseline: {}, runs: {}, patches: [] };
  summary.baseline = { passed: Object.keys(baseMap).filter((k) => baseMap[k] === 'pass').length, failed: Object.keys(baseMap).filter((k) => baseMap[k] === 'fail'), checks: Object.fromEntries(Object.entries(base.checks).map(([k, c]) => [k, c.exit === 0 ? 'pass' : 'fail'])), findings: Object.fromEntries(Object.entries(FINDING_CHECKS).map(([fid, c]) => [fid, c.evaluate(base.findings[fid]?.output, base.findings[fid]?.output)])) };
  summary.runs.all = { regressions: allVerdict.regressions, findings: {} };
  const outcomes = new Map();
  for (const p of rep.patches) {
    const id = p.file.slice(0, 2);
    const res = readResult(id);
    const host = JSON.parse(fs.readFileSync(path.join(AUDIT, 'raw', 'trial', id, 'host.json'), 'utf8'));
    const entry = Object.entries(FINDING_CHECKS).find(([, c]) => c.patch === p.file);
    const [fid, fc] = entry;
    const baseOut = base.findings[fid]?.output;
    const aloneCheck = res ? fc.evaluate(res.findings[fid]?.output, baseOut) : null;
    const orderCheck = fc.evaluate(all.findings[fid]?.output, baseOut);
    const map = res ? checkMap(res, base) : {};
    const verdict = res ? judge({ baseline: baseMap, run: map, check: aloneCheck, partial: !!fc.partial }) : { tested: false, outcome: 'failed', regressions: [], reason: 'the patch did not apply alone' };
    const shownWord = fc.partial ? (aloneCheck?.mitigated ? 'shows the mitigation' : 'does NOT show the mitigation') : (aloneCheck?.closed ? 'shows it closed' : 'does NOT show it closed');
    const orderWord = fc.partial ? (orderCheck.mitigated ? 'holds' : 'does NOT hold') : (orderCheck.closed ? 'holds' : 'does NOT hold');
    const baseWord = fc.partial ? '' : ` (open at baseline: ${fc.evaluate(baseOut, baseOut).closed ? 'no' : 'yes'})`;
    const applied = host.apply.every((a) => a.applied);
    const alone = `${applied ? 'applied to 2e432e7 with git apply --check and git apply' : 'did NOT apply to 2e432e7'}; ${res ? describe(res, baseMap, map) : 'not run'}; the ${fid} check (${fc.what}) ${shownWord}${baseWord}`;
    const inOrder = `all ${all.patches.length} patches applied in the listed order, ${allVerdict.regressions.length ? `${allVerdict.regressions.length} checks that passed at baseline failed` : 'nothing that passed at baseline failed'}, and the ${fid} check ${orderWord}`;
    const inOrderOk = fc.partial ? orderCheck.mitigated === true : orderCheck.closed === true;
    // Judged from the record as group 50 left it, so a second `record` gives the same answer.
    const original = { ...p, closes: p.closes_if_fixed ?? p.closes };
    delete original.closes_if_fixed;
    const rec = recordTrial(original, verdict, { alone, in_order: inOrder }, { inOrderRegressions: allVerdict.regressions, inOrderCheck: inOrderOk });
    rec.trial_log = `raw/trial/${id}/ (alone), raw/trial/all/ (in order), raw/trial/baseline/ (baseline)`;
    if (fid === 'F-007') rec.trial += ' The Windows lookup of a bare name in the working folder cannot be shown in a Linux container and is unshown; the check covers programPath and the five start sites.';
    if (fid === 'F-019') rec.trial += ' The patch is guidance for the model; whether a model follows it needs a model call, which the trial does not make, so F-019 stays open.';
    if (fid === 'F-009') { const o = res?.findings[fid]?.output; const b = baseOut; if (o && b) rec.trial += ` Guard samples: ${o.destructive_blocked.length} of ${o.destructive} data-loss samples blocked (baseline ${b.destructive_blocked.length}), ${o.legitimate_blocked.length} of ${o.legitimate} harmless samples blocked (baseline ${b.legitimate_blocked.length}); F-009 stays open.`; }
    Object.assign(p, rec);
    for (const k of Object.keys(p)) if (!(k in rec)) delete p[k];
    summary.runs[id] = { regressions: verdict.regressions, finding: fid, check_alone: aloneCheck, check_in_order: orderCheck, outcome: rec.tested ? (fc.partial ? 'partial' : 'tested') : 'failed' };
    summary.runs.all.findings[fid] = orderCheck;
    summary.patches.push({ file: p.file, finding: fid, partial: !!fc.partial, tested: rec.tested, outcome: summary.runs[id].outcome });
    outcomes.set(fid, { id, file: p.file, partial: !!fc.partial, tested: rec.tested });
  }
  writeFindingTrials(outcomes);
  rep.fix_plan.trial = {
    how: 'tools/containers/trial.mjs run, then record: a baseline at 2e432e7, each patch alone, then all in the listed order, each in one container (pinned glibc Node image by digest, network off, read-only root, capabilities dropped, non-root user, writable tmpfs /tmp, host claude binary read-only, throwaway clone writable), with make test, make smoke, make validate, make test-mod, claude plugin validate and the load check, then every finding check.',
    image,
    claude_version: base.claude_version,
    claude_plugin_commands: 'ran inside the container, offline, against the throwaway copy and a throwaway configuration folder under /tmp; none needed the host',
    baseline_failing: summary.baseline.failed,
    notes: [
      'make test fails at baseline only on the import case "a directory link inside the project is walked and copied, and a cycle of links ends the check": workflow.mjs import on the cycle of links is killed by the suite helper at 60 s. It failed in the baseline and in runs 02 to 08 and passed in runs 01 and all; run alone it fails on the baseline copy and on the patch 01 copy (raw/trial/import-link-case.log), so it is judged as failing at baseline and blames no patch.',
      'claude plugin validate, make test-mod and the load check run first in each container. Run again after the suite (about 30 minutes into the container), claude plugin validate reports "Not validated: couldn\'t start the check" on every copy, the unpatched one included, also with fresh HOME, TMPDIR and CLAUDE_CONFIG_DIR, while a new container passes at the same moment; a container that does nothing fails the same way after 20 to 25 minutes (raw/trial/claude-validate-timing.log). It is a property of the claude binary offline in a long-lived container, not of the plugin, and the later runs are recorded (after_suite in each result.json) but not judged.',
      'The first trial attempt set a test reporter through NODE_OPTIONS, which reached the suite\'s own nested node --test and failed it, and ran without an init process, so servers the suite stopped stayed as unreaped zombies and read as still running. Both were trial artefacts; the recorded runs use the default reporter and docker --init.',
    ],
    results: 'raw/trial/results.json',
  };
  fs.writeFileSync(repFile, `${JSON.stringify(rep, null, 1)}\n`);
  fs.writeFileSync(path.join(AUDIT, 'raw', 'trial', 'results.json'), `${JSON.stringify(summary, null, 1)}\n`);
  return summary;
}

function parseFlags(argv) {
  const f = {};
  for (const a of argv) { const m = /^--([a-z]+)=(.*)$/s.exec(a); if (m) f[m[1]] = m[2]; }
  return f;
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  if (cmd === 'inside') return inside(flags);
  if (!flags.work) throw new Error('--work=<scratch folder> is required');
  const work = path.resolve(flags.work);
  if (!work.startsWith(path.join(REPO, '.maister') + path.sep)) throw new Error('--work must be under the project\'s .maister/ folder');
  if (cmd === 'run') {
    const order = listedPatches();
    if (!fs.existsSync(path.join(work, 'clone'))) {
      let r = git(['clone', '-q', '--no-checkout', REPO, path.join(work, 'clone')], REPO);
      if (!r.ok) throw new Error(r.out);
      r = git(['checkout', '-q', '--detach', COMMIT], path.join(work, 'clone'));
      if (!r.ok) throw new Error(r.out);
    }
    const claude = fs.realpathSync(spawnSync('sh', ['-c', 'command -v claude'], { encoding: 'utf8' }).stdout.trim());
    const pins = pinsOf();
    const ids = (flags.runs || ['baseline', ...order.map((p) => p.slice(0, 2)), 'all'].join(',')).split(',');
    const parallel = Math.max(1, Number(flags.parallel || 1));
    if (parallel === 1) {
      for (const id of ids) { const h = runOne(id, { work, order, pins, claude, cpus: flags.cpus || '3', quick: !!flags.quick }); process.stdout.write(`${id}: container exit ${h.container_exit}${h.timed_out ? ' (timed out)' : ''}\n`); }
      return;
    }
    // Several runs at once: each is a child process of this script running one run, waited for here.
    const queue = [...ids];
    const worker = async () => {
      while (queue.length) {
        const id = queue.shift();
        await new Promise((resolve) => spawn(process.execPath, [fileURLToPath(import.meta.url), 'run', `--work=${work}`, `--runs=${id}`, `--cpus=${flags.cpus || '3'}`], { stdio: 'inherit' }).on('close', resolve));
      }
    };
    await Promise.all(Array.from({ length: parallel }, worker));
    return;
  }
  if (cmd === 'record') { const s = record(work); process.stdout.write(`${JSON.stringify(s.patches, null, 1)}\n`); return; }
  throw new Error('usage: trial.mjs run|record --work=<scratch folder>');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch((e) => { process.stderr.write(`trial: ${e.message}\n`); process.exit(1); });
