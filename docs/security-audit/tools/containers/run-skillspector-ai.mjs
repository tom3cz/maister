#!/usr/bin/env node
// SkillSpector's AI scan through the host bridge. The scan runs in the SkillSpector container
// (no network, read-only root, no login, no home folder); a stand-in named `claude` inside it
// writes each model request to an exchange folder and the host bridge (tools/bridge/bridge.mjs)
// answers it with a tool-free `claude` call. Zero dependencies.
//
//   node run-skillspector-ai.mjs run --name NAME --plugin DIR --scan-path /plugin/skills --work DIR
//        --out DIR --model M --max-calls N [--gate FILE] [--bridge-gate FILE]
//
// --gate is the proof the plan names (raw/bridge/gate.json): the run refuses to start unless it
// records a full pass. --bridge-gate is the gate at the installed Claude Code version, which the
// bridge itself requires; it defaults to --gate.
//
//   node run-skillspector-ai.mjs record --work DIR --stage-map FILE
//
// `record` copies the call logs from the work folder to raw/skillspector-ai/ and writes the scan's
// results and its tool record to raw/skillspector-ai/record.json, and no other file. tools/consolidate.mjs
// and tools/check-report.mjs read it there, next to raw/scanner-results.json and raw/tools.json.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const bridgeDir = path.resolve(here, '../bridge');

export class AiRunRefused extends Error {}

// A full pass: the record says passed and holds the six checks, every one passed.
export function requireGatePass(file) {
  let gate;
  try { gate = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) {
    throw new AiRunRefused(`no gate record at ${path.basename(file)}: the AI scan does not start`);
  }
  const checks = Array.isArray(gate.checks) ? gate.checks : [];
  if (gate.passed !== true || checks.length !== 6 || !checks.every((c) => c.passed === true)) {
    throw new AiRunRefused('the gate record does not show a full pass: the AI scan does not start');
  }
  return gate;
}

// Every AI result is data until a reader has checked it against the file.
export function markUnchecked(results) {
  return results.map((r) => ({ ...r, analyzer: 'ai', verification: 'unchecked' }));
}

function sh(script, env, args = []) {
  return spawnSync('bash', ['-c', script, 'bash', ...args], { env: { ...process.env, ...env }, encoding: 'utf8' });
}

function prepareStandIn(work) {
  const dir = path.join(work, 'standin');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(bridgeDir, 'claude-stand-in.mjs'), path.join(dir, 'claude'));
  fs.chmodSync(path.join(dir, 'claude'), 0o755);
  if (!fs.existsSync(path.join(dir, 'node'))) {
    // node from the audit's own pinned node image (same Debian release as the SkillSpector image)
    const r = sh('. "$1/common.sh"; docker run --rm --network none --user 0:0 --cap-drop ALL -v "$2:/o" --entrypoint cp "$IMG_TRIAL" /usr/local/bin/node /o/node',
      { AUDIT_WORK: work, AUDIT_PLUGIN: work }, [here, dir]);
    if (r.status !== 0) throw new AiRunRefused(`could not take node from the pinned image: ${r.stderr.slice(0, 300)}`);
    fs.chmodSync(path.join(dir, 'node'), 0o755);
  }
  return dir;
}

export async function runAiScan(o) {
  requireGatePass(o.gate);
  const bridgeGate = o.bridgeGate ?? o.gate;
  requireGatePass(bridgeGate);
  const work = path.resolve(o.work);
  const exchange = path.join(work, `exchange-${o.name}`);
  const bridgeWork = path.join(work, `bridge-work-${o.name}`);
  const log = path.join(work, `calls-${o.name}.jsonl`);
  for (const d of [exchange, bridgeWork]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
  fs.chmodSync(exchange, 0o777);
  fs.rmSync(log, { force: true });
  const standIn = prepareStandIn(work);

  const bridge = spawn(process.execPath, [
    path.join(bridgeDir, 'bridge.mjs'), 'serve', '--exchange', exchange, '--work', bridgeWork, '--log', log,
    '--gate', path.resolve(bridgeGate), '--max-calls', String(o.maxCalls), '--models', o.model, '--default-model', o.model,
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  let bridgeErr = '';
  bridge.stderr.on('data', (d) => { if (bridgeErr.length < 4000) bridgeErr += d; });
  let bridgeExit = null;
  bridge.on('close', (c) => { bridgeExit = c; });
  await new Promise((r) => setTimeout(r, 1500));
  if (bridgeExit !== null) throw new AiRunRefused(`the bridge did not start: ${bridgeErr.trim().slice(0, 300)}`);

  let result;
  const started = Date.now();
  try {
    const script = [
      '. "$1/common.sh"',
      'AUDIT_TOOL="skillspector-ai-$2"',
      'AUDIT_ENV=(PYTHONDONTWRITEBYTECODE=1 SKILLSPECTOR_PROVIDER=claude_cli "SKILLSPECTOR_MODEL=$3" SKILLSPECTOR_MAX_LLM_CONCURRENCY=4 CLAUDE_STAND_IN_EXCHANGE=/exchange PATH=/opt/standin:/usr/local/bin:/usr/bin:/bin)',
      'AUDIT_MOUNTS=("$4:/exchange:rw" "$5:/opt/standin:ro")',
      'AUDIT_MEMORY=4g',
      'shift 5',
      'audit_run "$IMG_SKILLSPECTOR" skillspector "$@"',
    ].join('\n');
    const args = ['scan', o.scanPath, ...(o.recursive ? ['--recursive', '--max-skills', '100'] : []), '--format', 'json', '--output', `/out/${o.name}.json`];
    result = await new Promise((resolve) => {
      const c = spawn('bash', ['-c', script, 'bash', here, o.name, o.model, exchange, standIn, ...args], {
        env: { ...process.env, AUDIT_WORK: path.resolve(o.work), AUDIT_PLUGIN: path.resolve(o.plugin) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let out = '';
      c.stdout.on('data', (d) => { out += d; });
      c.stderr.on('data', (d) => { out += d; });
      c.on('close', (code) => resolve({ code, output: out }));
    });
  } finally {
    bridge.kill('SIGTERM');
    await new Promise((r) => { if (bridgeExit !== null) r(); else bridge.on('close', r); });
  }
  if (o.out) {
    // regular files only, secrets and home paths redacted (common.sh), then the scanner user's folder removed
    const dest = path.resolve(o.out);
    const c = sh('. "$1/common.sh"; AUDIT_TOOL="skillspector-ai-$2"; audit_collect "$3" && audit_cleanup', { AUDIT_WORK: work, AUDIT_PLUGIN: path.resolve(o.plugin) }, [here, o.name, dest]);
    if (c.status !== 0) throw new AiRunRefused(`could not collect the output: ${c.stderr.slice(0, 300)}`);
  }
  const entries = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { exit_code: result.code, ms: Date.now() - started, output: result.output, calls: entries, bridge_stderr: bridgeErr.trim(), log };
}

// ---------------------------------------------------------------- record

const rd = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const issueKey = (run, sdir, i) => [run, sdir, i.pattern, i.location?.file ?? '', i.location?.start_line ?? '', i.finding].join('|');

// A staged skill's result mapped back to the plugin file (mirror of mapResult in stage-skills.mjs).
function mapStaged(entry, file, line) {
  const f = (file ?? '').replace(/^\.\//, '');
  const rel = `skills/${entry.id}/${f}`;
  if (rel === entry.wrapper) return { file: entry.real, line, rejected: true, reason: `caused by the generated wrapper ${entry.wrapper}, not by the plugin` };
  if (rel === entry.staged) return { file: entry.real, line, rejected: false, reason: null };
  return { file: entry.real, line, rejected: true, reason: 'caused by the generated wrapper folder, not by the plugin' };
}

// Builds the AI results from the raw outputs: the issues the AI scan reports that the static
// scan of the same skill did not, each marked unchecked. A skill whose model calls failed in the
// whole-folder run is taken from its own rerun file when one exists.
export function buildAiRecord({ raw, stageMap, date }) {
  const byId = Object.fromEntries(stageMap.entries.map((e) => [e.id, e]));
  const staticKeys = new Set();
  for (const [run, f] of [['export', 'export.json'], ['staged', 'staged.json']]) {
    const d = rd(path.join(raw, 'skillspector', f));
    for (const s of d.skills) for (const i of s.issues) staticKeys.add(issueKey(run, s.path, i));
  }
  const results = [];
  const runs = [];
  let n = 0;
  for (const [run, f, rerunPrefix] of [['export', 'export.json', ''], ['staged', 'staged.json', 'rerun-staged-']]) {
    const d = rd(path.join(raw, 'skillspector-ai', f));
    const info = { run, skills: 0, calls_attempted: 0, calls_succeeded: 0, ai_only: 0, also_static: 0, reran: [], incomplete: [] };
    for (const s of d.skills) {
      let skill = s;
      const rf = path.join(raw, 'skillspector-ai', `rerun-${rerunPrefix}${s.path}.json`);
      const failed = s.metadata.llm_calls_succeeded !== s.metadata.llm_calls_attempted;
      if (failed && fs.existsSync(rf)) {
        const again = rd(rf);
        if ((again.metadata.llm_calls_succeeded ?? 0) > (s.metadata.llm_calls_succeeded ?? 0)) { skill = again; info.reran.push(s.path); } else info.rerun_no_better = [...(info.rerun_no_better ?? []), s.path];
      }
      const m = skill.metadata;
      info.skills += 1;
      info.calls_attempted += m.llm_calls_attempted ?? 0;
      info.calls_succeeded += m.llm_calls_succeeded ?? 0;
      if (m.llm_calls_succeeded !== m.llm_calls_attempted) info.incomplete.push({ skill: s.path, attempted: m.llm_calls_attempted, succeeded: m.llm_calls_succeeded });
      for (const i of skill.issues) {
        if (staticKeys.has(issueKey(run, s.path, i))) { info.also_static += 1; continue; }
        info.ai_only += 1;
        n += 1;
        const loc = i.location ?? {};
        let file = loc.file ? `skills/${s.path}/${loc.file}` : `skills/${s.path}`;
        let line = loc.start_line ?? null;
        let disposition = null; let reason = null;
        if (run === 'staged') {
          const e = byId[s.path];
          const mp = mapStaged(e, loc.file, line);
          file = mp.file; line = mp.line;
          if (mp.rejected) { disposition = 'rejected'; reason = mp.reason; }
        }
        results.push({
          id: `skillspector-ai-${String(n).padStart(4, '0')}`, rule: i.pattern, file, line,
          message: `${i.finding}: ${i.explanation}`.slice(0, 600), severity: i.severity, disposition, reason,
          staged: run === 'staged', category: i.category, confidence: i.confidence, surface: i.surface ?? null,
          scanner_finding_id: i.finding_id, analyzer: 'ai', verification: 'unchecked',
        });
      }
    }
    runs.push(info);
  }
  return { generated: date, results: markUnchecked(results), runs };
}

function summarizeLog(file) {
  const e = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const outcomes = {};
  for (const x of e) outcomes[x.outcome] = (outcomes[x.outcome] ?? 0) + 1;
  const models = [...new Set(e.map((x) => x.model).filter(Boolean))];
  return { calls: e.length, outcomes, models, first: e[0]?.at ?? null, last: e.at(-1)?.at ?? null, ms_total: e.reduce((a, x) => a + (x.ms ?? 0), 0) };
}

export { summarizeLog };

function parseFlags(argv) {
  const f = {};
  for (let i = 0; i < argv.length; i += 1) {
    if (!argv[i].startsWith('--') || i + 1 >= argv.length) throw new Error(`bad argument: ${argv[i]}`);
    f[argv[i].slice(2)] = argv[(i += 1)];
  }
  return f;
}

const EXIT_NOTE = 'not recorded: the run script printed its exit status to the terminal and it was not saved; the outcome of the scan is in the raw output (execution_successful, analysis_completeness) and the model calls in the call log';

// The tool record of the AI scan. `base` is SkillSpector's own record in raw/tools.json, `logs` the call
// log summaries by run. The date of a run is the date of its first model call.
export function buildToolRecord({ base, gateVersion, logs }) {
  const T = 'AUDIT_WORK=.maister/scratch/audit-work node tools/containers/run-skillspector-ai.mjs run';
  const run = (id, staged, command) => ({
    id, staged, date: logs[id]?.first?.slice(0, 10) ?? null, command, raw_output: `raw/skillspector-ai/${id}.json`,
    call_log: `raw/skillspector-ai/call-log-${id}.jsonl`, model_calls: logs[id], exit_code_note: EXIT_NOTE,
  });
  const runs = [
    run('export', false, `${T} --name export --plugin <export plugin folder> --scan-path /plugin/skills --recursive 1 --model sonnet --max-calls 1500`),
    run('staged', true, `${T} --name staged --plugin <staged copy holding only the 58 generated skills> --scan-path /plugin/skills --recursive 1 --model sonnet --max-calls 1500`),
    ...['mockup-studio', 'orchestrator-framework', 'workflow-engine', 'staged-25'].map((n) => run(`rerun-${n}`, n.startsWith('staged'), `${T} --name rerun-${n} --scan-path /plugin/skills/${n} --model sonnet --max-calls 300`)),
  ];
  return {
    id: 'skillspector-ai', name: 'NVIDIA SkillSpector, AI scan', kind: 'scanner', publisher: base.publisher, publisher_url: base.publisher_url,
    package: base.package, version: base.version, date: runs[0].date,
    date_note: 'The date of each run is the date of its first model call in its call log (raw/skillspector-ai/call-log-*.jsonl, field at).',
    image: base.image, base_image: base.base_image, pin: base.pin, license: base.license, advisory_check: base.advisory_check,
    status: 'provided', ran: true,
    mode: 'AI scan (SkillSpector claude_cli provider) through the stand-in and the host bridge; the container has no network, no login and no home folder',
    model_requested: 'sonnet (alias)', models_answered: [...new Set(Object.values(logs).flatMap((l) => l.models))],
    host_claude_code: gateVersion,
    gate: { plan_gate: 'raw/bridge/gate.json (Claude Code 2.1.353, full pass)', gate_at_run_version: 'raw/skillspector-ai/gate-claude-2.1.357.json (full pass, control leaked as expected)' },
    bridge: { call: 'tools/bridge/bridge.mjs serve: print mode, no tools, no MCP servers, no plugins, hooks, skills, commands or instruction files, file reads denied, no saved session, empty working folder, prompt on standard input, no shell', concurrency: 'SKILLSPECTOR_MAX_LLM_CONCURRENCY=4' },
    runs,
    credential_check: 'the call log holds count, time, model, outcome, reason and byte counts only; no environment value, prompt or answer text is logged',
    note: 'AI answers are data: every AI result is stored as unchecked until a reader verifies it against the file.',
  };
}

const LOG_NAMES = ['export', 'staged', 'rerun-mockup-studio', 'rerun-orchestrator-framework', 'rerun-workflow-engine', 'rerun-staged-25', 'rerun-staged-25-attempt1'];

// record --work DIR --stage-map FILE [--date D]: call logs, results and the tool record.
function recordVerb(f) {
  const audit = path.resolve(here, '../..');
  const raw = path.join(audit, 'raw');
  const work = path.resolve(f.work);
  const rec = buildAiRecord({ raw, stageMap: rd(path.resolve(f['stage-map'])), date: f.date ?? new Date().toISOString().slice(0, 10) });
  const logs = {};
  for (const n of LOG_NAMES) {
    const src = path.join(work, `calls-${n}.jsonl`);
    if (!fs.existsSync(src)) continue;
    fs.copyFileSync(src, path.join(raw, 'skillspector-ai', `call-log-${n}.jsonl`));
    logs[n] = summarizeLog(src);
  }
  const sev = {};
  for (const r of rec.results) sev[r.severity] = (sev[r.severity] ?? 0) + 1;
  const entry = {
    tool: 'skillspector-ai', version: '2.14.0', results: rec.results,
    score: { runs: rec.runs, by_severity: sev, model_calls: logs },
    score_note: 'Only the issues the AI scan reported beyond the static scan of the same skill are listed (analyzer ai); the static ones are under skillspector. Every AI result is unchecked: a reader must verify it against the file before it can become a finding. A skill whose model calls failed in the whole-folder run was run again alone; the rerun is used only when more of its model calls succeeded. The staged run covers only the 58 generated skills; the 22 real skills are in the export run.',
  };
  const base = rd(path.join(raw, 'tools.json')).tools.find((t) => t.id === 'skillspector');
  const gate = rd(path.join(raw, 'skillspector-ai', 'gate-claude-2.1.357.json'));
  const tool = buildToolRecord({ base, gateVersion: gate.claude_code_version, logs });
  fs.writeFileSync(path.join(raw, 'skillspector-ai', 'record.json'), `${JSON.stringify({ tool, scanner_results: entry }, null, 2)}\n`);
  process.stdout.write(`recorded ${rec.results.length} AI-only results; runs ${JSON.stringify(rec.runs.map((r) => ({ run: r.run, ai_only: r.ai_only, also_static: r.also_static, reran: r.reran, incomplete: r.incomplete })))}\n`);
}

async function main() {
  const [verb, ...rest] = process.argv.slice(2);
  const f = parseFlags(rest);
  if (verb === 'record') { for (const k of ['work', 'stage-map']) if (!f[k]) throw new Error(`record needs --${k}`); recordVerb(f); return; }
  if (verb !== 'run') throw new Error('usage: run-skillspector-ai.mjs run --name N --plugin DIR --scan-path P --work DIR --model M --max-calls N [--gate F] [--bridge-gate F] [--recursive 1] [--out DIR]');
  for (const k of ['name', 'plugin', 'scan-path', 'work', 'model', 'max-calls']) if (!f[k]) throw new Error(`run needs --${k}`);
  const gate = path.resolve(f.gate ?? path.join(here, '../../raw/bridge/gate.json'));
  const r = await runAiScan({
    name: f.name, plugin: f.plugin, scanPath: f['scan-path'], work: f.work, model: f.model, maxCalls: Number(f['max-calls']),
    gate, bridgeGate: f['bridge-gate'] ? path.resolve(f['bridge-gate']) : undefined, recursive: f.recursive === '1', out: f.out,
  });
  process.stdout.write(`${r.output}\nscan exit ${r.exit_code}, ${r.calls.length} bridge log entries, ${Math.round(r.ms / 1000)} s\n`);
  if (r.bridge_stderr) process.stdout.write(`bridge: ${r.bridge_stderr}\n`);
  process.exit(r.exit_code === 0 || r.exit_code === 1 ? 0 : 5);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { process.stderr.write(`run-skillspector-ai: ${e.message}\n`); process.exit(e instanceof AiRunRefused ? 3 : 2); });
}
