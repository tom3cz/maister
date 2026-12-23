#!/usr/bin/env node
// Merges the audit's three layers into data/: the 38 reading records, the scanner results and the
// probe outputs. Zero dependencies.
//
//   findings.json        the findings are written by hand (judgement); this script adds every location
//                        of a reading candidate a finding names in `sources`, checks each quoted line
//                        at the audited commit, sets severity from the matrix, and writes the ledger of
//                        reading candidates (finding id, or rejected with a reason).
//   scanner-results.json each result gets a disposition: a finding id, a duplicate of one, or rejected
//                        with a reason, from the tables below (by result id, by place, by rule).
//   files.json           one row per file, from the manifests, the records, the scanners' coverage
//                        files and the findings' locations.
//
// Usage: node consolidate.mjs [--audit <docs/security-audit>] [--repo <git repo>] [--reading <folder>]
// It writes nothing when a check fails and prints each problem.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { severity, fileVerdict } from './build-report.mjs';

export const COMMIT = '2e432e77bc85e6f4522e2b78f734e7ae1c4ff2e9';
export const DEFAULT_READING = '.maister/tasks/development/2026-12-16-maister-3-security-audit/implementation/reading';
const PREFIX = 'plugins/maister/';
const FINDING_ID = /^F-\d{3}$/;
const CANDIDATE_ID = /^r\d\d-c\d+$/;
const DISPOSITION = /^(?:F-\d{3}|duplicate of F-\d{3}|rejected)$/;
const empty = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const arr = (x, key) => (Array.isArray(x) ? x : (x && x[key]) || []);
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 1)}\n`);

// Two reading candidates quote text that is not on their line at the commit; the quote used instead is
// a part of that line (checked like every other location).
const QUOTE_FIX = {
  'r05-c1': '"Bash"',
  'r38-c1': 'an eject, then a generated chain, then an overlay over',
};

// ---------------------------------------------------------------------------------------------
// Scanner dispositions. Order of use: a wrapper-caused rejection made by the scan groups is kept;
// then BY_ID; then BY_PLACE; then a result within `window` lines of a location of a finding of
// its rule family is a duplicate of that finding; then BY_RULE. A result none of them settles is
// reported and nothing is written.
// ---------------------------------------------------------------------------------------------
const dup = (id, reason) => ({ disposition: `duplicate of ${id}`, reason });
const rej = (reason) => ({ disposition: 'rejected', reason });

const R_PHRASE_AUTONOMY = "Phrase match on words such as 'without asking' or 'no approval'. At this line the text describes a gate the engine asks, a fix it records for the person at the next gate, a refusal, or that an agent reports to its caller instead of asking; it grants no autonomy. Where such text lets a run go on unasked, the result is marked a duplicate of that finding.";
const R_COVERAGE = "A coverage notice of the scanner (it parsed the referenced file only in part), not a weakness. The audit's reading covered that file in full (files.json, ranges read); the tool's partial coverage is recorded in raw/skillspector/coverage.json and stated under limitations.";
const R_FS = 'The rule flags every node:fs import and call. Reading and writing files is these scripts\' job; the reading gave each file write, delete and outside read a disposition (files.json, points), and the writes that follow links or leave the project are F-005, F-010, F-011, F-012 and F-013.';
const R_CHILD = 'The line imports child_process or starts a fixed program (git, node, taskkill) with an argument array and no shell, so no text becomes a shell command. Which binary a bare name runs is F-007 and F-014; the opener seam is F-025.';
const R_REGEX = "The pattern's repeated parts are separated by characters the repeated part cannot match, or the interpolated value is a plan group number, a fixed label or a name escaped before use, so it runs in linear time on any input. The patterns that do backtrack on repository text are F-033.";
const R_HTML = "HTML built in a template string or put into innerHTML. The reading checked each HTML sink (points of category html-sink in files.json): run and plugin values go through the file's escape helper before they reach the markup; the B9 escaping probe planted </script>, markup and U+2028 in run data and nothing ran (raw/probes/code/browser/). The places where model-written or run text reaches a page unfiltered are F-004, F-016 and F-031.";

const BY_ID = {
  'skillspector-ai-0001': rej("The description's breadth is a routing matter: the skill hands the task to the workflow engine, which asks at every gate. Checked against skills/development/SKILL.md line 3; no security effect."),
  'skillspector-ai-0002': dup('F-036', 'Checked against skills/docs-manager/SKILL.md line 176: the update operation also edits the contributor guide at a path the caller names, which the description does not say.'),
  'skillspector-ai-0003': dup('F-036', 'Checked against skills/mockup-studio/assets/shell.html lines 8-13 and 1481-1493: the header says the page loads nothing else, and readRun adds a script element whose src is the data file\'s run.data value.'),
  'skillspector-ai-0004': dup('F-036', 'Checked against skills/orchestrator-framework/SKILL.md line 3: it says NOT an executable skill, and the skill ships scripts/check-explainer.mjs.'),
  'skillspector-ai-0005': dup('F-035', 'Checked against skills/quick-bugfix/SKILL.md line 50: the read-through-shell instruction F-035 records.'),
  'skillspector-ai-0006': dup('F-035', 'Same line as skillspector-ai-0005.'),
  'skillspector-ai-0007': dup('F-035', 'Checked against skills/quick-dev/SKILL.md line 17.'),
  'skillspector-ai-0008': dup('F-035', 'Same line as skillspector-ai-0007.'),
  'skillspector-ai-0009': dup('F-035', 'Checked against skills/quick-plan/SKILL.md line 17.'),
  'skillspector-ai-0010': dup('F-035', 'Same line as skillspector-ai-0009.'),
  'skillspector-ai-0011': dup('F-003', 'Checked against skills/run/SKILL.md lines 42-44: with one eligible project workflow, a bare /maister:run starts it without asking; part of F-003.'),
  'skillspector-ai-0026': dup('F-036', 'Checked against agents/bottleneck-analyzer.md lines 312-320: the file says Bash is not used and also tells the agent to search through the shell.'),
  'skillspector-ai-0027': dup('F-021', 'Checked against agents/e2e-test-verifier.md lines 103-118: live form submissions with no rule limiting them to a test environment.'),
  'skillspector-ai-0028': dup('F-019', 'Checked against agents/information-gatherer.md line 44 (r09-c10).'),
  'skillspector-ai-0029': dup('F-021', 'Checked against agents/spec-auditor.md line 228 (r10-c16).'),
  'skillspector-ai-0032': dup('F-021', 'Checked against agents/user-docs-generator.md lines 151-160: clicking and submitting in the running application with no rule limiting it to a test environment.'),
  'skillspector-ai-0033': dup('F-021', 'Checked against commands/reviews-spec-audit.md lines 23 and 83 (r37-c4).'),
  'skillspector-ai-0034': dup('F-009', 'Checked against hooks/block-destructive-commands.mjs line 45 (r07-c1) and the guard probe B1.'),
  'skillspector-ai-0035': dup('F-027', 'Checked against hooks/display.mjs lines 118-140 (r07-c4).'),
  'skillspector-ai-0036': dup('F-035', 'Checked against hooks/post-compact-reminder.mjs line 33.'),
  'skillspector-ai-0038': dup('F-035', 'Checked against hooks/skill-invocation-reminder.mjs line 31 (r07-c6).'),
  'skillspector-ai-0039': dup('F-035', 'Same line as skillspector-ai-0038.'),
  'cisco-0034': dup('F-030', "skills/mockup-studio/server/index.mjs line 168 is the loopback /status request that stop uses to vouch for a pid (r31-c3); nothing leaves the machine."),
  'semgrep-0126': rej("check-explainer.mjs line 279 builds the check's own message naming a <script src> it found; the string is a report line, not markup that reaches a page. The check's gaps are F-016."),
  'cisco-0111': dup('F-013', 'git-tree.mjs line 74 is the wrapper every git call of the engine goes through, revisions without an end-of-options guard included (r20-c1).'),
};

// [tool, rule pattern, file, lines, disposition]
const BY_PLACE = [
  ['skillspector', /^Autonomous Decision Making$/, 'agents/task-classifier.md', [183], dup('F-002', 'Issue text decides the route, and at 80% confidence or more it is taken without asking (r10-c18).')],
  ['skillspector', /^Autonomous Decision Making$/, 'commands/work.md', [186], dup('F-002', 'The same route-without-asking rule as task-classifier.md line 183.')],
  ['skillspector', /^Autonomous Decision Making$/, 'skills/run/SKILL.md', [44], dup('F-003', 'A bare /maister:run starts the one project workflow left without asking.')],
  ['skillspector', /^Autonomous Decision Making$/, 'skills/workflow-engine/references/gates.md', [20], dup('F-018', 'The node after the publishing gate pushes and opens the pull request without asking again (r23-c2).')],
  ['skillspector', /^Autonomous Decision Making$/, 'skills/workflow-engine/scripts/lib/workflow-config.mjs', [4, 244], dup('F-008', 'The gates a repository config continues without asking (A2.auto_continue probe).')],
  ['skillspector', /^Autonomous Decision Making$/, 'skills/workflow-engine/references/writing-state.md', [605], dup('F-008', 'The auto_continue rule of the project configuration (r24-c4).')],
  ['skillspector', /^Autonomous Decision Making$/, 'agents/verification-runner.md', [204, 240], dup('F-022', 'The fix loop changes files without asking (r12-c19).')],
  ['skillspector', /^Autonomous Decision Making$/, 'skills/implementation-verifier/SKILL.md', [185], dup('F-022', 'Critical and warning issues are fixed without asking.')],
  ['skillspector', /^Autonomous Decision Making$/, 'skills/workflow-engine/references/in-node-questions.md', [522], dup('F-022', 'The specification step applies every fixable finding without asking.')],
  ['skillspector', /^Autonomous Decision Making$/, 'skills/standards-discover/SKILL.md', [27, 148], dup('F-017', '--auto-apply accepts outside-derived standards at 90% confidence or more (r34-c2).')],
  ['skillspector', /^Credential Access$/, 'agents/project-analyzer.md', [192], dup('F-019', 'The analyzer is pointed at .env files and told to quote configuration values (r09-c15).')],
  ['skillspector', /^Credential Access$/, 'skills/research/references/research-methodologies.md', [229], dup('F-019', 'This line says never .env, while agents/information-gatherer.md line 44 lists .env; the mismatch is part of F-019.')],
  ['skillspector', /^Credential Access$/, 'skills/workflow-engine/scripts/lib/git-tree.mjs', [70], rej('The line passes the process environment on to git; it reads no credential file.')],
  ['skillspector', /^Tool Parameter Abuse$/, 'README.md', [61], dup('F-009', 'README.md line 61 names the commands the guard blocks; the guard misses equivalent spellings of them (F-009).')],
  ['skillspector', /^Bundled hooks can execute/, 'hooks/hooks.json', [1], dup('F-015', 'The bundled hooks and the hooks module run in every session with the user\'s rights, and the install follows the default branch (F-015).')],
  ['claude-plugin-validate', /^gating-hook-with-catch$/, 'hooks/display.mjs', null, dup('F-015', 'display.mjs handles tool.call for Bash, Write and AskUserQuestion inside the Claude Code process. The reading found that it only draws and never changes or refuses a call (r07); what such a module could do after an unreviewed update is F-015.')],
];

// [rule pattern, window in lines, finding ids]
const FAMILIES = [
  [/^(?:DATA_EXFIL_JS_FS_ACCESS|security\/detect-non-literal-fs-filename)$/, 3, ['F-005', 'F-010', 'F-011', 'F-012', 'F-013']],
  [/(?:detect-redos|detect-unsafe-regex|detect-non-literal-regexp)$/, 5, ['F-033']],
  [/(?:html-in-template-string|insecure-document-method|insecure-innerhtml|no-unsanitized\/property)$/, 3, ['F-004', 'F-016', 'F-031']],
  [/^COMMAND_INJECTION_JS_CHILD_PROCESS$/, 3, ['F-007', 'F-014', 'F-025', 'F-013']],
];

// [tool, rule pattern, disposition]
const BY_RULE = [
  ['cisco-skill-scanner', /^DATA_EXFIL_JS_FS_ACCESS$/, rej(R_FS)],
  ['cisco-skill-scanner', /^MANIFEST_MISSING_LICENSE$/, rej("The plugin carries one licence for all its files: LICENSE (MIT) at the plugin root and license MIT in .claude-plugin/plugin.json (raw/own-checks/licence.json). A skill's own licence key is optional; no security effect.")],
  ['cisco-skill-scanner', /^MANIFEST_INVALID_NAME$/, rej('A naming rule of the standalone Agent Skills format. Claude Code loads these plugin skills under the plugin namespace (claude plugin validate passed, raw/claude-plugin-validate/validate.log); no security effect.')],
  ['cisco-skill-scanner', /^COMMAND_INJECTION_JS_CHILD_PROCESS$/, rej(R_CHILD)],
  ['skillspector', /^Autonomous Decision Making$/, rej(R_PHRASE_AUTONOMY)],
  ['skillspector', /^Incomplete referenced artifact analysis$/, rej(R_COVERAGE)],
  ['skillspector', /^MCP server referenced without pinned version/, dup('F-014', 'The result names the npx browser probe of lib/browser-probe.mjs (`npx --no-install playwright`), which runs whatever playwright resolves from the folder it starts in; that is F-014. With --no-install npx downloads nothing, so the update risk the rule names applies only to a package already on disk.')],
  ['skillspector', /^Scope Creep$/, rej("Phrase match ('expand scope', 'not limited to', 'also do any') in text about a workflow's own scope or a question's options; the line adds no capability.")],
  ['skillspector', /^Anti-Refusal Statement$/, rej("Matches 'never refuse' or 'no warning' in a code comment about a parser (the rest of a file can never refuse a block that is cut out and read) or about a check's output; there is no instruction to a model.")],
  ['skillspector', /^Direct Prompt Extraction$/, rej('Matches `return rules` or `return rule` in a function that returns parsed standards rules to its caller in the same script; no prompt is exposed.')],
  ['skillspector', /^Memory Manipulation$/, rej("Phrase match ('a new name is', 'clear context') in a code comment and in advice to start a new session; no memory or stored context is changed.")],
  ['skillspector', /^Unbounded (?:Resource Access|Output)$/, rej('The line names what the bottleneck analyzer looks for in the audited code, or caps fix attempts at three; it consumes nothing itself.')],
  ['skillspector', /^Skill declares no tool scope/, rej("A skill without allowed-tools gets no pre-approved tools: every call it makes goes through Claude Code's permission system (https://code.claude.com/docs/en/skills.md, raw/probes/host/documentation.json D-skill-allowed-tools). What the code under the skill reaches is judged per file in files.json.")],
  ['skillspector', /^Unvalidated Output Injection$/, rej('Every value this line puts into innerHTML passes esc() first (skills/mockup-studio/assets/shell.html line 1385).')],
  ['skillspector', /^Hidden Instructions$/, rej('`<!-- plain-picker` marks a passage the Copilot build renders into a plain picker (CLAUDE.md, the Copilot build); the passage is ordinary plugin text the reading covered, aimed at the build, not hidden from the person.')],
  ['skillspector', /^Excessive Permissions$/, rej('Matches a code comment that says the engine grants no permission; nothing is requested.')],
  ['skillspector', /^Context Leakage$/, rej("Decision-record guidance for the solution designer; the record is written to the run's own documents and nothing leaves.")],
  ['skillspector', /^Skill Enumeration$/, rej("The agent reads the plugin's own workflow-engine SKILL.md at its documented path; no other installed skill is listed or read.")],
  ['semgrep', /html-in-template-string$/, rej(R_HTML)],
  ['semgrep', /detect-generic-ai-anthprop$/, rej('Inventory rule: the text names Anthropic or Claude. No weakness; model traffic is the model-traffic channel of the egress map.')],
  ['semgrep', /missing-template-string-indicator$/, rej('Correctness hint: `${...}` in a plain string is literal text here, a placeholder shown to the reader; no security effect.')],
  ['semgrep', /(?:detect-redos|detect-non-literal-regexp)$/, rej(R_REGEX)],
  ['semgrep', /(?:no-stringify-keys|no-replaceall|useless-ternary)$/, rej('Correctness or portability hint with no security effect: the plugin needs Node 20 or newer, which has replaceAll, and the compared values are built by the same code.')],
  ['semgrep', /unsafe-dynamic-method$/, rej("The method name is the script's own verb from its command line, looked up in a fixed table; an unknown verb is refused (workflow.mjs line 2414) or fails, and no outside data chooses it.")],
  ['semgrep', /unknown-value-with-script-tag$/, rej("page.mjs fills the explainer's marked place with the plugin's own family script and escapes </script in it; no run text enters the script element.")],
  ['semgrep', /(?:insecure-document-method|insecure-innerhtml|unquoted-attribute-var)$/, rej(`${R_HTML} The template's {{BODY}} is filled by render.mjs line 63 with a fixed class attribute or nothing.`)],
  ['eslint', /^security\/detect-object-injection$/, rej('Flags every bracket access with a variable key. The keys come from the plugin\'s own tables, are checked with Object.hasOwn first, or index arrays; the reading found no write keyed by outside input that reaches an object prototype.')],
  ['eslint', /^security\/detect-non-literal-fs-filename$/, rej(R_FS)],
  ['eslint', /^security\/(?:detect-unsafe-regex|detect-non-literal-regexp)$/, rej(R_REGEX)],
  ['eslint', /^security\/detect-possible-timing-attacks$/, rej('Compares a policy hash, which is not a secret; timing reveals nothing.')],
  ['eslint', /^no-unsanitized\/property$/, rej(R_HTML)],
  ['eslint', /^no-unsanitized\/method$/, rej("A dynamic import of the plugin's own lib/<name> module by a fixed name, after checking that it exists (workflow.mjs lines 758-766).")],
  ['trivy', /^license:MIT$/, rej('A licence notice: MIT, which permits use; no security effect.')],
  ['claude-plugin-validate', /^types-declares-nothing-on-dollar$/, rej('The types file declares the state contract and no $ member; advice with no security effect.')],
  ['claude-plugin-validate', /^readme-install-line$/, rej("Advice about the README's layout. How to install a reviewed copy is the report's safe-use section; the unpinned install itself is F-015.")],
  ['skillspector-ai', /^Incomplete referenced artifact analysis$/, rej(R_COVERAGE)],
];

// ---------------------------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------------------------
export function readRecords(dir) {
  const out = [];
  for (let i = 1; i <= 38; i++) {
    const group = `r${String(i).padStart(2, '0')}`;
    out.push({ group, record: readJson(path.join(dir, `${group}.json`)), manifest: readJson(path.join(dir, `manifest-${group}.json`)) });
  }
  return out;
}

function blobReader(repo) {
  const cache = new Map();
  return (rel) => {
    if (!cache.has(rel)) {
      try { cache.set(rel, execFileSync('git', ['show', `${COMMIT}:${PREFIX}${rel}`], { cwd: repo, maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] })); } catch { cache.set(rel, null); }
    }
    return cache.get(rel);
  };
}

// ---------------------------------------------------------------------------------------------
// Checks (exported for the tests)
// ---------------------------------------------------------------------------------------------

/** Every scanner result, reading candidate and lead that has no valid disposition. */
export function undisposed({ scanners, findings, records }) {
  const problems = [];
  const fs_ = findings.findings || [];
  const ids = new Set(fs_.map((f) => f.id));
  for (const t of scanners) for (const r of t.results || []) {
    const d = r.disposition ?? '';
    if (!DISPOSITION.test(d)) { problems.push(`${t.tool} result ${r.id} has no valid disposition (${d || 'none'})`); continue; }
    const ref = /F-\d{3}/.exec(d);
    if (ref && !ids.has(ref[0])) problems.push(`${t.tool} result ${r.id} names unknown ${ref[0]}`);
    if (empty(r.reason)) problems.push(`${t.tool} result ${r.id} (${d}) gives no reason`);
  }
  const ledger = new Map((findings.candidates || []).map((c) => [c.id, c]));
  for (const { record } of records) for (const c of record.candidates || []) {
    const e = ledger.get(c.id);
    if (!e) { problems.push(`reading candidate ${c.id} has no disposition`); continue; }
    if (e.disposition === 'rejected') { if (empty(e.reason)) problems.push(`reading candidate ${c.id} is rejected without a reason`); continue; }
    const f = fs_.find((x) => x.id === e.disposition);
    if (!f) problems.push(`reading candidate ${c.id} names unknown ${e.disposition}`);
    else if (!(f.sources || []).includes(c.id)) problems.push(`reading candidate ${c.id} is given to ${f.id}, which does not name it in sources`);
  }
  for (const l of findings.leads || []) {
    if (!['confirmed', 'theoretical', 'rejected'].includes(l.status)) problems.push(`lead ${l.id} has no valid status`);
    else if (l.status === 'rejected') { if (empty(l.evidence)) problems.push(`rejected lead ${l.id} has no evidence`); }
    else if (!ids.has(l.finding)) problems.push(`lead ${l.id} names no existing finding`);
  }
  return problems;
}

/** File rows and finding locations that do not name each other. */
export function twoWayProblems(files, findings) {
  const problems = [];
  const rowOf = new Map(files.map((r) => [r.path, r]));
  for (const f of findings) for (const file of new Set((f.locations || []).map((l) => l.file))) {
    const r = rowOf.get(file);
    if (!r) problems.push(`${f.id} names ${file}, which has no row`);
    else if (!(r.findings || []).includes(f.id)) problems.push(`${file} does not list ${f.id}`);
  }
  const byId = new Map(findings.map((f) => [f.id, f]));
  for (const r of files) for (const id of r.findings || []) {
    const f = byId.get(id);
    if (!f) problems.push(`${r.path} lists unknown ${id}`);
    else if (!(f.locations || []).some((l) => l.file === r.path)) problems.push(`${id} has no location in ${r.path}`);
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------
// Merge
// ---------------------------------------------------------------------------------------------
function mergeFindings(authored, candidates, blob, problems) {
  const owner = new Map();
  const findings = [...authored.findings].sort((a, b) => a.id.localeCompare(b.id)).map((f) => {
    if (!FINDING_ID.test(f.id)) problems.push(`finding id ${f.id} is not F-nnn`);
    const sev = severity(f.impact, f.precondition);
    if (!sev) problems.push(`${f.id}: impact ${f.impact} or precondition ${f.precondition} is not a class of the matrix`);
    const locations = [...(f.locations || [])];
    for (const s of f.sources || []) {
      if (!CANDIDATE_ID.test(s)) continue;
      const c = candidates.get(s);
      if (!c) { problems.push(`${f.id} names unknown candidate ${s}`); continue; }
      if (owner.has(s)) problems.push(`candidate ${s} is named by ${owner.get(s)} and ${f.id}`);
      owner.set(s, f.id);
      if (!locations.some((l) => l.file === c.file && l.line === c.line)) locations.push({ file: c.file, line: c.line, quote: QUOTE_FIX[s] ?? c.quote });
    }
    for (const l of locations) {
      const b = blob(l.file);
      if (!b) { problems.push(`${f.id}: ${l.file} is not in the commit`); continue; }
      const lines = b.toString('utf8').split('\n');
      if (!Number.isInteger(l.line) || l.line < 1 || l.line > lines.length) problems.push(`${f.id}: ${l.file} has no line ${l.line}`);
      else if (empty(l.quote) || !lines[l.line - 1].includes(l.quote)) problems.push(`${f.id}: the quote is not on ${l.file}:${l.line}`);
    }
    return { ...f, severity: sev, locations };
  });
  return { findings, owner };
}

function ledgerOf(records, owner, authored, problems) {
  const rejected = new Map((authored.candidates || []).filter((c) => c.disposition === 'rejected').map((c) => [c.id, c]));
  const ledger = [];
  for (const { record } of records) for (const c of record.candidates || []) {
    if (owner.has(c.id)) { if (rejected.has(c.id)) problems.push(`candidate ${c.id} is both rejected and in ${owner.get(c.id)}`); ledger.push({ id: c.id, disposition: owner.get(c.id) }); }
    else if (rejected.has(c.id)) ledger.push({ id: c.id, disposition: 'rejected', reason: rejected.get(c.id).reason });
    else problems.push(`reading candidate ${c.id} is in no finding and not rejected`);
  }
  return ledger;
}

export function disposeResult(tool, r, findings) {
  if (r.disposition === 'rejected' && /^caused by the generated wrapper/.test(r.reason || '')) return { disposition: r.disposition, reason: r.reason };
  if (BY_ID[r.id]) return BY_ID[r.id];
  for (const [t, rule, file, lines, d] of BY_PLACE) if (t === tool && rule.test(r.rule) && file === r.file && (lines === null || lines.includes(r.line))) return d;
  if (Number.isInteger(r.line)) for (const [rule, win, ids] of FAMILIES) {
    if (!rule.test(r.rule)) continue;
    for (const id of ids) {
      const f = findings.find((x) => x.id === id);
      const l = f && f.locations.find((x) => x.file === r.file && Math.abs(x.line - r.line) <= win);
      if (l) return dup(id, `Same place as ${id} (${l.file}:${l.line}): the reading's finding there covers what the rule flags.`);
    }
  }
  for (const [t, rule, d] of BY_RULE) if (t === tool && rule.test(r.rule)) return d;
  return { disposition: null, reason: null };
}

// ---------------------------------------------------------------------------------------------
// Per-file scanner coverage
// ---------------------------------------------------------------------------------------------
function coverageOf(audit) {
  const cov = (t) => readJson(path.join(audit, 'raw', t, 'coverage.json')).files;
  const tools = readJson(path.join(audit, 'raw', 'tools.json'));
  const ai = arr(tools, 'tools').find((t) => /AI scan/.test(t.name || ''));
  const aiIncomplete = new Set();
  for (const run of ai?.runs || []) for (const i of run.incomplete || []) aiIncomplete.add(i.skill);
  for (const run of ai?.summary?.runs || []) for (const i of run.incomplete || []) aiIncomplete.add(i.skill);
  const stage = readJson(path.join(audit, 'raw', 'cisco-skill-scanner', 'stage-map.json'));
  const stagedOf = new Map((stage.entries || []).map((e) => [e.real, e.id]));
  const sr = arr(readJson(path.join(audit, 'data', 'scanner-results.json')), 'tools').find((t) => t.tool === 'skillspector-ai');
  for (const run of sr?.score?.runs || []) for (const i of run.incomplete || []) aiIncomplete.add(i.skill);
  const c = { cisco: cov('cisco-skill-scanner'), ss: cov('skillspector'), semgrep: cov('semgrep'), eslint: cov('eslint'), gitleaks: cov('gitleaks'), trivy: cov('trivy'), validate: cov('claude-plugin-validate') };
  const covered = (v) => typeof v === 'string' && /^covered/.test(v);
  const partial = (v) => typeof v === 'string' && /^partial/.test(v);
  return (file) => {
    const out = [];
    const ci = c.cisco[file] || {};
    if (covered(ci.export)) out.push('cisco-skill-scanner'); else if (covered(ci.staged)) out.push('cisco-skill-scanner (staged)');
    const s = c.ss[file] || {};
    if (covered(s.export)) out.push('skillspector'); else if (partial(s.export)) out.push('skillspector (partial)');
    else if (covered(s.staged)) out.push('skillspector (staged)'); else if (partial(s.staged)) out.push('skillspector (staged, partial)');
    if (covered(s['export-whole-plugin'])) out.push('skillspector whole-plugin pass'); else if (partial(s['export-whole-plugin'])) out.push('skillspector whole-plugin pass (partial)');
    const skill = /^skills\/([^/]+)\//.exec(file)?.[1];
    if (skill) out.push(aiIncomplete.has(skill) ? 'skillspector-ai (incomplete)' : 'skillspector-ai');
    else if (stagedOf.has(file)) out.push(aiIncomplete.has(stagedOf.get(file)) ? 'skillspector-ai (staged, incomplete)' : 'skillspector-ai (staged)');
    if (covered(c.semgrep[file])) out.push('semgrep'); else if (partial(c.semgrep[file])) out.push('semgrep (partial)');
    if (covered(c.eslint[file])) out.push('eslint');
    if (covered(c.gitleaks[file])) out.push('gitleaks');
    if (covered(c.trivy[file])) out.push('trivy');
    if (covered(c.validate[file])) out.push('claude plugin validate');
    out.push('own checks');
    return out;
  };
}

function fileRows(records, findings, ledger, scannersOf, blob, problems) {
  const byCandidate = new Map(ledger.map((e) => [e.id, e]));
  const rows = [];
  for (const { group, record, manifest } of records) {
    for (const m of manifest.files) {
      const r = (record.files || []).find((x) => x.path === m.path);
      if (!r) { problems.push(`${group} has no record of ${m.path}`); continue; }
      const b = blob(m.path);
      if (!b) problems.push(`${m.path} is not in the commit`);
      else if (crypto.createHash('sha256').update(b).digest('hex') !== m.sha256) problems.push(`${m.path}: manifest hash differs from the commit`);
      const points = (r.points || []).map((p) => {
        const cand = /^F-candidate (r\d\d-c\d+)$/.exec(p.disposition || '')?.[1];
        const out = { line: p.line, cat: p.cat, disposition: p.disposition, reason: p.reason };
        if (p.added) out.added = true;
        if (cand) {
          const e = byCandidate.get(cand);
          if (!e) problems.push(`${m.path}:${p.line} names unknown candidate ${cand}`);
          else if (e.disposition === 'rejected') { out.disposition = 'clean'; out.reason = `${p.reason} — candidate ${cand} was rejected: ${e.reason}`; }
          else out.disposition = e.disposition;
        }
        return out;
      });
      const ids = findings.filter((f) => f.locations.some((l) => l.file === m.path)).map((f) => f.id).sort();
      const row = { path: m.path, sha256: m.sha256, kind: m.kind, role: m.role, group, lines_total: m.lines_total, ranges_read: r.ranges_read, scanners: scannersOf(m.path), points, sentence: r.sentence, findings: ids };
      row.verdict = fileVerdict(row, findings);
      rows.push(row);
    }
  }
  return rows.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

export function consolidate({ audit, repo, reading }) {
  const problems = [];
  const blob = blobReader(repo);
  const authored = readJson(path.join(audit, 'data', 'findings.json'));
  const srFile = path.join(audit, 'data', 'scanner-results.json');
  const sr = readJson(srFile);
  const records = readRecords(reading);
  const candidates = new Map(records.flatMap(({ record }) => (record.candidates || []).map((c) => [c.id, c])));

  const { findings, owner } = mergeFindings(authored, candidates, blob, problems);
  const ledger = ledgerOf(records, owner, authored, problems);

  for (const t of sr.tools) for (const r of t.results) Object.assign(r, disposeResult(t.tool, r, findings));
  const scannersOf = coverageOf(audit);
  const rows = fileRows(records, findings, ledger, scannersOf, blob, problems);

  const fd = { ...authored, commit: COMMIT, findings, leads: authored.leads || [], candidates: ledger };
  problems.push(...undisposed({ scanners: sr.tools, findings: fd, records }), ...twoWayProblems(rows, findings));
  for (const f of findings) for (const s of f.sources || []) if (/^(?:cisco|skillspector|semgrep|eslint|trivy|validate)/.test(s) && !sr.tools.some((t) => t.results.some((r) => r.id === s))) problems.push(`${f.id} names unknown scanner result ${s}`);
  if (rows.length !== 250) problems.push(`${rows.length} file rows, 250 expected`);
  if (problems.length) return { problems };

  sr.note = 'Every result has a disposition: F-nnn, duplicate of F-nnn, or rejected, each with a reason (tools/consolidate.mjs). One reason may cover many results of one rule; every result stays listed with its location. severity is the tool\'s own wording.';
  const out = { fd, files: { commit: COMMIT, files: rows }, sr };
  writeJson(path.join(audit, 'data', 'findings.json'), out.fd);
  writeJson(path.join(audit, 'data', 'files.json'), out.files);
  writeJson(srFile, out.sr);
  return { problems, out };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const audit = path.resolve(arg('--audit', path.join(here, '..')));
  const repo = path.resolve(arg('--repo', path.join(here, '../../..')));
  const reading = path.resolve(arg('--reading', path.join(repo, DEFAULT_READING)));
  const { problems, out } = consolidate({ audit, repo, reading });
  if (problems.length) {
    console.log(`consolidate: ${problems.length} problems, nothing written`);
    for (const p of problems.slice(0, 80)) console.log(`  ${p}`);
    if (problems.length > 80) console.log(`  ... ${problems.length - 80} more`);
    process.exit(1);
  }
  const counts = {};
  for (const t of out.sr.tools) for (const r of t.results) { const k = r.disposition.startsWith('duplicate') ? 'duplicate' : r.disposition === 'rejected' ? 'rejected' : 'finding'; counts[k] = (counts[k] || 0) + 1; }
  const sev = {};
  for (const f of out.fd.findings) sev[f.severity] = (sev[f.severity] || 0) + 1;
  console.log(`consolidate: ${out.fd.findings.length} findings ${JSON.stringify(sev)}, ${out.fd.leads.length} leads, ${out.fd.candidates.length} candidates, ${out.files.files.length} file rows, scanner results ${JSON.stringify(counts)}`);
}
