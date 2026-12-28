// The throwaway audit fixture the report tests share: a small git repo and an audit folder built from it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { build, writeBuild } from '../build-report.mjs';
import { R1_TOOLS } from '../check-report.mjs';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(here, '../../../..');
const scratchRoot = path.join(repoRoot, '.maister', 'scratch', 'report-tests');
fs.mkdirSync(scratchRoot, { recursive: true });
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

// A small fixture: a throwaway git repo with two plugin files, and an audit folder built from it.
export function fixture() {
  const dir = fs.mkdtempSync(path.join(scratchRoot, 'fx-'));
  const repo = path.join(dir, 'repo');
  const audit = path.join(dir, 'audit');
  fs.mkdirSync(path.join(repo, 'plugins/maister'), { recursive: true });
  const a = 'line one\nrun the thing <b>now</b>\nline three\n';
  const b = 'export const x = 1;\n';
  fs.writeFileSync(path.join(repo, 'plugins/maister/a.md'), a);
  fs.writeFileSync(path.join(repo, 'plugins/maister/b.mjs'), b);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
  git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'fixture');
  const commit = git('rev-parse', 'HEAD');
  fs.mkdirSync(path.join(audit, 'data'), { recursive: true });
  fs.mkdirSync(path.join(audit, 'raw'), { recursive: true });
  const finding = {
    id: 'F-001', title: 'Unsafe <script>alert(1)</script> step', type: 'Instruction injection', cwe: null, owasp_llm: 'LLM01',
    area: 'instructions and agent permissions', impact: 'I1', precondition: 'P1', severity: 'High',
    severity_reason: 'Code runs after one ordinary approval.', inherited: false, status: 'confirmed', evidence_kind: 'reading',
    locations: [{ file: 'a.md', line: 2, quote: 'run the thing <b>now</b>' }],
    attack_precondition: 'Open a hostile project.', evidence: 'Line 2 tells the model to run it.', explanation: 'The page tells the model to run text.',
    fix: 'Remove the line.', fix_class: 'simple', patch: '01-remove-line.patch', breakage_risk: 'None known.', verify: 'grep the line.', sources: ['r01-c1'],
  };
  const leads = [];
  for (const p of ['A', 'B']) for (let i = 1; i <= 12; i++) leads.push({ id: `${p}${i}`, text: `lead ${p}${i}`, status: p === 'A' && i === 1 ? 'confirmed' : 'rejected', finding: p === 'A' && i === 1 ? 'F-001' : null, evidence: 'Checked at a.md line 1.' });
  const egress = [{ id: 'E1', name: 'model traffic', trigger: 'any prompt', leaves: 'prompt text', to: 'model host', file: 'a.md', line: 1, prompt_shows: false, block: 'Do not use the plugin.', findings: [] }];
  const urls = [{ url: 'https://example.com/doc', class: 'documentation only', file: 'a.md', line: 1 }];
  fs.writeFileSync(path.join(audit, 'data/findings.json'), JSON.stringify({ commit, findings: [finding], leads, egress, urls }, null, 1) + '\n');
  const rows = [
    { path: 'a.md', sha256: sha256(a), kind: 'markdown', role: 'instructs', group: 'r01', lines_total: 3, ranges_read: [[1, 3]], scanners: ['own'], points: [], sentence: 'Tells the model one step.', verdict: 'High', findings: ['F-001'] },
    { path: 'b.mjs', sha256: sha256(b), kind: 'code', role: 'executes', group: 'r01', lines_total: 1, ranges_read: [[1, 1]], scanners: ['own'], points: [], sentence: 'Exports a constant.', verdict: 'no finding', findings: [] },
  ];
  fs.writeFileSync(path.join(audit, 'data/files.json'), JSON.stringify(rows, null, 1) + '\n');
  fs.writeFileSync(path.join(audit, 'data/reading-groups.json'), JSON.stringify({ commit, limits: { bytes: 150000, lines: 3000, solo_bytes: 100000, section_lines: 1500 }, groups: [{ id: 'r01', title: 'all', bytes: a.length + b.length, lines: 4, files: ['a.md', 'b.mjs'] }] }, null, 1) + '\n');
  fs.writeFileSync(path.join(audit, 'data/scanner-results.json'), JSON.stringify([{ tool: 'own', version: '1', score: 'n/a', score_note: 'Counts only.', results: [{ id: 's1', rule: 'r', file: 'a.md', line: 2, message: 'm', disposition: 'F-001', reason: 'same', staged: false }] }], null, 1) + '\n');
  // One record per tool requirement R1 names; the AI scan's stands in its own file, as in the audit.
  const tool = (name) => ({ name, version: '1', image_digest: `sha256:${sha256(name)}`, date: '2026-01-01', ran: true, runs: [{ id: 'run', command: 'node x', exit_code: 0, raw_output: 'raw/out.txt' }] });
  const isAi = (name) => name.endsWith('AI scan');
  fs.writeFileSync(path.join(audit, 'raw/out.txt'), 'ok\n');
  fs.writeFileSync(path.join(audit, 'raw/tools.json'), JSON.stringify(R1_TOOLS.filter((n) => !isAi(n)).map(tool), null, 1) + '\n');
  fs.mkdirSync(path.join(audit, 'raw/skillspector-ai'));
  fs.writeFileSync(path.join(audit, 'raw/skillspector-ai/record.json'), JSON.stringify({ tool: tool(R1_TOOLS.find(isAi)) }, null, 1) + '\n');
  fs.mkdirSync(path.join(audit, 'raw/trial'));
  fs.writeFileSync(path.join(audit, 'raw/trial/results.json'), JSON.stringify({ image: 'node', claude_version: '1', baseline: { failed: [] }, patches: [{ id: '01', file: '01-remove-line.patch', finding: 'F-001', partial: false, tested: true, trial: 'passed alone and in order' }] }, null, 1) + '\n');
  fs.writeFileSync(path.join(audit, 'data/report.json'), JSON.stringify({
    summary: 'Not safe to use as is.', safe_use: ['Open only trusted projects (F-001).'], install_steps: ['Clone the reviewed commit.'], limitations: ['No full workflow run.'], repeat: ['Run the checker.'],
    patches: [{ file: '01-remove-line.patch', name: 'remove line', closes: ['F-001'], partial: false, size: 1, breakage_risk: 'None known.', verify: 'grep', apply: 'git apply patches/01-remove-line.patch', undo: 'git apply -R patches/01-remove-line.patch', check: 'make test' }],
    incomplete_areas: [],
  }, null, 1) + '\n');
  const opts = { audit, repo, commit };
  writeBuild(audit, build(audit));
  // store the computed grades the way the data files hold them
  const rep = JSON.parse(fs.readFileSync(path.join(audit, 'data/report.json'), 'utf8'));
  rep.grades = build(audit).grades;
  fs.writeFileSync(path.join(audit, 'data/report.json'), JSON.stringify(rep, null, 1) + '\n');
  writeBuild(audit, build(audit));
  return { dir, ...opts };
}
