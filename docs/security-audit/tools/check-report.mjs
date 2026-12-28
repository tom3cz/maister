#!/usr/bin/env node
// Checker for the acceptance checks 1-10 of the spec, with helpers for checks 11 and 12. Zero dependencies.
// Usage: node check-report.mjs [--audit <folder>] [--repo <git repo>] [--commit <sha>] [--only 1,2] [--extra]
//   --extra also runs check 11 (patches) and check 12 (privacy).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, load, severity, fileVerdict, isOpen, AREAS } from './build-report.mjs';
import { pointsFor } from './own-checks/points.mjs';

const PREFIX = 'plugins/maister/';
const FINDING_FIELDS = ['id', 'title', 'type', 'area', 'impact', 'precondition', 'severity', 'severity_reason', 'inherited', 'status', 'evidence_kind', 'locations', 'attack_precondition', 'evidence', 'explanation', 'fix', 'fix_class', 'breakage_risk', 'verify'];
const AREA_SET = new Set(AREAS);
// The tools requirement R1 names, each by the name its record keeps in raw/tools.json (the AI scan's is in
// raw/skillspector-ai/record.json). Check 7 judges these records.
export const R1_TOOLS = ['Cisco AI Defense skill-scanner', 'NVIDIA SkillSpector', 'NVIDIA SkillSpector, AI scan', 'Semgrep', 'ESLint', 'gitleaks', 'Trivy', 'claude plugin validate', 'Own checks'];
const arr = (x, key) => (Array.isArray(x) ? x : (x && x[key]) || []);
const rj = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const empty = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

function git(repo, args, enc = 'utf8') {
  return execFileSync('git', args, { cwd: repo, maxBuffer: 1 << 28, encoding: enc, stdio: ['ignore', 'pipe', 'pipe'] });
}
function treeFiles(repo, commit) {
  return git(repo, ['ls-tree', '-r', '--name-only', commit, '--', PREFIX.replace(/\/$/, '')]).split('\n').filter(Boolean).map((p) => p.slice(PREFIX.length));
}
const blob = (repo, commit, rel, enc) => git(repo, ['show', `${commit}:${PREFIX}${rel}`], enc);

export function checkAll({ audit, repo, commit, only }) {
  const res = {};
  for (let n = 1; n <= 10; n++) res[n] = [];
  const add = (n, m) => res[n].push(m);
  const want = (n) => !only || only.includes(n);
  let fd, files, rep, groups, sr, tools;
  try {
    fd = rj(audit, 'data/findings.json'); files = arr(rj(audit, 'data/files.json'), 'files'); rep = rj(audit, 'data/report.json');
    groups = rj(audit, 'data/reading-groups.json');
  } catch (e) { add(1, `data file unreadable: ${e.message}`); return res; }
  const readOpt = (rel) => { try { return rj(audit, rel); } catch { return null; } };
  sr = arr(readOpt('data/scanner-results.json') || [], 'tools');
  tools = [...arr(readOpt('raw/tools.json') || [], 'tools'), readOpt('raw/skillspector-ai/record.json')?.tool].filter(Boolean);
  const findings = fd.findings || [];
  const rd = (n) => { try { return fs.readFileSync(path.join(audit, n), 'utf8'); } catch { return null; } };
  const mdFiles = rd('files.md'); const html = rd('report.html');

  if (want(1)) {
    const tree = treeFiles(repo, commit);
    const seen = new Map();
    for (const r of files) seen.set(r.path, (seen.get(r.path) || 0) + 1);
    for (const p of tree) if (!seen.has(p)) add(1, `no row in files.json for ${p}`);
    for (const [p, c] of seen) { if (!tree.includes(p)) add(1, `row for a file not in the commit: ${p}`); if (c > 1) add(1, `${p} has ${c} rows`); }
    for (const r of files) {
      if (!tree.includes(r.path)) continue;
      const h = sha256(blob(repo, commit, r.path, 'buffer'));
      if (r.sha256 !== h) add(1, `hash of ${r.path} differs from the commit`);
      if (/[,;]|\*/.test(r.path)) add(1, `grouped row: ${r.path}`);
      if (mdFiles === null || !mdFiles.includes(`\`${r.path}\``)) add(1, `files.md has no row for ${r.path}`);
      if (html === null || !html.includes(escHtml(r.path))) add(1, `report.html has no row for ${r.path}`);
    }
  }

  if (want(2)) {
    const lim = groups.limits || {};
    const place = new Map();
    for (const g of groups.groups || []) {
      let bytes = 0, lines = 0;
      for (const p of g.files) { place.set(p, (place.get(p) || 0) + 1); }
      const rowsOf = g.files.map((p) => files.find((r) => r.path === p)).filter(Boolean);
      for (const p of g.files) {
        try { const b = blob(repo, commit, p, 'buffer'); bytes += b.length; lines += b.toString('utf8').split('\n').length - (b.toString('utf8').endsWith('\n') ? 1 : 0); } catch { /* reported by check 1 */ }
      }
      const solo = g.files.length === 1 && bytes > (lim.solo_bytes ?? Infinity);
      if (!solo && (bytes > lim.bytes || lines > lim.lines)) add(2, `group ${g.id} exceeds the limits (${bytes} bytes, ${lines} lines)`);
      if (g.files.length > 1 && g.files.some((p) => { try { return blob(repo, commit, p, 'buffer').length > lim.solo_bytes; } catch { return false; } })) add(2, `group ${g.id} holds a file over the solo size next to others`);
      void rowsOf;
    }
    for (const r of files) {
      if (place.get(r.path) !== 1) add(2, `${r.path} is in ${place.get(r.path) || 0} groups`);
      let text;
      try { text = blob(repo, commit, r.path, 'utf8'); } catch { continue; }
      const total = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
      if (r.lines_total !== total) add(2, `${r.path} lines_total ${r.lines_total}, file has ${total}`);
      const covered = new Set();
      for (const [a, b] of r.ranges_read || []) for (let i = a; i <= b; i++) covered.add(i);
      for (let i = 1; i <= total; i++) if (!covered.has(i)) { add(2, `${r.path} line ${i} not covered by the ranges read`); break; }
      const have = new Map((r.points || []).map((p) => [p.line, p]));
      for (const p of pointsFor(r.path, text)) {
        const x = have.get(p.line);
        if (!x || empty(x.disposition)) add(2, `${r.path}:${p.line} point (${p.cat}) has no disposition`);
      }
      for (const p of r.points || []) if (p.disposition !== 'clean' && !/^F-\d+$/.test(p.disposition || '') && !/^F-candidate/.test(p.disposition || '')) add(2, `${r.path}:${p.line} disposition is not a finding id or clean`);
    }
    const seenS = new Map();
    for (const r of files) { if (empty(r.sentence)) add(2, `${r.path} has no sentence`); else if (seenS.has(r.sentence)) add(2, `${r.path} and ${seenS.get(r.sentence)} share a sentence`); else seenS.set(r.sentence, r.path); }
  }

  if (want(3)) {
    for (const f of findings) {
      for (const k of FINDING_FIELDS) if (!(k in f) || (k !== 'inherited' && empty(f[k]))) add(3, `${f.id || '?'} lacks field ${k}`);
      if (f.cwe === undefined && f.owasp_llm === undefined) add(3, `${f.id} lacks cwe and owasp_llm keys`);
      if (!('patch' in f)) add(3, `${f.id} lacks field patch`);
      if (!empty(f.sources) === false && !('sources' in f)) add(3, `${f.id} lacks field sources`);
      for (const l of f.locations || []) {
        let text;
        try { text = blob(repo, commit, l.file, 'utf8'); } catch { add(3, `${f.id}: ${l.file} does not exist at the commit`); continue; }
        const lines = text.split('\n');
        if (!Number.isInteger(l.line) || l.line < 1 || l.line > lines.length) { add(3, `${f.id}: ${l.file} has no line ${l.line}`); continue; }
        if (empty(l.quote) || !lines[l.line - 1].includes(l.quote)) add(3, `${f.id}: quote not on ${l.file}:${l.line}`);
      }
    }
  }

  if (want(4)) {
    const ids = new Set();
    for (const f of findings) { if (ids.has(f.id)) add(4, `duplicate finding id ${f.id}`); ids.add(f.id); }
    const rowOf = new Map(files.map((r) => [r.path, r]));
    for (const f of findings) for (const l of f.locations || []) {
      const r = rowOf.get(l.file);
      if (!r) add(4, `${f.id} names ${l.file}, which has no row`);
      else if (!(r.findings || []).includes(f.id)) add(4, `${l.file} does not list ${f.id}`);
    }
    for (const r of files) for (const id of r.findings || []) {
      const f = findings.find((x) => x.id === id);
      if (!f) add(4, `${r.path} lists unknown ${id}`);
      else if (!(f.locations || []).some((l) => l.file === r.path)) add(4, `${id} has no location in ${r.path}`);
    }
  }

  if (want(5)) {
    for (const f of findings) {
      const s = severity(f.impact, f.precondition);
      if (s !== f.severity) add(5, `${f.id} severity ${f.severity}, matrix gives ${s}`);
      if (!AREA_SET.has(f.area)) add(5, `${f.id} area is not one of the seven`);
    }
    for (const r of files) if (r.verdict !== fileVerdict(r, findings)) add(5, `${r.path} verdict ${r.verdict}, computed ${fileVerdict(r, findings)}`);
    const want_ = load(audit).grades;
    if (!rep.grades) add(5, 'report.json holds no grades');
    else for (const k of Object.keys(want_)) {
      const have = rep.grades[k];
      if (!have) { add(5, `grades.${k} missing`); continue; }
      const cmp = (label, a, b) => {
        if (!a) { add(5, `${k} ${label} missing`); return; }
        if (a.letter !== b.letter) add(5, `${k} ${label} letter ${a.letter}, recomputed ${b.letter}`);
        if (JSON.stringify(a.counts) !== JSON.stringify(b.counts)) add(5, `${k} ${label} counts differ`);
        if (a.theoretical !== b.theoretical) add(5, `${k} ${label} theoretical count differs`);
        if (Boolean(a.incomplete) !== Boolean(b.incomplete)) add(5, `${k} ${label} incomplete mark differs`);
      };
      cmp('overall', have.overall, want_[k].overall);
      for (const a of AREAS) cmp(a, (have.areas || {})[a], want_[k].areas[a]);
    }
    void isOpen;
  }

  if (want(6)) {
    const byId = new Map((fd.leads || []).map((l) => [l.id, l]));
    for (const p of ['A', 'B']) for (let i = 1; i <= 12; i++) {
      const l = byId.get(`${p}${i}`);
      if (!l) { add(6, `lead ${p}${i} missing`); continue; }
      if (!['confirmed', 'theoretical', 'rejected'].includes(l.status)) add(6, `lead ${l.id} has no valid status`);
      else if (l.status === 'rejected' && empty(l.evidence)) add(6, `rejected lead ${l.id} has no evidence`);
      else if (l.status !== 'rejected' && !findings.some((f) => f.id === l.finding)) add(6, `lead ${l.id} names no existing finding`);
    }
  }

  if (want(7)) {
    const limits = JSON.stringify(rep.limitations || []);
    const limitText = (rep.limitations || []).join('\n');
    const byName = new Map(tools.map((t) => [t.name, t]));
    // Each tool R1 names is judged on its own record. A name with no record fails, whatever other records there are.
    for (const name of R1_TOOLS) {
      const t = byName.get(name);
      if (!t) { add(7, `R1 tool ${name} has no tool record`); continue; }
      if (t.ran === false) { if (empty(t.reason_if_not)) add(7, `tool ${name} did not run and gives no reason`); else if (!limits.includes(name)) add(7, `tool ${name} did not run and is not named under limitations`); continue; }
      if (empty(t.version)) add(7, `tool ${name} lacks version`);
      const pinned = !empty(t.image_digest) || /sha256[:-]|@sha256|commit [0-9a-f]{12,}/.test(`${t.image || ''} ${t.base_image || ''} ${t.pin || ''}`);
      // A tool with no digest or commit pin (the host's own binary) needs its reason shown under limitations, word for word.
      if (!pinned && empty(t.no_digest_reason)) add(7, `tool ${name} lacks an image digest or pin and gives no reason`);
      else if (!pinned && !limitText.includes(t.no_digest_reason)) add(7, `tool ${name} has no image digest, and its reason is not shown under limitations`);
      const runs = Array.isArray(t.runs) ? t.runs : [];
      if (!runs.length) add(7, `tool ${name} has no run`);
      for (const r of runs) {
        for (const k of ['command', 'raw_output']) if (empty(r[k])) add(7, `tool ${name} run ${r.id} lacks ${k}`);
        for (const p of [r.raw_output].flat()) if (typeof p === 'string' && p && !fs.existsSync(path.join(audit, p))) add(7, `tool ${name} run ${r.id}: raw output ${p} is not in the audit folder`);
        if (empty(r.date) && empty(t.date)) add(7, `tool ${name} run ${r.id} lacks date`);
        if (r.exit_code === undefined || r.exit_code === null) {
          if (empty(r.exit_code_note)) add(7, `tool ${name} run ${r.id} lacks exit_code`);
          else if (!limits.includes(name)) add(7, `tool ${name} run ${r.id} has no exit code, and the tool is not named under limitations`);
        }
      }
    }
    const fids = new Set(findings.map((f) => f.id));
    for (const t of sr) for (const r of t.results || []) {
      const d = r.disposition || '';
      const m = /^(?:F-\d+|duplicate of (F-\d+)|rejected)$/.exec(d);
      if (!m) { add(7, `${t.tool} result ${r.id} has no valid disposition`); continue; }
      const ref = /F-\d+/.exec(d);
      if (ref && !fids.has(ref[0])) add(7, `${t.tool} result ${r.id} names unknown ${ref[0]}`);
      if (d === 'rejected' && empty(r.reason)) add(7, `${t.tool} result ${r.id} rejected without a reason`);
    }
  }

  if (want(8)) {
    const urls = fd.urls || [];
    if (!urls.length) add(8, 'no URL classification');
    for (const u of urls) if (!['contacted', 'documentation only', 'inert'].includes(u.class)) add(8, `URL ${u.url} is not classified`);
    for (const c of fd.egress || []) {
      for (const k of ['trigger', 'leaves', 'to', 'file', 'line', 'block']) if (empty(c[k])) add(8, `channel ${c.id} lacks ${k}`);
      if (typeof c.prompt_shows !== 'boolean') add(8, `channel ${c.id} lacks prompt_shows`);
      if (!Array.isArray(c.findings)) add(8, `channel ${c.id} lacks findings`);
    }
    if (!(fd.egress || []).length) add(8, 'no egress channel');
  }

  if (want(9)) {
    if (html === null) add(9, 'report.html missing');
    else {
      const bad = [/<(?:link|iframe|object|embed|img|audio|video|source|form)\b/i, /<script\b[^>]*\bsrc\s*=/i, /\b(?:src|href|action|poster|srcset)\s*=\s*["']?\s*(?:https?:|ftp:|\/\/)/i, /url\(\s*["']?\s*(?:https?:|\/\/)/i, /@import/i];
      for (const re of bad) { const m = re.exec(html); if (m) add(9, `external or loading resource: ${m[0].slice(0, 60)}`); }
      if (!/Content-Security-Policy/i.test(html)) add(9, 'no content security policy');
      for (const f of findings) if (!html.includes(`id="${f.id}"`)) add(9, `report.html lacks ${f.id}`);
      for (const r of files) if (!html.includes(escHtml(r.path))) add(9, `report.html lacks ${r.path}`);
    }
  }

  if (want(10)) {
    let out;
    try { out = build(audit); } catch (e) { add(10, `rebuild failed: ${e.message}`); }
    if (out) for (const n of ['README.md', 'files.md', 'fix-plan.md', 'report.html']) {
      let have = null; try { have = fs.readFileSync(path.join(audit, n)); } catch { /* missing */ }
      if (!have || !have.equals(Buffer.from(out[n]))) add(10, `${n} differs from a rebuild`);
    }
  }
  return res;
}

function escHtml(v) { return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }

// Check 11 helper: every patch applies to the commit alone and in order. Works in a throwaway export under `workRoot`.
export function checkPatches({ audit, repo, commit, workRoot }) {
  const problems = [];
  const dir = path.join(audit, 'patches');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.patch')).sort() : [];
  const patches = (() => { try { return load(audit).rep.patches; } catch { return []; } })();
  const mk = () => {
    const d = fs.mkdtempSync(path.join(workRoot, 'patch-'));
    const tar = execFileSync('git', ['archive', '--format=tar', commit, 'plugins'], { cwd: repo, maxBuffer: 1 << 29 });
    execFileSync('tar', ['-x', '-C', d], { input: tar });
    return d;
  };
  const apply = (cwd, file, check) => { try { execFileSync('git', ['apply', ...(check ? ['--check'] : []), path.join(dir, file)], { cwd, stdio: 'pipe' }); return true; } catch { return false; } };
  for (const n of names) { const d = mk(); if (!apply(d, n, true)) problems.push(`${n} does not apply alone`); }
  const all = mk();
  for (const n of names) if (!apply(all, n, false)) problems.push(`${n} does not apply in order`);
  for (const n of names) {
    const text = fs.readFileSync(path.join(dir, n), 'utf8');
    for (const m of text.matchAll(/^diff --git a\/(\S+)/gm)) if (!m[1].startsWith('plugins/maister/')) problems.push(`${n} changes ${m[1]}, outside plugins/maister`);
    const p = patches.find((x) => x.file === n);
    if (!p || empty(p.trial)) problems.push(`${n} has no recorded trial result`);
  }
  return problems;
}

// Check 12 helper: no home path, host name or git/account identity under the audit folder. The bare login is not tested.
export function checkPrivacy({ audit, extra = [] }) {
  const problems = [];
  const idents = new Set(extra);
  const home = os.homedir();
  if (home && home !== '/') idents.add(home);
  try { idents.add(os.hostname()); } catch { /* none */ }
  for (const k of ['user.email', 'user.name']) { try { const v = execFileSync('git', ['config', '--get', k], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); if (v) idents.add(v); } catch { /* unset */ } }
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === '__pycache__' ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  for (const f of walk(audit)) {
    let text; try { text = fs.readFileSync(f, 'utf8'); } catch { continue; }
    const rel = path.relative(audit, f);
    if (/(?<!>)\/home\/[A-Za-z0-9._-]+\//.test(text) || /\/Users\/[A-Za-z0-9._-]+\//.test(text)) problems.push(`${rel}: absolute home path`);
    for (const i of idents) if (i && i.length > 2 && text.includes(i)) problems.push(`${rel}: contains host or account identity`);
  }
  return problems;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const audit = path.resolve(arg('--audit', path.join(here, '..')));
  const repo = path.resolve(arg('--repo', path.join(here, '../../..')));
  const commit = arg('--commit', '2e432e7');
  const only = arg('--only', null)?.split(',').map(Number);
  const res = checkAll({ audit, repo, commit, only });
  let bad = 0;
  for (const n of Object.keys(res)) { if (only && !only.includes(Number(n))) continue; console.log(`check ${n}: ${res[n].length ? 'FAIL' : 'ok'}`); for (const m of res[n].slice(0, 20)) console.log(`  ${m}`); if (res[n].length > 20) console.log(`  ... ${res[n].length - 20} more`); bad += res[n].length; }
  if (process.argv.includes('--extra')) {
    const wr = path.join(repo, '.maister', 'scratch'); fs.mkdirSync(wr, { recursive: true });
    for (const [n, p] of [[11, checkPatches({ audit, repo, commit, workRoot: wr })], [12, checkPrivacy({ audit })]]) { console.log(`check ${n}: ${p.length ? 'FAIL' : 'ok'}`); p.forEach((m) => console.log(`  ${m}`)); bad += p.length; }
  }
  process.exit(bad ? 1 : 0);
}
