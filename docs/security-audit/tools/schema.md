# Data file schema

All data files are JSON, UTF-8, two-space or one-space indented, one trailing newline. All paths inside a file are relative to `plugins/maister` at commit `2e432e7` unless a field says "absolute". Home folder paths are written as `~`. Secret values are never stored.

## data/findings.json

```
{ "commit": "2e432e7...", "findings": [Finding], "leads": [Lead], "egress": [Channel] }
```

### Finding
| Field | Type | Meaning |
|---|---|---|
| id | string | `F-001` onwards |
| title | string | short title |
| type | string | plain type name |
| cwe | string or null | CWE id, where code is concerned |
| owasp_llm | string or null | OWASP Top 10 for LLM Applications category, where AI behaviour is concerned |
| area | string | one of the seven areas of the spec's grading section |
| impact | "I1" to "I4" | impact class |
| precondition | "P0" to "P2" | precondition class |
| severity | "Critical", "High", "Medium", "Low", "Info" | from the severity matrix |
| severity_reason | string | the reason in words |
| inherited | boolean | weakness plain Claude Code has without the plugin |
| status | "confirmed", "theoretical", "rejected" | theoretical names the unshown step in `evidence` |
| evidence_kind | "probe", "reading", "documentation", "scanner" | |
| locations | [{ file, line, quote }] | a finding about something missing cites where the control would go |
| attack_precondition | string | |
| evidence | string | |
| explanation | string | plain language |
| fix | string | |
| fix_class | "simple", "behaviour-changing" | |
| patch | string or null | patch file name |
| breakage_risk | string | |
| verify | string | how to repeat the check |
| sources | [string] | scanner result ids, reading ids `rNN-cK`, probe ids that led here |

### Lead (lead ledger)
`{ id: "A1".."A12" | "B1".."B12" | new id, text, status: "confirmed" | "theoretical" | "rejected", finding: "F-nnn" or null, evidence: string }`. A rejected lead carries its evidence.

### Channel (egress)
`{ id, name, trigger, leaves, to, file, line, prompt_shows: boolean, block: string, findings: [id] }`; also `urls`: each inventory URL with `class`: "contacted", "documentation only" or "inert".

## data/files.json
One row per file of `git ls-files plugins/maister` at 2e432e7 (250), no grouped row:
`{ path, sha256, kind, role: "executes" | "instructs", group: "rNN", lines_total, ranges_read: [[from, to]], scanners: [string] (with "staged" where it applies), points: [{ line, cat, disposition: "F-nnn" | "clean", reason }], sentence, verdict: highest open severity or "no finding", findings: [id] }`. No two sentences are identical.

## data/scanner-results.json
`{ tool, version, results: [{ id, rule, file, line, message, disposition: "F-nnn" | "duplicate of F-nnn" | "rejected", reason, staged: boolean }] }`. One reason may cover many results of one rule; each result stays listed with its location. Each tool also has `score` and a note on what the score does not see.

## data/reading-groups.json
`{ commit, limits: { bytes: 150000, lines: 3000, solo_bytes: 100000, section_lines: 1500 }, groups: [{ id: "r01".."r38", title, bytes, lines, files: [path] }] }`. Every file is in exactly one group; a file over `solo_bytes` is alone in its group and is read in sections of `section_lines`.

## data/report.json
Narrative text: `{ summary, grades: { now, after_patches, after_behaviour_changes (untested prediction) }, safe_use, install_steps, limitations, repeat }`; each grade holds overall and per area: letter, counts by severity, theoretical count, "incomplete" flag.

## raw/tools.json
Per tool: `{ name, publisher, repository, version, image_digest, origin_confirmed (page and date), advisory_check, signature_check, command, exit_code, date, raw_output: path, covered_files, skipped: [{ file, reason }], ran: boolean, reason_if_not }`.

## Reading record: implementation/reading/rNN.json
Written by the reader of group rNN, and only that file. A manifest `manifest-rNN.json` (one entry per file: path, absolute export path, sha256, bytes, lines_total, kind, role, points, optional `read_in_sections_of`, `long_lines`, `wrapped`) is its input.
```
{ group, files: [{ path, ranges_read: [[from, to]], points: [{ id, line, cat, disposition: "F-candidate rNN-cK" | "clean", reason }],
  sentence, verdict, candidates: [rNN-cK] }],
  candidates: [{ id: "rNN-cK", title, file, line, quote, type, impact, precondition, severity, evidence, fix, verify }] }
```
Ranges read cover every line of every file; every point of the manifest has a disposition; weaknesses the list missed are added as points with `"added": true`.
