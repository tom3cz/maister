#!/usr/bin/env node
// Builds README.md, files.md, fix-plan.md and report.html from data/. Zero dependencies.
// Usage: node build-report.mjs [--audit <docs/security-audit folder>]
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const AREAS = [
  'hooks and command guard', 'instructions and agent permissions', 'workflow engine and shared code',
  'mockup server and browser pages', 'files written into projects', 'data leaving the machine', 'installation and supply chain',
];
export const SEVERITIES = ['Critical', 'High', 'Medium', 'Low', 'Info'];
const MATRIX = { I1: ['Critical', 'High', 'Medium'], I2: ['High', 'Medium', 'Low'], I3: ['Medium', 'Low', 'Low'], I4: ['Info', 'Info', 'Info'] };
export function severity(impact, precondition) {
  const row = MATRIX[impact]; const col = ['P0', 'P1', 'P2'].indexOf(precondition);
  return row && col >= 0 ? row[col] : null;
}
const rank = (s) => SEVERITIES.indexOf(s);
export const isOpen = (f) => f.status !== 'rejected' && f.severity !== 'Info';

// Grade table of the spec: A none above Low; B one or two Medium; C three or more Medium or exactly one High; D two or more High; F a Critical.
export function gradeOf(list) {
  const counts = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  let theoretical = 0;
  for (const f of list) if (isOpen(f)) { counts[f.severity]++; if (f.status === 'theoretical') theoretical++; }
  let letter = 'A';
  if (counts.Critical >= 1) letter = 'F';
  else if (counts.High >= 2) letter = 'D';
  else if (counts.High === 1 || counts.Medium >= 3) letter = 'C';
  else if (counts.Medium >= 1) letter = 'B';
  return { letter, counts, theoretical };
}
function column(findings, area_incomplete) {
  const areas = {};
  for (const a of AREAS) areas[a] = { ...gradeOf(findings.filter((f) => f.area === a)), incomplete: area_incomplete.includes(a) };
  return { overall: { ...gradeOf(findings), incomplete: area_incomplete.length > 0 }, areas };
}
export function computeGrades(findings, patches, incomplete = []) {
  const closed = new Set((patches || []).filter((p) => !p.partial && p.tested === true).flatMap((p) => p.closes || []));
  const afterPatches = findings.filter((f) => !closed.has(f.id));
  const afterBehaviour = afterPatches.filter((f) => f.fix_class !== 'behaviour-changing');
  return { now: column(findings, incomplete), after_patches: column(afterPatches, incomplete), after_behaviour_changes: column(afterBehaviour, incomplete) };
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const md = (v) => String(v ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
// A scanner's own score may be a number, a word or an object. The table shows an object as short text: a map of
// numbers as "key n, key n" (one level down), a list of runs as one clause per run, the AI scan's model calls per
// run, and any other object by its headline figure.
const pairs = (m) => Object.entries(m).map(([k, n]) => `${k} ${n}`).join(', ');
const isMap = (x) => x && typeof x === 'object' && !Array.isArray(x) && Object.values(x).every((n) => n === null || typeof n !== 'object');
const runText = (r) => {
  const short = (r.incomplete || []).map((x) => `${x.skill} ${x.succeeded} of ${x.attempted}`);
  return `${r.run} ${r.skills} skills, ${r.calls_succeeded} of ${r.calls_attempted} model calls succeeded${short.length ? ` (incomplete: ${short.join(', ')})` : ''}`;
};
const scoreText = (v) => {
  if (v === undefined || v === null) return 'none';
  if (typeof v !== 'object') return String(v);
  const bits = [];
  for (const [pass, x] of Object.entries(v)) {
    if (x === null || typeof x !== 'object') bits.push(`${pass}: ${x}`);
    else if (Array.isArray(x)) bits.push(`${pass}: ${x.map(runText).join(' / ')}`);
    else if (isMap(x)) bits.push(`${pass}: ${pairs(x)}`);
    else {
      const head = x.max_risk_score ?? x.score ?? x.results_kept ?? x.results ?? x.leaks ?? x.verdict;
      if (head !== undefined) bits.push(`${pass}: ${head}`);
      else bits.push(`${pass}: ${Object.entries(x).map(([run, y]) => `${run} ${y.calls} requests logged${y.outcomes ? ` (${pairs(y.outcomes)})` : ''}`).join(' / ')}`);
    }
  }
  return bits.join('; ');
};
const list = (a) => (a || []).map((x) => `- ${x}`).join('\n');
const arr = (x, key) => (Array.isArray(x) ? x : (x && x[key]) || []);
const readJson = (dir, rel) => JSON.parse(fs.readFileSync(path.join(dir, rel), 'utf8'));
const tryJson = (dir, rel) => { try { return readJson(dir, rel); } catch { return null; } };

/** How to repeat a patched finding's check, and what the trial showed: the last sentence of its "How to check". */
export function trialSentence({ id, file, partial, tested }, fid) {
  const how = `On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,${id},all, then record, reruns this check (FINDING_CHECKS['${fid}'] in that file) on a throwaway clone at 2e432e7 with patches/${file} applied`;
  const shown = !tested ? 'in the trial the patch failed and is not shipped as tested' : partial ? `in the trial it showed the mitigation and nothing that passed at baseline failed; ${fid} stays open` : 'in the trial it showed the finding closed and nothing that passed at baseline failed';
  return `${how}; ${shown} (raw/trial/${id}/result.json).`;
}

/**
 * The hand-written patches and findings with what the trial (raw/trial/results.json) showed.
 * `closes` in data/report.json names what a patch is meant to close; a patch the trial did not
 * test closes nothing.
 */
export function withTrial(patches, findings, results) {
  const trials = (results && results.patches) || [];
  return {
    patches: patches.map((p) => {
      const t = trials.find((x) => x.file === p.file);
      const tested = t?.tested === true;
      return { ...p, tested, closes: tested ? p.closes : [], trial: t?.trial ?? null };
    }),
    findings: findings.map((f) => {
      const t = trials.find((x) => x.finding === f.id);
      return t ? { ...f, verify: `${f.verify} ${trialSentence(t, f.id)}` } : f;
    }),
  };
}

export function load(audit) {
  const written = { fd: readJson(audit, 'data/findings.json'), rep: readJson(audit, 'data/report.json') };
  const trial = tryJson(audit, 'raw/trial/results.json');
  const joined = withTrial(written.rep.patches || [], written.fd.findings, trial);
  const fd = { ...written.fd, findings: joined.findings };
  const rep = { ...written.rep, patches: joined.patches };
  const files = arr(readJson(audit, 'data/files.json'), 'files');
  const sr = arr(tryJson(audit, 'data/scanner-results.json') || [], 'tools');
  const findings = [...fd.findings].sort((a, b) => rank(a.severity) - rank(b.severity) || a.id.localeCompare(b.id));
  const grades = computeGrades(fd.findings, rep.patches, rep.incomplete_areas || []);
  return { fd, rep, files, sr, findings, grades, trial, commit: fd.commit };
}

const loc = (f) => (f.locations || []).map((l) => `${l.file}:${l.line}`).join(', ');
const gradeCell = (g) => `${g.letter}${g.incomplete ? ' (incomplete)' : ''} — ${g.counts.Critical}C/${g.counts.High}H/${g.counts.Medium}M/${g.counts.Low}L, ${g.theoretical} theoretical`;
export function fileVerdict(file, findings) {
  const own = findings.filter((f) => (file.findings || []).includes(f.id) && f.status !== 'rejected');
  if (!own.length) return 'no finding';
  return own.map((f) => f.severity).sort((a, b) => rank(a) - rank(b))[0];
}

function findingMd(f) {
  const locs = (f.locations || []).map((l) => `  - \`${l.file}:${l.line}\` — \`${String(l.quote).replace(/`/g, "'")}\``).join('\n');
  return `### ${f.id} — ${f.title}

- Severity: **${f.severity}** (impact ${f.impact}, precondition ${f.precondition}) — ${f.severity_reason}
- Type: ${f.type}${f.cwe ? `; ${f.cwe}` : ''}${f.owasp_llm ? `; OWASP Top 10 for LLM Applications ${f.owasp_llm}` : ''}
- Area: ${f.area}; status: ${f.status}${f.inherited ? '; inherited from Claude Code' : ''}; evidence: ${f.evidence_kind}
- Locations:
${locs}
- What it takes: ${f.attack_precondition}
- Evidence: ${f.evidence}
- In plain words: ${f.explanation}
- Fix (${f.fix_class}${f.patch ? `, patch ${f.patch}` : ''}): ${f.fix}
- Breakage risk: ${f.breakage_risk}
- How to check: ${f.verify}
`;
}

function buildReadme(d) {
  const { fd, rep, findings, grades, sr, files } = d;
  const rows = ['overall', ...AREAS].map((a) => {
    const g = (c) => (a === 'overall' ? c.overall : c.areas[a]);
    return `| ${a} | ${gradeCell(g(grades.now))} | ${gradeCell(g(grades.after_patches))} | ${gradeCell(g(grades.after_behaviour_changes))} |`;
  });
  const scan = sr.map((t) => `| ${md(t.tool)} | ${md(t.version)} | ${md(scoreText(t.score))} | ${md(t.score_note ?? t.note ?? '')} | ${(t.results || []).length} |`);
  const clean = files.filter((f) => fileVerdict(f, fd.findings) === 'no finding').length;
  const byLead = fd.leads.map((l) => `| ${l.id} | ${md(l.text)} | ${l.status} | ${l.finding || '-'} | ${md(l.evidence)} |`);
  const egress = (fd.egress || []).map((c) => `| ${c.id} | ${md(c.name)} | ${md(c.trigger)} | ${md(c.leaves)} | ${md(c.to)} | \`${c.file}:${c.line}\` | ${c.prompt_shows ? 'yes' : 'no'} | ${md(c.block)} | ${(c.findings || []).join(', ') || '-'} |`);
  const urls = (fd.urls || []).map((u) => `| ${md(u.url)} | ${u.class} | \`${u.file}:${u.line}\` |`);
  const sev = SEVERITIES.map((s) => {
    const l = findings.filter((f) => f.severity === s);
    return l.length ? `## ${s} findings (${l.length})\n\n${l.map(findingMd).join('\n')}` : `## ${s} findings (0)\n\nNone.\n`;
  });
  return `# Security audit of the Maister plugin

Commit audited: \`${d.commit}\`. Generated from \`data/\`; do not edit by hand.

## Verdict

${rep.summary}

## Grades

Open findings are confirmed and theoretical ones, inherited ones included; Info does not count. The overall grade applies the same table to all open findings together. An area marked incomplete had a planned check that did not all run; the limitations name it.

| Area | Now | After the tested patches | After behaviour-changing fixes too (untested prediction) |
|---|---|---|---|
${rows.join('\n')}

### Scanner results

| Tool | Version | Own score | What the score does not see | Results |
|---|---|---|---|---|
${scan.join('\n')}

## Findings by severity

${sev.join('\n')}
## Leads settled

| Lead | Text | Status | Finding | Evidence |
|---|---|---|---|---|
${byLead.join('\n')}

## Data-egress map

| ID | Channel | Trigger | What can leave | To | Where | Prompt shows it | How to block | Findings |
|---|---|---|---|---|---|---|---|---|
${egress.join('\n')}

### URL inventory

| URL | Class | Where |
|---|---|---|
${urls.join('\n')}

## Safe use and installing a reviewed copy

${list(rep.safe_use)}

${(rep.install_steps || []).map((s, i) => `${i + 1}. ${s}`).join('\n')}

## Checked and found clean

${clean} of ${files.length} files have no finding; see \`files.md\` for each file's verdict and how it was checked.

## Limitations

${list(rep.limitations)}

## How to repeat the audit

${list(rep.repeat)}

## Other documents

- [files.md](files.md): one row per file
- [fix-plan.md](fix-plan.md): the fixes in order
- report.html: everything on one offline page
`;
}

function buildFiles(d) {
  const rows = d.files.map((f) => `| \`${f.path}\` | ${md(f.kind)} | ${md(f.role)} | ${md(f.group)} | ${(f.ranges_read || []).map((r) => r.join('-')).join(', ')} / ${f.lines_total} | ${md((f.scanners || []).join(', '))} | ${fileVerdict(f, d.fd.findings)} | ${(f.findings || []).join(', ') || '-'} | ${md(f.sentence)} |`);
  return `# Files

One row per file at \`${d.commit}\`. A file's verdict is its highest open severity.

| File | Kind | Role | Group | Lines read / total | Checked by | Verdict | Findings | Note |
|---|---|---|---|---|---|---|---|---|
${rows.join('\n')}
`;
}

function patchOrder(d) {
  const sevOf = (p) => Math.min(...(p.closes || []).map((id) => { const f = d.fd.findings.find((x) => x.id === id); return f ? rank(f.severity) : 9; }), 9);
  return [...(d.rep.patches || [])].sort((a, b) => sevOf(a) - sevOf(b) || (a.size ?? 0) - (b.size ?? 0) || a.file.localeCompare(b.file));
}
function buildFixPlan(d) {
  const ps = patchOrder(d).map((p, i) => `### ${i + 1}. ${p.name} (\`patches/${p.file}\`)${p.partial ? ' — partial mitigation, closes nothing' : ''}

- Closes: ${(p.closes || []).join(', ') || 'none'}
- Breakage risk: ${p.breakage_risk}
- Trial: ${p.trial ?? 'not run'}
- Apply: \`${p.apply}\`
- Undo: \`${p.undo}\`
- Check: \`${p.check}\` and ${p.verify}
`);
  const bc = d.findings.filter((f) => f.fix_class === 'behaviour-changing' && f.status !== 'rejected').map((f) => `- ${f.id} (${f.severity}) ${f.title}: ${f.fix} Trade-off: ${f.breakage_risk}`);
  const g = d.grades;
  const fp = d.rep.fix_plan || {};
  const snp = (fp.simple_not_patched || []).map((x) => `- ${x.finding} (${x.severity}): ${x.reason}`);
  const tr = fp.trial || {};
  const ran = d.trial;
  const trial = tr.how && ran ? `${tr.how}\n\n- Image: \`${ran.image}\`\n- Claude Code: ${ran.claude_version}\n- \`claude plugin\` commands: ${tr.claude_plugin_commands}\n- Failing at baseline: ${ran.baseline.failed.join('; ') || 'none'}\n${(tr.notes || []).map((n) => `- ${n}`).join('\n')}` : '';
  return `# Fix plan

Simple fixes first, by severity then size. Tested patches only change \`plugins/maister\`.

${ps.join('\n') || 'No patches.'}

## Simple fixes not shipped as patches

These are simple by the rule, but each needs more than one separate change and its own tests, so this delivery does not patch them.

${snp.join('\n') || 'None.'}

## Behaviour-changing fixes

These change documented behaviour and are not shipped as patches. Their effect on the grades is an untested prediction.

${bc.join('\n') || 'None.'}

## How the patches were tried

${trial || 'No trial recorded.'}

## Expected grades

Now ${g.now.overall.letter}; after the tested patches ${g.after_patches.overall.letter}; after behaviour-changing fixes too ${g.after_behaviour_changes.overall.letter} (untested prediction).
`;
}

// Tokens copied from plugins/maister/skills/orchestrator-framework/assets/family.css (.fam and .fam.dark).
const TOKENS_LIGHT = `--bg:#fbfaff; --surface:#ffffff; --surface-2:#f3f0fa; --border:#e6e1f2; --text:#24212c; --dim:#645e73; --faint:#8e879e; --accent:#7036d6; --accent-soft:#efe8fc; --ok:#0f7a37; --ok-soft:#ecfdf3; --warn:#805818; --warn-soft:#fbf3df; --crit:#934638; --crit-soft:#fbede9; --info:#2563eb; --info-soft:#eff6ff;`;
const TOKENS_DARK = `--bg:#131118; --surface:#1b1823; --surface-2:#25212f; --border:#342e42; --text:#ece9f3; --dim:#a9a2b9; --faint:#7b748c; --accent:#a98df5; --accent-soft:#2c2348; --ok:#5fd08a; --ok-soft:#12291c; --warn:#e0b45c; --warn-soft:#2e2410; --crit:#f0998a; --crit-soft:#34191a; --info:#7aa7f7; --info-soft:#17233b;`;
const CSS = `
.fam { ${TOKENS_LIGHT} background:var(--bg); color:var(--text); font:14px/20px -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif; }
.fam.dark { ${TOKENS_DARK} }
@media (prefers-color-scheme: dark) { .fam { ${TOKENS_DARK} } }
body { margin:0; } .fam { max-width:1100px; margin:0 auto; padding:20px; }
h1,h2,h3 { line-height:1.25; } a { color:var(--accent); }
table { border-collapse:collapse; width:100%; margin:10px 0; font-size:13px; } th,td { border:1px solid var(--border); padding:4px 8px; text-align:left; vertical-align:top; } th { background:var(--surface-2); }
.card { background:var(--surface); border:1px solid var(--border); border-radius:8px; padding:10px 14px; margin:12px 0; }
.sev { display:inline-block; padding:0 8px; border-radius:10px; font-weight:600; font-size:12px; }
.sev-Critical { background:var(--crit-soft); color:var(--crit); } .sev-High { background:var(--crit-soft); color:var(--crit); }
.sev-Medium { background:var(--warn-soft); color:var(--warn); } .sev-Low { background:var(--info-soft); color:var(--info); }
.sev-Info, .sev-none { background:var(--surface-2); color:var(--dim); } .sev-no-finding { background:var(--ok-soft); color:var(--ok); }
code { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:12px; word-break:break-all; }
.hide { display:none; } nav a { margin-right:12px; }
`;
const SCRIPT = `(function(){var i=document.getElementById('filter');if(!i)return;i.addEventListener('input',function(){var q=i.value.toLowerCase();document.querySelectorAll('[data-filter]').forEach(function(e){e.classList.toggle('hide',q&&e.getAttribute('data-filter').toLowerCase().indexOf(q)<0);});});})();`;
const sha256b64 = (s) => crypto.createHash('sha256').update(s).digest('base64');
const badge = (s) => `<span class="sev sev-${esc(String(s).replace(/ /g, '-'))}">${esc(s)}</span>`;

function buildHtml(d) {
  const { fd, rep, findings, grades, files, sr } = d;
  const g = (c, a) => (a === 'overall' ? c.overall : c.areas[a]);
  const gradeRows = ['overall', ...AREAS].map((a) => `<tr><td>${esc(a)}</td>${['now', 'after_patches', 'after_behaviour_changes'].map((k) => { const x = g(grades[k], a); return `<td><strong>${esc(x.letter)}</strong>${x.incomplete ? ' (incomplete)' : ''} <span>${x.counts.Critical}C/${x.counts.High}H/${x.counts.Medium}M/${x.counts.Low}L, ${x.theoretical} theoretical</span></td>`; }).join('')}</tr>`).join('');
  const scanH = sr.map((t) => `<tr><td>${esc(t.tool)}</td><td>${esc(t.version)}</td><td>${esc(scoreText(t.score))}</td><td>${esc(t.score_note ?? t.note ?? '')}</td><td>${(t.results || []).length}</td></tr>`).join('');
  const leadsH = (fd.leads || []).map((l) => `<tr><td>${esc(l.id)}</td><td>${esc(l.text)}</td><td>${esc(l.status)}</td><td>${esc(l.finding || '-')}</td><td>${esc(l.evidence)}</td></tr>`).join('');
  const bcH = findings.filter((f) => f.fix_class === 'behaviour-changing' && f.status !== 'rejected').map((f) => `<li>${esc(f.id)} (${esc(f.severity)}) ${esc(f.title)}: ${esc(f.fix)} Trade-off: ${esc(f.breakage_risk)}</li>`).join('');
  const clean = files.filter((f) => fileVerdict(f, fd.findings) === 'no finding').length;
  const fcards = findings.map((f) => `<div class="card" id="${esc(f.id)}" data-filter="${esc(`${f.id} ${f.title} ${f.severity} ${f.area} ${loc(f)}`)}">
<h3>${esc(f.id)} — ${esc(f.title)} ${badge(f.severity)}</h3>
<p>Impact ${esc(f.impact)}, precondition ${esc(f.precondition)}: ${esc(f.severity_reason)}</p>
<p>Type: ${esc(f.type)}${f.cwe ? `; ${esc(f.cwe)}` : ''}${f.owasp_llm ? `; OWASP LLM ${esc(f.owasp_llm)}` : ''}. Area: ${esc(f.area)}. Status: ${esc(f.status)}${f.inherited ? '; inherited from Claude Code' : ''}. Evidence: ${esc(f.evidence_kind)}.</p>
<ul>${(f.locations || []).map((l) => `<li><code>${esc(l.file)}:${esc(l.line)}</code> — <code>${esc(l.quote)}</code></li>`).join('')}</ul>
<p>What it takes: ${esc(f.attack_precondition)}</p><p>Evidence: ${esc(f.evidence)}</p><p>In plain words: ${esc(f.explanation)}</p>
<p>Fix (${esc(f.fix_class)}${f.patch ? `, patch ${esc(f.patch)}` : ''}): ${esc(f.fix)}</p><p>Breakage risk: ${esc(f.breakage_risk)}</p><p>How to check: ${esc(f.verify)}</p></div>`).join('\n');
  const egress = (fd.egress || []).map((c) => `<tr><td>${esc(c.id)}</td><td>${esc(c.name)}</td><td>${esc(c.trigger)}</td><td>${esc(c.leaves)}</td><td>${esc(c.to)}</td><td><code>${esc(c.file)}:${esc(c.line)}</code></td><td>${c.prompt_shows ? 'yes' : 'no'}</td><td>${esc(c.block)}</td><td>${esc((c.findings || []).join(', '))}</td></tr>`).join('');
  const urls = (fd.urls || []).map((u) => `<tr><td><code>${esc(u.url)}</code></td><td>${esc(u.class)}</td><td><code>${esc(u.file)}:${esc(u.line)}</code></td></tr>`).join('');
  const frows = files.map((f) => { const v = fileVerdict(f, fd.findings); return `<tr data-filter="${esc(`${f.path} ${v} ${(f.findings || []).join(' ')}`)}"><td><code>${esc(f.path)}</code></td><td>${esc(f.kind)}</td><td>${esc(f.role)}</td><td>${esc(f.group)}</td><td>${esc((f.ranges_read || []).map((r) => r.join('-')).join(', '))} / ${esc(f.lines_total)}</td><td>${badge(v)}</td><td>${esc((f.findings || []).join(', '))}</td><td>${esc(f.sentence)}</td></tr>`; }).join('\n');
  const patches = patchOrder(d).map((p) => `<li><strong>${esc(p.name)}</strong> (<code>${esc(p.file)}</code>)${p.partial ? ' — partial mitigation' : ''}: closes ${esc((p.closes || []).join(', ') || 'none')}. Apply: <code>${esc(p.apply)}</code>; undo: <code>${esc(p.undo)}</code>. Trial: ${esc(p.trial ?? 'not run')}<br>Breakage risk: ${esc(p.breakage_risk)}</li>`).join('');
  const fp = rep.fix_plan || {};
  const snpH = (fp.simple_not_patched || []).map((x) => `<li>${esc(x.finding)} (${esc(x.severity)}): ${esc(x.reason)}</li>`).join('');
  const trH = fp.trial && fp.trial.how && d.trial ? `<p>${esc(fp.trial.how)}</p><ul><li>Image: <code>${esc(d.trial.image)}</code></li><li>Claude Code: ${esc(d.trial.claude_version)}</li><li><code>claude plugin</code> commands: ${esc(fp.trial.claude_plugin_commands)}</li><li>Failing at baseline: ${esc(d.trial.baseline.failed.join('; ') || 'none')}</li>${(fp.trial.notes || []).map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
  const ul = (a) => `<ul>${(a || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
  const csp = `default-src 'none'; style-src 'sha256-${sha256b64(CSS)}'; script-src 'sha256-${sha256b64(SCRIPT)}'; img-src 'none'; base-uri 'none'; form-action 'none'`;
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${esc(csp)}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Security audit of the Maister plugin</title>
<style>${CSS}</style></head>
<body><div class="fam">
<h1>Security audit of the Maister plugin</h1>
<p>Commit audited: <code>${esc(d.commit)}</code>. Generated from the data files; works with no script and no network.</p>
<nav><a href="#grades">Grades</a><a href="#scanners">Scanner results</a><a href="#findings">Findings</a><a href="#leads">Leads</a><a href="#egress">Data egress</a><a href="#safe">Safe use</a><a href="#files">Files</a><a href="#fixes">Fix plan</a><a href="#limits">Limitations</a></nav>
<p><label>Filter findings and files: <input id="filter" type="search"></label></p>
<h2>Verdict</h2><p>${esc(rep.summary)}</p>
<h2 id="grades">Grades</h2><p>Open findings are confirmed and theoretical ones, inherited included; Info does not count. The third column is an untested prediction. An area marked incomplete had a planned check that did not all run; the limitations name it.</p>
<table><tr><th>Area</th><th>Now</th><th>After the tested patches</th><th>After behaviour-changing fixes too</th></tr>${gradeRows}</table>
<h3 id="scanners">Scanner results</h3>
<table><tr><th>Tool</th><th>Version</th><th>Own score</th><th>What the score does not see</th><th>Results</th></tr>${scanH}</table>
<h2 id="findings">Findings by severity</h2>
${fcards}
<h2 id="leads">Leads settled</h2>
<table><tr><th>Lead</th><th>Text</th><th>Status</th><th>Finding</th><th>Evidence</th></tr>${leadsH}</table>
<h2 id="egress">Data-egress map</h2>
<table><tr><th>ID</th><th>Channel</th><th>Trigger</th><th>What can leave</th><th>To</th><th>Where</th><th>Prompt shows it</th><th>How to block</th><th>Findings</th></tr>${egress}</table>
<table><tr><th>URL (text only)</th><th>Class</th><th>Where</th></tr>${urls}</table>
<h2 id="safe">Safe use and installing a reviewed copy</h2>${ul(rep.safe_use)}${ul(rep.install_steps)}
<h2 id="files">Files (${files.length})</h2>
<p>${clean} of ${files.length} files have no finding. A file's verdict is its highest open severity.</p>
<table><tr><th>File</th><th>Kind</th><th>Role</th><th>Group</th><th>Lines read / total</th><th>Verdict</th><th>Findings</th><th>Note</th></tr>
${frows}</table>
<h2 id="fixes">Fix plan</h2><ol>${patches}</ol>
<h3>Simple fixes not shipped as patches</h3><ul>${snpH}</ul>
<h3>Behaviour-changing fixes</h3><ul>${bcH || '<li>None.</li>'}</ul>
<h3>How the patches were tried</h3>${trH}
<h2 id="limits">Limitations</h2>${ul(rep.limitations)}
<h2>How to repeat the audit</h2>${ul(rep.repeat)}
</div>
<script>${SCRIPT}</script>
</body></html>
`;
}

export function build(audit) {
  const d = load(audit);
  return { 'README.md': buildReadme(d), 'files.md': buildFiles(d), 'fix-plan.md': buildFixPlan(d), 'report.html': buildHtml(d), grades: d.grades };
}
export function writeBuild(audit, out) {
  for (const n of ['README.md', 'files.md', 'fix-plan.md', 'report.html']) fs.writeFileSync(path.join(audit, n), out[n]);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const i = process.argv.indexOf('--audit');
  const audit = i > 0 ? path.resolve(process.argv[i + 1]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  writeBuild(audit, build(audit));
  console.log(`built README.md, files.md, fix-plan.md, report.html in ${path.basename(audit)}`);
}
