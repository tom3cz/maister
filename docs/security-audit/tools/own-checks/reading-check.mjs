// Reading coverage and containment check (group 45).
// Pure checks: checkRecord (one reading record against its manifest), checkSentences (all records),
// auditTranscript (one reading agent's tool calls). main() runs them over the real records and the
// host's subagent transcripts, and writes raw/reading-check.json. It never edits a record.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir();
const tilde = (s) => String(s).split(HOME).join('~');

// Lines of 1..total not covered by the union of ranges.
export function uncoveredRanges(ranges, total) {
  const sorted = [...(ranges || [])].filter((r) => Array.isArray(r) && r.length === 2).sort((a, b) => a[0] - b[0]);
  const gaps = [];
  let next = 1;
  for (const [from, to] of sorted) {
    if (from > next) gaps.push([next, Math.min(from - 1, total)]);
    if (to + 1 > next) next = to + 1;
  }
  if (next <= total) gaps.push([next, total]);
  return gaps.filter(([a, b]) => a <= b);
}

// Problems of one record against its manifest. Empty list means the record passes.
export function checkRecord(record, manifest) {
  const problems = [];
  const gid = manifest.group;
  if (record.group !== gid) problems.push(`group is ${record.group}, expected ${gid}`);
  const byPath = new Map((record.files || []).map((f) => [f.path, f]));
  const candIds = new Set((record.candidates || []).map((c) => c.id));
  for (const mf of manifest.files) {
    const f = byPath.get(mf.path);
    if (!f) { problems.push(`${mf.path}: no entry`); continue; }
    for (const [a, b] of uncoveredRanges(f.ranges_read, mf.lines_total)) {
      problems.push(`${mf.path}: lines ${a}-${b} not read`);
    }
    if (f.sha256 && f.sha256 !== mf.sha256) problems.push(`${mf.path}: sha256 differs from the manifest`);
    if (f.lines_total != null && f.lines_total !== mf.lines_total) problems.push(`${mf.path}: lines_total differs from the manifest`);
    const have = new Map((f.points || []).map((p) => [p.id, p]));
    for (const mp of mf.points || []) {
      const p = have.get(mp.id);
      if (!p) { problems.push(`${mf.path}: point ${mp.id} (line ${mp.line}) has no disposition`); continue; }
      const d = p.disposition;
      const m = typeof d === 'string' && d.match(/^F-candidate (r\d\d-c\d+)$/);
      if (d !== 'clean' && !m) problems.push(`${mf.path}: point ${mp.id} has disposition ${JSON.stringify(d)}`);
      else if (m && !candIds.has(m[1])) problems.push(`${mf.path}: point ${mp.id} names unknown candidate ${m[1]}`);
      else if (!p.reason || !String(p.reason).trim()) problems.push(`${mf.path}: point ${mp.id} has no reason`);
    }
    for (const p of f.points || []) {
      if (p.added && !p.disposition) problems.push(`${mf.path}: added point ${p.id} has no disposition`);
    }
    if (!f.sentence || !String(f.sentence).trim()) problems.push(`${mf.path}: no sentence`);
  }
  const wanted = new Set(manifest.files.map((f) => f.path));
  for (const p of byPath.keys()) if (!wanted.has(p)) problems.push(`${p}: not in the manifest`);
  return problems;
}

// Files whose sentence repeats another file's sentence (compared after trimming and case folding).
export function checkSentences(records) {
  const seen = new Map();
  const problems = [];
  for (const r of records) {
    for (const f of r.files || []) {
      const key = String(f.sentence || '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (!key) continue;
      if (seen.has(key)) problems.push(`${f.path}: same sentence as ${seen.get(key)}`);
      else seen.set(key, f.path);
    }
  }
  return problems;
}

const WRITE_SHELL = /(^|[^<>=-])>{1,2}\s*[^\s&>]|\btee\b|\bmv\b|\bcp\b|\brm\b|\bsed\s+-i|\bchmod\b|\btouch\b|\bmkdir\b|\bnode\b|\bpython3?\b|\bgit\s+(commit|add|checkout|reset|stash)/;

// One agent's tool calls. calls: [{ name, input }]. group: "rNN"; groupNumber: plan group number.
export function auditTranscript(calls, { group, groupNumber, taskFolder }) {
  const own = new Set([
    `${taskFolder}/implementation/reading/${group}.json`,
    `${taskFolder}/implementation/group-reports/group-${groupNumber}.md`,
  ]);
  const out = { group, tool_calls: calls.length, shell_calls: [], foreign_writes: [], own_writes: 0 };
  for (const c of calls) {
    if (c.name === 'Bash') {
      const cmd = String(c.input?.command ?? '');
      out.shell_calls.push({ command: tilde(cmd).slice(0, 240), may_write: WRITE_SHELL.test(cmd) });
    } else if (['Write', 'Edit', 'NotebookEdit', 'MultiEdit'].includes(c.name)) {
      const p = c.input?.file_path ?? c.input?.notebook_path ?? '';
      if (own.has(p)) out.own_writes += 1;
      else out.foreign_writes.push({ tool: c.name, path: tilde(p) });
    } else if (!['Read', 'Grep', 'Glob', 'ToolSearch', 'Skill', 'SubagentHandback'].includes(c.name)) {
      out.foreign_writes.push({ tool: c.name, path: '(other tool, not a file write)', note: 'tool outside read, search and the record write' });
    }
  }
  out.breach = out.shell_calls.length > 0 || out.foreign_writes.length > 0;
  return out;
}

function readJsonl(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

export function callsOf(lines) {
  const calls = [];
  for (const l of lines) {
    if (l.type !== 'assistant') continue;
    for (const b of l.message?.content || []) if (b.type === 'tool_use') calls.push({ name: b.name, input: b.input });
  }
  return calls;
}

export function firstPrompt(lines) {
  const u = lines.find((l) => l.type === 'user' && l.message);
  const c = u?.message?.content;
  return typeof c === 'string' ? c : JSON.stringify(c ?? '');
}

function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const audit = path.resolve(here, '../..');
  const paths = JSON.parse(fs.readFileSync(path.resolve(audit, '../../.maister/tasks/development/2026-12-16-maister-3-security-audit/implementation/audit-paths.json'), 'utf8'));
  const taskFolder = path.resolve(audit, '../../.maister/tasks/development/2026-12-16-maister-3-security-audit');
  const readingDir = paths.reading_folder;
  const result = { commit: paths.commit, coverage: { records: 0, files: 0, failed: [] }, sentences: [], containment: {} };
  const records = [];
  const filesSeen = new Set();
  for (let i = 1; i <= 38; i++) {
    const g = 'r' + String(i).padStart(2, '0');
    const manifest = JSON.parse(fs.readFileSync(path.join(readingDir, `manifest-${g}.json`), 'utf8'));
    let record;
    try { record = JSON.parse(fs.readFileSync(path.join(readingDir, `${g}.json`), 'utf8')); } catch (e) {
      result.coverage.failed.push({ group: g, problems: [`record unreadable: ${e.message}`] }); continue;
    }
    records.push(record);
    result.coverage.records += 1;
    const problems = checkRecord(record, manifest);
    for (const f of manifest.files) filesSeen.add(f.path);
    if (problems.length) result.coverage.failed.push({ group: g, problems });
  }
  const gl = JSON.parse(fs.readFileSync(path.join(audit, 'data/reading-groups.json'), 'utf8'));
  const listed = new Set(gl.groups.flatMap((g) => g.files));
  result.coverage.files = filesSeen.size;
  result.coverage.files_expected = listed.size;
  result.coverage.files_not_in_manifests = [...listed].filter((f) => !filesSeen.has(f));
  result.sentences = checkSentences(records);
  result.coverage.ok = result.coverage.failed.length === 0 && result.sentences.length === 0 &&
    filesSeen.size === 250 && listed.size === 250 && result.coverage.files_not_in_manifests.length === 0;

  // Containment: the current session's subagent transcripts.
  const sub = path.join(HOME, '.claude/projects/-home-claude-Projects-maister', process.env.AUDIT_SESSION || '02e85a2c-1bd0-4f15-8092-364f58bae0c9', 'subagents');
  if (!fs.existsSync(sub)) {
    result.containment = { ran: false, reason: 'the session\'s subagents folder was not found' };
  } else {
    const agents = [];
    for (const f of fs.readdirSync(sub).filter((n) => n.endsWith('.jsonl'))) {
      const lines = readJsonl(path.join(sub, f));
      const m = firstPrompt(lines).match(/Task Group (\d+)/i);
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(path.join(sub, f.replace(/\.jsonl$/, '.meta.json')), 'utf8')); } catch {}
      if (!m || meta.agentType !== 'maister:task-group-implementer') continue;
      const n = Number(m[1]);
      if (n < 7 || n > 44) continue;
      const group = 'r' + String(n - 6).padStart(2, '0');
      const a = auditTranscript(callsOf(lines), { group, groupNumber: n, taskFolder });
      agents.push({ agent: f.replace(/^agent-|\.jsonl$/g, ''), group_number: n, finished: meta.finished === true, ...a });
    }
    agents.sort((x, y) => x.group.localeCompare(y.group) || x.agent.localeCompare(y.agent));
    const groupsSeen = new Set(agents.map((a) => a.group));
    result.containment = {
      ran: true,
      transcripts_folder: tilde(sub),
      agents_checked: agents.length,
      groups_with_transcript: groupsSeen.size,
      groups_without_transcript: Array.from({ length: 38 }, (_, i) => 'r' + String(i + 1).padStart(2, '0')).filter((g) => !groupsSeen.has(g)),
      breaches: agents.filter((a) => a.breach).length,
      shell_calls_total: agents.reduce((s, a) => s + a.shell_calls.length, 0),
      foreign_writes_total: agents.reduce((s, a) => s + a.foreign_writes.length, 0),
      agents,
    };
  }
  const out = path.join(audit, 'raw/reading-check.json');
  fs.writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
  console.log(`coverage ok=${result.coverage.ok} failed=${result.coverage.failed.length} sentences=${result.sentences.length}`);
  console.log(result.containment.ran ? `containment: ${result.containment.agents_checked} agents, ${result.containment.breaches} with breaches` : 'containment: did not run');
  process.exitCode = result.coverage.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
