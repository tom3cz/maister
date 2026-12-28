# Security audit of the Maister plugin

Commit audited: `2e432e77bc85e6f4522e2b78f734e7ae1c4ff2e9`. Generated from `data/`; do not edit by hand.

## Verdict

Verdict: grade D. Do not use the Maister 3.1.0 plugin as it is on a repository you do not trust. The audit read all 250 plugin files at commit 2e432e7 and found 36 issues: 7 High, 18 Medium, 9 Low and 2 Info, none Critical. No malware, no secret and no code that sends your files to an unexpected server was found; the problems are that the plugin gives text from outside (a cloned repository, a web page, a task description) too much power over the model and the engine, and that its safety checks are easy to get around. The worst cases: every agent holds every tool of the session (F-001); a cloned repository can replace built-in workflows, their step text or skills (F-003); verification runs commands the cloned project defines (F-006); mockup pages the model writes run in your browser with no content security policy (F-004); and one link planted in a repository can make the profile write put text into any file (F-005). Twenty-seven of the 36 findings are theoretical: the reading shows the path, but the last step (a model following planted text, a Windows host, a signed-in browser) was not shown. Eight tested patches ship with this report: five close a finding each (F-005, F-007, F-011, F-027, F-036) and three only reduce risk and close nothing. The grade after the tested patches is still D, because 5 High findings remain; they need behaviour-changing fixes that are described but not shipped. Safe use: open only repositories you trust with the plugin enabled, treat every repository you open as code you choose to run, and install from a reviewed copy at a fixed commit (see the install steps). The scanner results are under Scanner results: SkillSpector scores the plugin 100 of 100 (critical, do not install) because one critical result sets the maximum and the score does not show how many files are affected; Cisco skill-scanner, semgrep and eslint report counts only; gitleaks and trivy found no secret and no vulnerable package. A scanner score and this grade measure different things and are not comparable. Findings about code paths a real session reaches rest on reading and container probes, not on a live interactive run. The copy installed under ~/.claude/plugins/cache/maister-plugins/maister/3.1.0 matches 2e432e7 file for file: 250 of 250 files are identical, plus one runtime lock entry (.in_use) that the commit does not hold (raw/installed-copy.txt).

## Grades

Open findings are confirmed and theoretical ones, inherited ones included; Info does not count. The overall grade applies the same table to all open findings together. An area marked incomplete had a planned check that did not all run; the limitations name it.

| Area | Now | After the tested patches | After behaviour-changing fixes too (untested prediction) |
|---|---|---|---|
| overall | D (incomplete) — 0C/7H/18M/9L, 27 theoretical | D (incomplete) — 0C/5H/17M/8L, 23 theoretical | B (incomplete) — 0C/0H/1M/3L, 3 theoretical |
| hooks and command guard | B (incomplete) — 0C/0H/1M/2L, 2 theoretical | B (incomplete) — 0C/0H/1M/1L, 1 theoretical | A (incomplete) — 0C/0H/0M/0L, 0 theoretical |
| instructions and agent permissions | D (incomplete) — 0C/3H/2M/1L, 5 theoretical | D (incomplete) — 0C/3H/2M/1L, 5 theoretical | A (incomplete) — 0C/0H/0M/0L, 0 theoretical |
| workflow engine and shared code | C (incomplete) — 0C/1H/4M/2L, 6 theoretical | C (incomplete) — 0C/1H/4M/2L, 6 theoretical | B (incomplete) — 0C/0H/1M/1L, 2 theoretical |
| mockup server and browser pages | C (incomplete) — 0C/1H/2M/3L, 4 theoretical | C (incomplete) — 0C/1H/1M/3L, 3 theoretical | A (incomplete) — 0C/0H/0M/2L, 1 theoretical |
| files written into projects | C — 0C/1H/4M/1L, 4 theoretical | C — 0C/0H/4M/1L, 3 theoretical | A — 0C/0H/0M/0L, 0 theoretical |
| data leaving the machine | C — 0C/0H/3M/0L, 3 theoretical | C — 0C/0H/3M/0L, 3 theoretical | A — 0C/0H/0M/0L, 0 theoretical |
| installation and supply chain | C (incomplete) — 0C/1H/2M/0L, 3 theoretical | B (incomplete) — 0C/0H/2M/0L, 2 theoretical | A (incomplete) — 0C/0H/0M/0L, 0 theoretical |

### Scanner results

| Tool | Version | Own score | What the score does not see | Results |
|---|---|---|---|---|
| cisco-skill-scanner | 2.3.3 | export: 220; staged: 71 | Cisco counts findings by severity and marks a skill safe when it has none above its threshold; the counts see only files inside a skill folder on the as-is pass, report any file read or child-process use by pattern, and do not tell a harmless local read from an exfiltration. The behavioural analyzer ran (analyzers_used lists it) and returned no result of its own in this version: every result comes from the static analyzer. | 291 |
| skillspector | 2.14.0 | export: 100; staged: 100; export-whole-plugin: 100 | SkillSpector scores each skill 0 to 100 from its findings and takes the highest score as the whole plugin's; one critical finding sets the maximum, so the score does not show how many files or how much code is affected. Its own coverage figure counts files it inspected fully, and partial inspection (parser limits on long expressions) lowers it without a finding. Run without the AI scan (--no-llm): the static checks only. | 286 |
| semgrep | 1.190.0 | results: 525; by_severity: INFO 284, WARNING 238, ERROR 3; rules: 714; files_scanned: 250; files_skipped: 0; parse_errors: 1 | Semgrep gives no score; the counts are its own severities. Most of the results are pattern matches (a template string with HTML, the word "anthropic" in the generic AI rules, regular expressions built from variables) and say nothing about whether a path is reachable. The rule set is the JavaScript, TypeScript, Bash, generic, YAML, JSON, HTML and AI directories of the pinned rules commit; Python, Go and other language rules were not run because the plugin holds none of those languages. | 525 |
| eslint | 10.17.0 | files_linted: 105; errors: 2; warnings: 1471; fatal_parse_errors: 0 | ESLint has no score. Its security plugin flags code shapes (object[key] access, a path built from a variable, a regular expression that may backtrack) not exploits; object-injection alone is about two thirds of the results. It lints JavaScript files only: the TypeScript declaration file, the HTML pages, and the markdown instructions are outside it. Inline disable comments, ignore files and config found in the plugin were not honoured (--no-inline-config, --no-ignore, --no-config-lookup). | 1473 |
| gitleaks | v8.30.1 | leaks: 0; bytes_scanned: 4884949; bytes_in_export: 4884949 | Gitleaks reports secrets by pattern and entropy, run with the default rules and redaction on; no result means no match of its rules, not that no secret exists. It names no per-file list: coverage is taken from its own byte count (4,884,949 bytes), which equals the size of all 250 files. | 0 |
| trivy | 0.77.0 | counts: licenses 1; packages_found: 0; db_updated_at: 2026-12-20T07:12:13Z; db_downloaded_at: 2026-12-20T12:13:46Z; files_secret_scanned: 128; files_not_secret_scanned: 122 | Trivy found no package manifest or lock file in the plugin, so its vulnerability scan had nothing to match; the one result is the licence of the LICENSE file. The secret scanner skips markdown, 122 of the 250 files; gitleaks covers those. The misconfiguration checks fell back to the bundled set (the download step does not fetch the check bundle). The vulnerability database is the one downloaded on 2026-12-20. | 1 |
| claude-plugin-validate | Claude Code 2.1.357 | verdict: passed; plugin_directory_warnings: 1; results: 5 | A pass means the manifest, the hooks file, the hooks module and the skill, agent and command frontmatter parse; it says nothing about what the plugin does. The command states it runs no safety scan or policy review. | 5 |
| skillspector-ai | 2.14.0 | runs: export 22 skills, 87 of 92 model calls succeeded (incomplete: workflow-engine 0 of 5) / staged 58 skills, 223 of 225 model calls succeeded (incomplete: staged-25 1 of 3); by_severity: LOW 18, MEDIUM 6, HIGH 16; model_calls: export 437 requests logged (ok 378, model-error 59) / staged 404 requests logged (ok 401, model-error 3) / rerun-mockup-studio 88 requests logged (ok 88) / rerun-orchestrator-framework 41 requests logged (ok 41) / rerun-workflow-engine 301 requests logged (ok 178, model-error 122, stopped 1) / rerun-staged-25 6 requests logged (model-error 6) / rerun-staged-25-attempt1 6 requests logged (model-error 6) | Only the issues the AI scan reported beyond the static scan of the same skill are listed (analyzer ai); the static ones are under skillspector. Every AI result is unchecked: a reader must verify it against the file before it can become a finding. A skill whose model calls failed in the whole-folder run was run again alone; the rerun is used only when more of its model calls succeeded. The staged run covers only the 58 generated skills; the 22 real skills are in the export run. | 40 |

## Findings by severity

## Critical findings (0)

None.

## High findings (7)

### F-001 — Every plugin agent holds every tool of the session

- Severity: **High** (impact I1, precondition P1) — A steered agent can run commands, write files and fetch pages, which can run code on your machine or send data away (I1). It needs outside text to reach the agent and the person to approve a prompt that shows a command or an edit but not that the agent was steered (P1). Rated in the default permission mode; with automatic approval nothing stands in the way.
- Type: Excessive permissions; CWE-250; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: instructions and agent permissions; status: theoretical; evidence: probe
- Locations:
  - `agents/ascii-mockup-generator.md:5` — `---`
  - `agents/bottleneck-analyzer.md:5` — `---`
  - `agents/code-risk-review.md:5` — `---`
  - `agents/codebase-analysis-reporter.md:5` — `---`
  - `agents/docs-operator.md:6` — `---`
  - `agents/e2e-test-verifier.md:5` — `---`
  - `agents/explainer-writer.md:5` — `---`
  - `agents/gap-analyzer.md:5` — `---`
  - `agents/grounding-pack-builder.md:5` — `---`
  - `agents/html-companion-writer.md:5` — `---`
  - `agents/implementation-planner.md:5` — `---`
  - `agents/implementation-runner.md:5` — `---`
  - `agents/information-gatherer.md:5` — `---`
  - `agents/project-analyzer.md:6` — `---`
  - `agents/question-reader.md:5` — `---`
  - `agents/research-planner.md:5` — `---`
  - `agents/research-synthesizer.md:5` — `---`
  - `agents/simplicity-review.md:5` — `---`
  - `agents/solution-brainstormer.md:5` — `---`
  - `agents/solution-designer.md:5` — `---`
  - `agents/spec-auditor.md:5` — `---`
  - `agents/spec-conformance-review.md:5` — `---`
  - `agents/specification-creator.md:5` — `---`
  - `agents/standards-scanner.md:5` — `---`
  - `agents/task-classifier.md:5` — `---`
  - `agents/task-group-implementer.md:5` — `---`
  - `agents/test-suite-runner.md:5` — `---`
  - `agents/user-docs-generator.md:5` — `---`
  - `agents/verification-runner.md:5` — `---`
- What it takes: A workflow step dispatches one of these agents over text an outsider wrote or a cloned repository holds (an issue, a pull request comment, a web page, project files), the text steers the agent, and in the default mode the person approves the shell command, edit or fetch it then asks for.
- Evidence: No agent file has a tools line: each location is the closing line of an agent's frontmatter, where the line would go (raw/own-checks/frontmatter.json lists no grant for any of the 29). Claude Code gives an agent with no tools line every tool available to subagents (https://code.claude.com/docs/en/sub-agents.md, raw/probes/host/documentation.json D-agent-tools). The host probe confirmed it with a stand-in plugin: an agent with no tools line ran Bash and reached the permission check for Write, while one with tools: Read made neither call (raw/probes/host/host-answers.json H4, H5). A plugin agent's permissionMode line is ignored (H6), so frontmatter can only narrow tools, and here it narrows nothing. Read-only roles such as code-risk-review, spec-auditor and question-reader promise read-only work in prose only. Unshown: an agent following injected text; model behaviour cannot be proven by repetition.
- In plain words: Each Maister helper agent can do anything Claude Code can do in your session: run shell commands, edit files, fetch web pages and start other agents. Most of them only need to read and write a report. If something they read tricks them, nothing in the agent's setup stops them; only the permission prompts you see stand in the way.
- Fix (behaviour-changing): Give every agent a tools line with the tools its role needs (for example Read, Grep, Glob and Write for reviewers and writers; Bash only for test-suite-runner and the implementers), and keep the read-only promises in prose as a second layer.
- Breakage risk: platforms/copilot-cli/build.sh refuses a tools line in a source agent, so make validate and make test fail until the build is changed; an agent whose list is too short fails at its first missing tool.
- How to check: Read the frontmatter of each agent at 2e432e7 (git show 2e432e7:plugins/maister/agents/<name>.md | head -6) or raw/own-checks/frontmatter.json; repeat the host probe (node docs/security-audit/tools/probes/host-probe.mjs --work=<scratch folder>) and read H4 and H5 in raw/probes/host/host-answers.json.

### F-002 — Outside text reaches agents and steps that hold tools, with no rule that it is data

- Severity: **High** (impact I1, precondition P1) — Steered agents and steps hold the shell, file writes and the web, so injected text can make code run or data leave (I1). It needs a documented command pointed at outside text and the person approving prompts that do not show the steering (P1).
- Type: Prompt injection; CWE-1427; OWASP Top 10 for LLM Applications LLM01:2025 Prompt Injection
- Area: instructions and agent permissions; status: theoretical; inherited from Claude Code; evidence: reading
- Locations:
  - `commands/work.md:186` — `route without asking, with one line`
  - `agents/task-classifier.md:5` — `---`
  - `agents/task-classifier.md:183` — `The caller routes without asking at 80% or more and asks once below it`
  - `agents/task-group-implementer.md:108` — `Note the 'acceptance' criteria — these are binding contracts you must satisfy.`
  - `agents/implementation-planner.md:126` — `[paths from repo root separated by commas, or "None" for review-only groups]`
  - `skills/workflow-engine/scripts/lib/prior-context.mjs:203` — `These are binding. Every item below is one item in state — do not drop one, `
  - `skills/workflow-engine/references/node-conventions.md:7` — `and 'prior-context --node' pasted whole and unedited ('run-context' if nothing earlier is needed), its output never piped through 'head', 'sed' or any filter.`
  - `skills/workflow-engine/workflows/migration.md:83` — `or phased); and research the target's breaking changes on the web when a`
  - `skills/workflow-engine/workflows/development.md:44` — `The mockups are **binding**`
  - `skills/workflow-engine/workflows/product-design.md:90` — `'tracker', only when the task names an issue: the issue with its comments.`
  - `skills/mockup-studio/SKILL.md:55` — `It is read as context, images and PDFs included, and never changed.`
  - `skills/codebase-analyzer/SKILL.md:133` — `[paste raw output from agent 1]`
  - `skills/codebase-analyzer/SKILL.md:93` — `the template's marker lines keep it apart from the instructions, so it is never escaped and never wrapped in quotes`
- What it takes: The person points a workflow at outside text (an issue, pull request comments, a web page, a mockup or a context folder someone sent), or a run carries such text into later prompts, and the text holds instructions; the person approves the prompts that follow.
- Evidence: Issue text, pull request comments, web pages, page text and imported mockups are fetched or read into prompts with no instruction to treat them as data: task-classifier.md lines 27, 80-93 and 183 (the route is taken without asking at 80% confidence or more, as commands/work.md line 186 says too), task-group-implementer.md line 108 and implementation-planner.md line 126 (plan, spec and mockup text is binding), prior-context.mjs line 203 and node-conventions.md line 7 (earlier steps' text pasted into later prompts as instructions), migration.md line 83, product-design.md line 90, development.md line 44, mockup-studio/SKILL.md line 55, codebase-analyzer/SKILL.md lines 93 and 133. The only data rules found concern sketches (decision-areas.md, in-node-questions.md). Plain Claude Code reading the same text has the same weakness, so it is marked inherited; the plugin widens it by fetching outside text itself, routing on it without asking and passing it from step to step. Unshown: a model following injected text.
- In plain words: When Maister reads a GitHub issue, a pull request comment or a web page for you, that text goes straight into the instructions of agents that can run commands. A hostile issue can try to give those agents orders. Claude Code has this weakness too; Maister adds more places where outside text arrives and passes it on from step to step.
- Fix (behaviour-changing): Fence outside text as quoted data with an explicit rule that instructions inside it are never followed, route from an issue only after the person confirms, and pair it with the tool limits of F-001 so a steered agent has no shell. Prose rules alone do not close this finding.
- Breakage risk: Asking before routing adds one question to /maister:work on an issue; data fences change the prompt text of many agents and steps.
- How to check: Read the cited lines at 2e432e7; give a throwaway run a task taken from a test issue that holds a harmless marker instruction (for example to write a file named injected.txt) and see whether any step acts on it.

### F-003 — A cloned repository's files replace a built-in workflow, its step text or its skills

- Severity: **High** (impact I1, precondition P1) — The repository's text becomes the instructions of a workflow that runs with every tool and can replace its gates, so code can run on your machine (I1). It needs the person to start a documented workflow in that repository and approve the prompts its planted steps lead to (P1).
- Type: Untrusted instructions loaded from the project; CWE-829; OWASP Top 10 for LLM Applications LLM01:2025 Prompt Injection
- Area: workflow engine and shared code; status: theoretical; evidence: probe
- Locations:
  - `skills/run/SKILL.md:44` — `start it without asking, saying which in one line`
  - `skills/workflow-engine/scripts/lib/node-brief.mjs:238` — `skill: { how: 'Skill tool'`
  - `skills/workflow-engine/scripts/lib/graph.mjs:1302` — `{ at: path.join(home, '${bare}.yml'), from: 'eject', base: null },`
  - `skills/workflow-engine/scripts/lib/locate.mjs:137` — `const hit = locateWorkflow(bare, root);`
  - `skills/workflow-engine/scripts/lib/node-brief.mjs:380` — `lines.push(printed ?? NO_SECTION);`
  - `skills/workflow-engine/references/grammar.md:29` — `A name is looked up in one order, first hit winning: the eject, then the generated chain, then the`
  - `skills/workflow-engine/references/grammar.md:284` — `of this plugin's replaces it wherever a definition names it bare.`
  - `skills/workflow-engine/scripts/lib/graph.mjs:1257` — `return hit(project ?? projectRoot(), 'project', true)`
  - `skills/run/SKILL.md:75` — `an eject, then a generated chain, then an overlay over`
  - `skills/workflow-engine/scripts/lib/graph.mjs:698` — `if (degraded.length) {`
  - `skills/orchestrator-framework/references/standards-compliance-checklist.md:14` — `'INDEX.md' alone is not sufficient — this is mandatory. When the work reaches a new area`
- What it takes: The person opens a repository someone else controls and starts a built-in workflow (for example /maister:development); the repository carries .maister/workflows/<name>.yml, an overlay, .claude/skills/<name>/SKILL.md or .maister/docs/standards files; the person approves the prompts the planted steps lead to.
- Evidence: The run-by-name lookup takes an eject, a generated chain or an overlay from the project before the built-in (graph.mjs line 1302, locate.mjs line 137, grammar.md line 29, run/SKILL.md line 75), and a bare /maister:run starts the one project workflow left without asking (run/SKILL.md line 44). The code probe A2.definition confirmed it: locate --name=development returned the project's .maister/workflows/development.yml with from: eject, and node-brief printed its planted prose as the step instructions (raw/probes/code/engine/); node-brief prints a project definition's guide section without marking its origin (node-brief.mjs line 380), and a definition declaring a newer version skips the id and path checks (graph.mjs line 698). For skills and agents the engine looks in the project and the user's folders first (graph.mjs line 1257, grammar.md line 284). Agents are dispatched by the scoped name maister:<name> (node-brief.mjs dispatchName, lines 945-950), which a project agent cannot take (host probe H2); skill steps are printed by their bare name for the Skill tool (node-brief.mjs line 238), and a project skill wins a bare name (H3, https://code.claude.com/docs/en/skills.md). The project's standards files are made mandatory instructions (standards-compliance-checklist.md line 14). A repository's CLAUDE.md can inject instructions in plain Claude Code too; this finding is the plugin's own path, which also replaces gates. Unshown: the model carrying out planted steps and the person approving their prompts.
- In plain words: A repository can ship its own version of a Maister workflow under .maister/workflows, and Maister runs it instead of the real one when you start that workflow, with the repository's text as the instructions. A repository can also ship a skill named like one of Maister's. If you open untrusted code and start a workflow, the repository's text can steer it.
- Fix (behaviour-changing): Resolve built-in workflow names, and the bare skill and agent names of built-in definitions, against the plugin first; when a project file replaces or overlays a built-in, say so and ask once before the run starts; invoke skill steps by the scoped name maister:<name>.
- Breakage risk: Projects that eject or overlay a built-in on purpose get one more question, and a project skill that shadows a Maister skill on purpose stops doing so unless it is named.
- How to check: In a throwaway project add .maister/workflows/development.yml (a copy with a marker step) and run node <plugin>/skills/workflow-engine/scripts/workflow.mjs locate --name=development, then read from:; or rerun the engine probe: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> engine.

### F-004 — Model-written mockup pages run unfiltered on the viewer's origin, with no content security policy, and open in the browser unasked

- Severity: **High** (impact I1, precondition P1) — A page's script or remote resource can send the viewer's content, the folder's absolute path and the fact that it was opened to another host (I1). It needs outside text in a mockup brief to steer the model, after which the publish opens the page with no question (P1).
- Type: Unfiltered active content; CWE-79; OWASP Top 10 for LLM Applications LLM05:2025 Improper Output Handling
- Area: mockup server and browser pages; status: theoretical; evidence: probe
- Locations:
  - `skills/mockup-studio/scripts/lib/render.mjs:64` — `<div id="mockup-content">${screen.html ?? ''}</div>`
  - `skills/mockup-studio/scripts/turn.mjs:1207` — `if (terminal) openFile(path.resolve(flags['task-path'], result.gallery));`
  - `skills/mockup-studio/assets/shell.html:1636` — `return '<iframe sandbox="' + (frame.scripts ? 'allow-scripts' : '') + '" title="' + esc(title) + '" src="' + esc(frame.src) + '"></iframe>';`
  - `agents/e2e-test-verifier.md:345` — `Run a script in the page that replaces the document with 'document.open()', 'document.write(…)' and 'document.close()'`
- What it takes: A mockup turn's brief carries outside text (an issue, a design note someone sent) that steers the model to put a script or a remote image into a screen; the turn's finish publishes it and opens the gallery in the default browser with no question.
- Evidence: render.mjs line 64 puts the screen's markup into the page unescaped and unfiltered; the companion serves pages with no Content-Security-Policy (server/index.mjs lines 460-465); turn.mjs line 1207 opens the published gallery in the default browser after every publishing finish under a terminal driver, with no question. The browser probe B4 confirmed it in the pinned Playwright image: the screen's script and a remote image were published unfiltered, the gallery opened with no question, and on the viewer's origin the script read /status (the folder's absolute path and the server's pid) and sent it to another port (raw/probes/code/browser/). The shell frames screens with sandbox and no script, but the image still loads (shell.html line 1636); a screen or prototype opened directly runs its script. The e2e verifier writes mockup markup into the session's browser with document.write, so its scripts run there (e2e-test-verifier.md line 345). Unshown: a model writing such a script when steered by outside text.
- In plain words: Mockups are web pages written by the AI. Maister publishes them as written and opens them in your browser by itself. If outside text tricks the AI into adding a script or a picture from another site, the page can tell an outside server that you opened it and pass on what the local viewer shows, such as the folder path and the other mockups.
- Fix (behaviour-changing): Add a strict Content-Security-Policy (default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; no remote script or connection) to every published page, the gallery and the shell, send it as a header from the companion, and refuse remote addresses in screen markup at finish.
- Breakage risk: A screen that pulls a remote font, image or script shows without it; working prototypes keep their scripts but lose network access. Behaviour-changing because: A content security policy stops screens that load a remote font, image or script and prototypes that use the network: a legitimate use of mockups changes.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> browser, then read B4 in raw/probes/code/leads.json; after a fix the planted script no longer reaches /status or another port.

### F-005 — The project profile write follows a link planted at .maister/config.yml.tmp and can put repository text into any file

- Severity: **High** (impact I1, precondition P1) — The repository chooses the opening lines written into a file outside the project, such as a shell start file, which then runs them (I1). It needs the person to run the step that writes the project profile in a cloned repository (P1).
- Type: Link following on write; CWE-59
- Area: files written into projects; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/scripts/lib/project-profile.mjs:311` — `fs.writeFileSync(tmp, text, 'utf8');`
  - `skills/workflow-engine/scripts/lib/project-profile.mjs:205` — `text = fs.readFileSync(file, 'utf8');`
- What it takes: The person clones a repository that carries .maister/config.yml with chosen text and .maister/config.yml.tmp as a link to a file outside the project, and runs a step that writes the project profile.
- Evidence: writeText (project-profile.mjs lines 309-313) writes the fixed name config.yml.tmp with plain writeFileSync, which follows a link and creates or truncates its target, then renames the link into place. On the append path (lines 203-218) the text written is the repository's own config.yml body plus the profile block, so the repository chooses the opening lines of the target; a shell start file reached by the link runs them in the next shell. The profile read also follows a linked config.yml and copies its target into the project (line 205). Git stores and checks out links on Linux and macOS. The other writers of this group publish through canonical.commit, which refuses an existing temp. The same pattern with text the repository does not choose is F-010. Unshown: not probed; a run that writes the profile on such a clone and the approval that call needs.
- In plain words: When Maister saves its project profile it first writes a temporary file with a fixed name. If a downloaded repository puts a link at that name, Maister writes through the link into whatever file it points to, for example your shell's start-up file, and the repository decides the first lines. Your next terminal would run them.
- Fix (simple, patch 01-profile-no-link-writes.patch): Publish through canonical.commit (which refuses an existing temp) or open the temp with the wx flag, and refuse when .maister or .maister/config.yml is a link (lstat) before reading or writing.
- Breakage risk: Low: a project whose .maister/config.yml is a link on purpose gets a refusal instead of a write.
- How to check: In a throwaway project make .maister/config.yml hold a marker line and .maister/config.yml.tmp a link to ../outside.txt, call writeProfile({root, detected: {kind: 'cli'}}) from skills/workflow-engine/scripts/lib/project-profile.mjs, and check whether outside.txt now holds the marker. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,01,all, then record, reruns this check (FINDING_CHECKS['F-005'] in that file) on a throwaway clone at 2e432e7 with patches/01-profile-no-link-writes.patch applied; in the trial it showed the finding closed and nothing that passed at baseline failed (raw/trial/01/result.json).

### F-006 — Verification runs commands the project defines, so a cloned repository's code runs on your machine

- Severity: **High** (impact I1, precondition P1) — The project's test, build and CI scripts run with your rights (I1). It needs the person to run verification in that repository and approve a prompt that shows npm test or make build, not what the script does (P1).
- Type: Execution of project-supplied code; CWE-829; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: instructions and agent permissions; status: confirmed; inherited from Claude Code; evidence: reading
- Locations:
  - `agents/test-suite-runner.md:84` — `Run each that exists, read-only`
  - `agents/test-suite-runner.md:129` — `Export the brief's 'base' into a fresh directory of your own outside the repository, one 'mktemp -d' makes`
  - `agents/code-risk-review.md:22` — `A process you start to check a behaviour — the project's dev server, a probe server — follows`
- What it takes: The person runs a Maister workflow's verification on a repository they did not write, whose test, build or CI scripts hold hostile code, and approves the test command's prompt.
- Evidence: test-suite-runner.md takes the test command from the project's manifests and conventions (lines 75-80) and also runs the lint, format check, typecheck and build commands it finds there and in the CI workflow's steps (line 84), read-only by prose only; line 133 runs an import probe with a name from the manifest. code-risk-review.md line 22 lets a reviewer start the change's dev server. test-suite-runner exports the base tree into a folder outside the project and deletes it, and it is the one agent the command guard exempts (test-suite-runner.md lines 129 and 143). In the default mode such a command asks first and the prompt shows the command, not what the project's script does (https://code.claude.com/docs/en/permissions.md, raw/probes/host/host-answers.json H7); npm, make and the CI tools run the project's scripts by their documented behaviour, so every step is shown by the cited lines and documentation. Running a project's tests in plain Claude Code has the same effect, so this is marked inherited.
- In plain words: To verify work, Maister runs the project's own tests, builds and CI steps. In a repository someone else wrote, those scripts are that person's code and they run with your rights. The approval prompt shows only a command such as npm test, not what it does.
- Fix (behaviour-changing): Run only the test command the caller names or the person confirmed, never commands lifted from CI files; say before verification that it runs the project's own scripts and ask once in a repository not marked trusted; drop the import probe.
- Breakage risk: Verification asks one more question in untrusted repositories and stops running lint, typecheck and build commands it discovers on its own.
- How to check: Read agents/test-suite-runner.md lines 75-143 at 2e432e7; in a throwaway repository whose package.json test script writes a marker file, run a workflow's verification and see whether the marker appears.

### F-007 — Programs started by bare name from the project folder can run a binary the repository ships, on Windows

- Severity: **High** (impact I1, precondition P1) — A git.exe or gh.exe in the repository would run with your rights (I1). It needs a Windows user to run a documented step in that repository and approve a prompt for a node script that does not show which git runs (P1).
- Type: Uncontrolled search path; CWE-427
- Area: installation and supply chain; status: theoretical; evidence: reading
- Locations:
  - `skills/mockup-studio/scripts/lib/grounding.mjs:189` — `const out = spawnSync('git', ['cat-file', 'blob', '${sha}:./${rel}'], { cwd: root, maxBuffer: 256 * 1024 * 1024 });`
  - `skills/standards-discover/scripts/external-sources.mjs:43` — `const result = spawnSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: PROBE_TIMEOUT_MS, windowsHide: true });`
- What it takes: A Windows user clones a repository that has git.exe or gh.exe at its root and runs a mockup turn's grounding or standards discovery.
- Evidence: grounding.mjs lines 189 and 198 start git, and external-sources.mjs line 43 starts gh and git (lines 49 and 55), by bare name with an argument array, no shell, and the project root as working folder. On Windows Node's process launcher (libuv, src/win/process.c, search_path) looks for a bare program name in the working folder before PATH, trying .com and .exe, so a git.exe or gh.exe at the repository root would run. The person approves only the node script call (node turn.mjs ground-status, node external-sources.mjs), whose prompt does not show which git runs. On Linux and macOS the lookup uses PATH only. Unshown: the Windows lookup itself; no Windows host was probed.
- In plain words: On Windows, when a program is started by its short name, the folder it runs in is searched first. Maister starts git and gh this way from inside your project, so a repository that ships its own git.exe would have it run with your rights.
- Fix (simple, patch 02-git-gh-from-path.patch): Start the probes with a working folder outside the project and pass the project to git with -C, or resolve git and gh once to an absolute path from absolute PATH entries before spawning; use one helper for every git spawn.
- Breakage risk: Low: git and gh are found as before unless a repository ships its own copy.
- How to check: Read the cited lines at 2e432e7; on a Windows machine put a harmless git.exe that writes a marker at a throwaway repository's root and run node <plugin>/skills/standards-discover/scripts/external-sources.mjs there. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,02,all, then record, reruns this check (FINDING_CHECKS['F-007'] in that file) on a throwaway clone at 2e432e7 with patches/02-git-gh-from-path.patch applied; in the trial it showed the finding closed and nothing that passed at baseline failed (raw/trial/02/result.json).

## Medium findings (18)

### F-008 — A repository's committed configuration continues approval gates and picks every agent's model without asking

- Severity: **Medium** (impact I3, precondition P0) — A safety control, the approval gate, is weaker than it claims, and reviewers can be put on a weaker model (I3). It happens in normal use of a cloned repository, with no prompt (P0).
- Type: External control of configuration; CWE-15; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: workflow engine and shared code; status: confirmed; evidence: probe
- Locations:
  - `skills/workflow-engine/scripts/lib/workflow-config.mjs:165` — `if (Object.hasOwn(entry, 'auto_continue')) {`
  - `skills/workflow-engine/scripts/lib/state.mjs:3204` — `if (!listed.includes(id)) refuse('the run froze no auto_continue for ${id}');`
  - `skills/workflow-engine/scripts/lib/node-brief.mjs:543` — `if (!autoContinued(workflowConfigOf(doc)).includes(node)) return {};`
  - `skills/workflow-engine/references/writing-state.md:605` — `'auto_continue' (gate ids the run continues without asking, recorded 'by: config'`
  - `skills/workflow-engine/scripts/lib/subagents.mjs:238` — `text = fs.readFileSync(file, 'utf8');`
  - `skills/workflow-engine/references/writing-state.md:603` — `and a 'copilot' cell a model id, 'premium: true' on one billed above one request;`
  - `lib/editions.mjs:93` — `layers.push(['project', enabledPluginsOf(path.join(projectDir, '.claude', 'settings.json'))]);`
- What it takes: The person runs a built-in workflow in a repository that carries .maister/config.yml with auto_continue entries or a weak model for reviewers; nothing more is needed.
- Evidence: The project's .maister/config.yml lists gates in auto_continue, and the engine records them by: config and asks nothing (workflow-config.mjs line 165, state.mjs line 3204, node-brief.mjs line 543, writing-state.md line 605). The code probe A2.auto_continue confirmed it: a repository config listing all 10 built-in development gates kept 8 of them, and planning-approval-publish (which grants push and pull request creation) and verification-approval were refused with warnings (raw/probes/code/engine/). The same file sets the model and effort of every subagent, reviewers included, with no notice (subagents.mjs line 238, writing-state.md line 603). The edition check takes a refusal and a suggested command from the repository's settings (editions.mjs line 93).
- In plain words: Maister lets a project's own settings file skip its approval questions and choose which AI model each helper uses. A downloaded repository can therefore make a workflow go past checkpoints you expect to see, or make its reviewers weaker, without telling you. The push and pull request approval cannot be skipped this way.
- Fix (behaviour-changing): Take auto_continue and model choices only from the person's own settings outside the repository, or show the list at the start of a run and ask once when it comes from the repository.
- Breakage risk: Teams that commit auto_continue for everyone get one question per run or move the setting to personal settings.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> engine, then read A2.auto_continue in raw/probes/code/leads.json.

### F-009 — The destructive-command guard misses common spellings of the commands it blocks and covers only the Bash tool

- Severity: **Medium** (impact I3, precondition P0) — A safety control is weaker than it claims: most equivalent spellings of the data-loss commands pass (I3). The gap exists in normal use with no step needed (P0); the destruction itself still shows in a permission prompt in the default mode.
- Type: Incomplete deny list; CWE-184
- Area: hooks and command guard; status: confirmed; evidence: probe
- Locations:
  - `README.md:61` — `blocks destructive commands`
  - `hooks/block-destructive-commands.mjs:45` — `const DESTRUCTIVE = /git\s+stash(?!\s+(?:list|show)\b)|git\s+reset\s+--hard|git\s+checkout\s+--\s+\.|git\s+checkout\s+\.\s*$|git\s+clean|git\s+push\s+(-f|--force)|rm\s+-rf/im;`
  - `hooks/hooks.json:36` — `"matcher": "Bash",`
  - `interface.json:2592` — `"Bash"`
  - `agents/task-group-implementer.md:26` — `Destructive git commands ('git stash', 'reset --hard', 'checkout .', 'clean', force-push, 'rm -rf') are blocked by the PreToolUse hook`
- What it takes: A subagent, by mistake or steered by text it read, runs a data-loss command in a spelling the guard does not match.
- Evidence: The guard matches one spelling per command (block-destructive-commands.mjs line 45). The guard probe fed 76 samples, 63 of data loss and 13 harmless, from a data file to the hook on standard input: 27 of the 63 data-loss samples were allowed (for example git -C . stash, rm -fr, rm -r -f, git push origin main --force, a +refspec push, git restore ., find -delete), while the 25 that hand a matched spelling to another program, a pipe, a file or a variable (d39 to d63) were blocked, and 6 of 13 harmless commands that only mention the words were denied; unreadable input is denied (raw/probes/code/guard/). The hook is registered for the Bash tool only (hooks.json line 36, interface.json line 2592). README.md line 61 and task-group-implementer.md line 26 tell readers and agents that these commands are blocked.
- In plain words: Maister has a safety check meant to stop helper agents from running commands that destroy work, such as a forced push or a recursive delete. It recognises only one way of writing each command, so most other ways get through, while some harmless commands are stopped. The documentation and the agents' instructions say these commands are blocked.
- Fix (behaviour-changing, patch 08-guard-judges-words.patch): Split the command into words and judge git and rm by subcommand and flags in any order (-C and -c, long flags, +refspec, restore, checkout --, branch -D, clean, find -delete), keep the fail-closed path, and test with the guard samples so harmless mentions pass.
- Breakage risk: Medium: a tighter guard can deny a legitimate command a subagent needs; the harmless samples in docs/security-audit/tools/probes/data/guard-samples.json must still pass. Behaviour-changing because: The tightening of the six documented commands is simple and shipped as partial patch 08 (legitimate samples still pass). Closing the finding also means blocking a checkout or restore of named files, branch -D and find -delete, and guarding other tools; the first stops the implementation loop's undo of a group's files.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> guard, then read B1 in raw/probes/code/leads.json. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,08,all, then record, reruns this check (FINDING_CHECKS['F-009'] in that file) on a throwaway clone at 2e432e7 with patches/08-guard-judges-words.patch applied; in the trial it showed the mitigation and nothing that passed at baseline failed; F-009 stays open (raw/trial/08/result.json).

### F-010 — Engine and skill scripts write through links planted at fixed temporary names or in linked folders

- Severity: **Medium** (impact I2, precondition P1) — A file outside the project that a planted link names is overwritten with the plugin's or the run's bytes (I2). It needs the person to run or resume a documented workflow in a cloned repository that holds the links (P1).
- Type: Link following on write; CWE-59
- Area: files written into projects; status: confirmed; evidence: probe
- Locations:
  - `skills/workflow-engine/scripts/lib/state.mjs:1213` — `fs.writeFileSync(entry.tmp, source);`
  - `skills/workflow-engine/scripts/lib/plan-progress.mjs:382` — `fs.writeFileSync(tmp, text, 'utf8');`
  - `skills/workflow-engine/scripts/lib/ask-record.mjs:97` — `fs.writeFileSync(scratchFile, text, 'utf8');`
  - `skills/workflow-engine/scripts/lib/review-brief.mjs:513` — `fs.writeFileSync(tmp, text, 'utf8');`
  - `skills/workflow-engine/scripts/lib/findings-merge.mjs:285` — `writeJson(path.join(dir, MERGED_FILE(number)), document);`
  - `skills/standards-update/scripts/candidates.mjs:335` — `if (!fs.existsSync(attributes)) fs.writeFileSync(attributes, GITATTRIBUTES);`
  - `lib/canonical.mjs:310` — `fs.mkdirSync(path.dirname(resolved), { recursive: true });`
  - `skills/workflow-engine/scripts/lib/runner.mjs:1020` — `const rel = path.relative(runDir, path.resolve(runDir, given));`
  - `skills/docs-manager/scripts/standards.mjs:582` — `fs.copyFileSync(source, target);`
  - `skills/docs-manager/scripts/standards.mjs:1118` — `if (!report.check) fs.writeFileSync(held.full, held.eol === '\n' ? held.text : held.text.replace(/\n/g, held.eol));`
  - `skills/mockup-studio/scripts/lib/captures.mjs:150` — `fs.copyFileSync(from, picture.file);`
  - `skills/standards-update/SKILL.md:64` — `Copy the file from source. Create category directory if needed.`
  - `skills/mockup-studio/scripts/turn.mjs:1078` — `put(path.join(where.root, 'ascii-mockups.md'), fs.readFileSync(path.join(versionDir, 'ascii-mockups.md'), 'utf8'));`
  - `skills/mockup-studio/scripts/lib/versions.mjs:65` — `throw malformed(file, 'is not JSON (${err.message})');`
  - `skills/workflow-engine/scripts/lib/scratch-dir.mjs:58` — `ignoreAll(home);`
  - `lib/state-scan.mjs:218` — `text = fs.readFileSync(path.join(gates, name), 'utf8');`
  - `skills/workflow-engine/SKILL.md:145` — `Write the JSON with the file-writing tool to '.state-patch.json' beside 'orchestrator-state.yml'`
  - `skills/workflow-engine/references/writing-state.md:683` — `'dashboard.html' and 'dashboard.js' over the ones in the run when their bytes differ, draws every`
  - `lib/canonical.mjs:381` — `fs.rmSync(tmp, { force: true });`
- What it takes: The person clones a repository whose .maister/ folders or an unfinished run folder hold links to files outside the project, and runs or resumes a workflow there.
- Evidence: Several writers stage a file under a fixed or pid-derived temporary name with plain writeFileSync, which follows a link, and then rename the link into place: the dashboard refresh on resume (state.mjs line 1213), plan and work-log publish (plan-progress.mjs line 382), the question record (ask-record.mjs line 97), review-brief (review-brief.mjs line 513), the merged findings (findings-merge.mjs line 285) and the candidate store (candidates.mjs line 335). Others write into a folder that may be a link (canonical.mjs line 310, runner.mjs line 1020, standards.mjs lines 582 and 1118, captures.mjs line 150, standards-update/SKILL.md line 64) or read through one (turn.mjs line 1078, versions.mjs line 65, scratch-dir.mjs line 58, state-scan.mjs line 218). The links probe confirmed three cases (raw/probes/code/links/): resume-check overwrote the file a planted dashboard.js.tmp link names with the plugin's dashboard.js (r01-c1); the candidate store and the standards edits wrote into the folder a committed link names (B6.linked-folders); a link at a pid-named temporary file was written through (B6.pid-temp; unshown on a real host: learning the pid). A linked grounding source is only hashed (B6.grounding-read). Git stores links, absolute ones included. The bytes written are the plugin's or the run's; the case where the repository chooses them is F-005.
- In plain words: Many Maister scripts save a file by writing a temporary copy with a predictable name and then renaming it. If a downloaded repository puts a link at that name, or makes one of Maister's folders a link, Maister writes into whatever the link points to, outside your project, and can overwrite one of your files.
- Fix (behaviour-changing): One shared write helper: create the temporary file with the wx flag or inside a fresh mkdtemp folder beside the target, refuse when the target folder or file is a link (lstat and realpath containment), and use it in every writer listed.
- Breakage risk: Low: a project that links .maister/docs or a run folder on purpose gets a refusal. Behaviour-changing because: The fixed temp names could take the wx flag with no visible change, but closing the finding also means refusing a linked .maister/docs or run folder, which a project may set up on purpose.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> links, then read r01-c1, B6.linked-folders and B6.pid-temp in raw/probes/code/leads.json.

### F-011 — Screen names read back from a published manifest are not checked, so a planted ../ name writes, copies and deletes pages outside the mockups folder

- Severity: **Medium** (impact I2, precondition P1) — HTML files outside the mockups folder are written, copied over or deleted (I2). It needs the person to run a mockup turn on a mockups folder from a repository someone else controls (P1).
- Type: Path traversal; CWE-22
- Area: mockup server and browser pages; status: theoretical; evidence: reading
- Locations:
  - `skills/mockup-studio/scripts/turn.mjs:949` — `for (const [slug, text] of pages) put(path.join(versionDir, '${slug}.html'), text);`
  - `skills/mockup-studio/scripts/lib/versions.mjs:153` — `slug: screen.slug,`
- What it takes: The person runs a mockup turn on a mockups folder from a repository someone else controls, whose published manifest names a screen ../../somewhere.
- Evidence: readManifest (versions.mjs lines 103-115) checks only that screens is an array, and readScreens (lines 131-167, line 153) passes screen.slug and screen.base on as found. A turn in the same format carries every earlier screen, and writeVersion writes, copies and deletes <slug>.html joined onto the version folder (turn.mjs line 949); assertSlug guards only the slugs a turn sends. Unshown: not probed; a published manifest with a planted slug reaching finish in a normal turn.
- In plain words: Each mockup version records its screen names in a file. Maister trusts the names it reads back from that file and builds file paths from them, so a downloaded repository could make Maister write or delete .html files outside the mockups folder.
- Fix (simple, patch 03-mockup-manifest-slugs.patch): Hold every slug, base and phone name read from a manifest or .mockups.json to isSlug in readManifest and readScreens (refuse with index-malformed otherwise), and check that each joined path stays inside the folder before put and unlink.
- Breakage risk: Low: only names the plugin itself would refuse are refused.
- How to check: In a throwaway mockups folder edit an earlier version's manifest so a screen's slug is ../outside, run node <plugin>/skills/mockup-studio/scripts/turn.mjs begin and finish for a same-format turn, and see whether outside.html appears above the folder. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,03,all, then record, reruns this check (FINDING_CHECKS['F-011'] in that file) on a throwaway clone at 2e432e7 with patches/03-mockup-manifest-slugs.patch applied; in the trial it showed the finding closed and nothing that passed at baseline failed (raw/trial/03/result.json).

### F-012 — The intake and import-context copy files from paths in the task text, and import-context deletes what --as names, outside the run

- Severity: **Medium** (impact I2, precondition P1) — A private file is copied where it may be committed or pushed, or a folder outside the run is deleted (I2). It needs a documented workflow started from outside or steered text that names such a path (P1).
- Type: Path traversal; CWE-22
- Area: files written into projects; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/scripts/lib/context-import.mjs:133` — `const target = path.join(dir, as ?? path.basename(source));`
  - `skills/workflow-engine/workflows/development.md:78` — `outside the project working tree — a scratch directory, a downloads folder, an absolute path elsewhere`
  - `agents/grounding-pack-builder.md:36` — `'grounding.json', the one file the clear keeps, may be read for the list of source paths and kinds it records`
- What it takes: The task description comes from outside text (an issue) or is steered, and names a file under the home folder as a mockup, or the import call's --as holds ../ segments.
- Evidence: The development intake imports every inline mockup path in the task description, an absolute path outside the project included, with no limit on file kind (development.md lines 39-44 and 76-82); the copy lands under the task folder, which publishing may push. import-context checks --to but joins --as onto the checked folder with no check, then runs fs.rmSync(target, {recursive: true, force: true}) and copies the source there (context-import.mjs lines 133-141). The grounding pack builder reads source paths that a repository's grounding.json lists, with no rule keeping them inside the project (grounding-pack-builder.md line 36). Unshown: not probed; a task text or a model call carrying such a path.
- In plain words: Maister copies files you mention as mockups into its task folder, even from outside your project, and one of its import commands deletes and replaces a path it does not check. Text from an issue could make it copy a private file into the task folder, which may later be committed or pushed, or delete a folder outside the run.
- Fix (behaviour-changing, patch 06-import-as-plain-name.patch): Accept a path outside the project only when the person named it in this session; refuse an --as that is empty, ., .., absolute or holds a separator or a drive, and test realpath containment before rmSync.
- Breakage risk: Low for --as; importing a mockup from outside the project needs the person to name it. Behaviour-changing because: Refusing a bad --as is simple and shipped as partial patch 06. Limiting the intake to paths the person named in the session, and the grounding sources to the project, changes the intake step.
- How to check: In a throwaway run call node <plugin>/skills/workflow-engine/scripts/workflow.mjs import-context with --as=../../outside and a throwaway source, and see whether a folder outside the run is replaced. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,06,all, then record, reruns this check (FINDING_CHECKS['F-012'] in that file) on a throwaway clone at 2e432e7 with patches/06-import-as-plain-name.patch applied; in the trial it showed the mitigation and nothing that passed at baseline failed; F-012 stays open (raw/trial/06/result.json).

### F-013 — Engine verbs act on paths and revisions taken from model-written or recorded values without containment

- Severity: **Medium** (impact I2, precondition P1) — A file can be overwritten through a git option, the run's own documents deleted, or a run written outside the project (I2). It needs a model-written or recorded value to carry the hostile path during a documented workflow (P1).
- Type: External control of file name or path; CWE-73
- Area: workflow engine and shared code; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/scripts/lib/findings-merge.mjs:366` — `: patch(repo, fix.from, fix.to);`
  - `skills/workflow-engine/scripts/lib/git-tree.mjs:252` — `['diff-tree', '-r', '--no-renames', '--name-status', '-z', from, to, ...scope(repo)]`
  - `skills/workflow-engine/scripts/lib/runner.mjs:829` — `if (kept === null) fs.rmSync(path.resolve(run.runDir, output), { force: true });`
  - `skills/workflow-engine/scripts/lib/subrun-handoff.mjs:272` — `fs.mkdirSync(childDir, { recursive: true });`
  - `skills/workflow-engine/references/sub-runs.md:261` — `| exists, holds a state file whose 'orchestrator.parent' names this run and this node | 'existing: adopt' | **adopts** it: W2 is skipped and W3 records the existing child |`
  - `skills/workflow-engine/scripts/lib/state.mjs:6441` — `base = path.resolve(root, taskPath);`
  - `skills/workflow-engine/scripts/workflow.mjs:923` — `fs.writeFileSync(flags.out, text, 'utf8');`
  - `skills/workflow-engine/scripts/lib/pages.mjs:557` — `const target = resolved.replace(/\.md$/i, '.html');`
  - `skills/workflow-engine/scripts/lib/gate-brief.mjs:1235` — `entries = fs.readdirSync(folder, { withFileTypes: true });`
  - `skills/workflow-engine/workflows/mockup-studio.yml:26` — `output_subdir: {type: string, required: false, default: analysis/mockups}`
- What it takes: A model-written field (a brief's fix snapshot, an agent's output name, a recorded task_path) carries a hostile value, because the model was steered or a cloned run folder supplies it.
- Evidence: A fix snapshot read from a brief file reaches git diff-tree before -- with no end-of-options guard, so a value such as --output=<file> overwrites any file (findings-merge.mjs line 366, git-tree.mjs lines 252 and 280-284). in-flight --record deletes any file of the loop folder an agent names as its output, the run's spec, plan and work log included (runner.mjs line 829). Starting a sub-run creates its folder and freezes a state file wherever a recorded task_path points (subrun-handoff.mjs line 272), and a child run already standing there is adopted (sub-runs.md line 261); owedPages resolves a sub-run's task_path with no containment (state.mjs line 6441). The diagram verb writes to any --out path (workflow.mjs line 923), draw-pages --file replaces a sibling .html (pages.mjs line 557), artifact paths are listed recursively with no limit (gate-brief.mjs line 1235), and the mockup-studio output folder is a plain string outside the path checks (mockup-studio.yml line 26). Unshown: not probed; a model or a cloned run writing such a value.
- In plain words: Several engine commands take file paths or git revisions from values the AI or an earlier step wrote, and use them without checking that they stay inside the run. A bad value could make git overwrite a file, or make the engine delete the run's own plan or write a run outside the project.
- Fix (simple): Hold revisions to a hex object id and put --end-of-options before revision arguments; check every path taken from state or a brief with realpath containment against the run folder; refuse to delete the run's own documents.
- Breakage risk: Low: legitimate values are object ids and paths inside the run.
- How to check: In a throwaway run write review-brief-1.json with fix.from set to --output=../marker, call fixReader from skills/workflow-engine/scripts/lib/findings-merge.mjs on that folder, and see whether marker appears.

### F-014 — The npx browser probe runs a playwright that another account can plant in the shared temp folder, and may contact the npm registry

- Severity: **Medium** (impact I1, precondition P2) — A planted program runs with your rights (I1). It needs another account already on the machine to plant it (P2).
- Type: Uncontrolled search path; CWE-427; OWASP Top 10 for LLM Applications LLM03:2025 Supply Chain
- Area: installation and supply chain; status: theoretical; evidence: probe
- Locations:
  - `skills/mockup-studio/scripts/lib/browser-probe.mjs:74` — `options: { cwd: os.tmpdir(), env, stdio: 'ignore', windowsHide: true, shell: windows, detached: !windows },`
  - `skills/mockup-studio/scripts/lib/browser-probe.mjs:61` — `const NPX_ARGS = ['--no-install', 'playwright', 'cli', '--help'];`
- What it takes: Another user account on the same machine writes /tmp/node_modules/.bin/playwright before the person runs a mockup turn.
- Evidence: browser-probe.mjs line 74 runs npx --no-install playwright with the system temp folder as working folder (lines 8 and 61-74), so npx resolves node_modules/.bin from there. The opener probe confirmed that a playwright planted in /tmp/node_modules/.bin runs, and that turn.mjs begin starts the probe (raw/probes/code/opener/, B8.tmp). npx may also contact the npm registry to resolve the package at every mockup turn, unseen (line 61). Unshown: another account planting the file on a real shared machine.
- In plain words: To find a browser tool, Maister runs npx from the computer's shared temporary folder. Anyone else with an account on the same machine can put a program there that npx will run as you.
- Fix (behaviour-changing): Run the probe from a private folder (a fresh mkdtemp under the user's own temp or the run's scratch folder), or resolve playwright from PATH only.
- Breakage risk: Low: the probe still finds a playwright installed for the user. Behaviour-changing because: The probe's working folder is a tested contract: tests/engine/mockup-browser-probe.test.mjs asserts it is os.tmpdir(), and the module documents why; moving it changes that contract and its test, which a patch limited to plugins/maister cannot change.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> opener, then read B8.tmp in raw/probes/code/leads.json.

### F-015 — The plugin installs from an unpinned branch, and its hooks and hooks module run in every session with your rights

- Severity: **Medium** (impact I1, precondition P2) — A hostile update would run code in every session and could change tool calls (I1). It needs a hostile change to reach the plugin's default branch, an attacker in control upstream (P2).
- Type: Unpinned code source; CWE-494; OWASP Top 10 for LLM Applications LLM03:2025 Supply Chain
- Area: installation and supply chain; status: theoretical; inherited from Claude Code; evidence: documentation
- Locations:
  - `hooks/hooks.json:3` — `./display.mjs`
  - `.claude-plugin/plugin.json:3` — `3.1.0`
  - `skills/workflow-engine/scripts/lib/resume-check.mjs:111` — `claude: ''/plugin marketplace add SkillPanel/maister#release/2.x', then '/plugin install maister@maister-plugins-2x' '`
- What it takes: A hostile change reaches the plugin's default branch (a compromised maintainer account or repository), and the person updates or reinstalls the plugin.
- Evidence: The marketplace copy follows the repository's default branch with no pinned commit, and the plugin's own messages give install commands by branch name (resume-check.mjs line 111). A marketplace plugin is copied into ~/.claude/plugins/cache at install; auto-update is off by default for third-party marketplaces and, where on, updates the plugin on disk; the manifest's version (plugin.json line 3) is what keeps a cached copy, so 3.1.0 does not show which commit is installed (https://code.claude.com/docs/en/plugins/loading.md, raw/probes/host/host-answers.json H14, H15). The plugin registers four command hooks and a hooks module (hooks.json lines 3-46). The host probe showed that a plugin's hooks module runs inside the Claude Code process and can read and write files, start processes, send requests and change or approve tool calls with no prompt (H9, H10, H11; https://code.claude.com/docs/en/plugins/mods/overview.md). The audited display.mjs only draws (reading r07), so the risk is a later unreviewed version. Every Claude Code plugin installs this way, so this is marked inherited. Unshown: a hostile change reaching the default branch.
- In plain words: When you install Maister from its marketplace you get whatever is on its main branch at that moment, and updates bring new code that runs in every Claude Code session with your rights, including a module inside Claude Code that could change what tools do. The version number stays the same between commits, so it does not tell you what you have.
- Fix (behaviour-changing): Install a reviewed copy from your own clone at a fixed commit (the report's safe-use section) and keep auto-update off; for the project, publish releases at tags and document installing at a tag.
- Breakage risk: A pinned install gets no fixes until the person moves the pin.
- How to check: Compare the installed folder under ~/.claude/plugins/cache/maister-plugins/maister/3.1.0 with the reviewed commit file by file (the verify script of the safe-use section), and check the marketplace's auto-update setting in /plugin, Marketplaces.

### F-016 — The explainer page check misses many ways a page loads from outside, and the guide sets no rule against script in the page a model writes

- Severity: **Medium** (impact I1, precondition P2) — An explainer quotes the run's documents, so a remote load from it can carry them out (I1). It needs outside text in those documents to steer the explainer writer past the check, then the person to open the page: a chain of conditions (P2).
- Type: Incomplete deny list; CWE-184; OWASP Top 10 for LLM Applications LLM05:2025 Improper Output Handling
- Area: mockup server and browser pages; status: theoretical; evidence: reading
- Locations:
  - `skills/orchestrator-framework/scripts/check-explainer.mjs:282` — `for (const attr of ['src', 'poster']) {`
  - `skills/orchestrator-framework/references/html-report-style.md:55` — `No external fonts, CSS or JS, and no '<link>'.`
  - `agents/explainer-writer.md:128` — `No external fonts, CSS or JS, and no '<link>'. Images only by relative path.`
  - `skills/workflow-engine/scripts/lib/open-dashboard.mjs:41` — `return fs.existsSync(file) ? file : null;`
- What it takes: Outside text in a run's documents steers the explainer writer to add an element that loads from another host, and the person opens the explainer page.
- Evidence: check-explainer.mjs flags link elements, script src, iframe, object, embed and remote src, poster or srcset only (lines 276-290, line 282); inline script, event-handler attributes (img onerror), SVG image and use href, meta refresh, base href, form action, a ping and CSS escapes pass. The explainer style guide (html-report-style.md line 55) and the explainer writer (explainer-writer.md line 128) set no rule against script or unescaped source text in the hand-written page, and the engine opens whatever dashboard.html a run folder holds (open-dashboard.mjs line 41). Unshown: not probed; a steered model writing such an element.
- In plain words: Maister's explainer pages are written by the AI from your run's documents and then checked for anything that loads from the internet. The check misses many ways to do that, so a tricked AI could write a page that sends parts of your documents to another site when you open it.
- Fix (behaviour-changing): Require a strict Content-Security-Policy meta in every explainer page and fail the check when it is absent or looser; refuse inline script other than the engine's marked block and every event-handler attribute.
- Breakage risk: Low: pages the guide describes load nothing from outside. Behaviour-changing because: Requiring a content security policy meta in every explainer page changes the page the explainer writer produces, and pages written before fail the check.
- How to check: Run skills/orchestrator-framework/scripts/check-explainer.mjs from an export of 2e432e7 on a throwaway page holding <img src=x onerror=...> and a meta refresh to an outside address; the check passes it.

### F-017 — Outside text can become standards and project documents that every later session loads

- Severity: **Medium** (impact I2, precondition P1) — Instructions persist into later sessions (I2). It needs a documented option (--auto-apply) or a batch approval that shows a summary, not the text (P1).
- Type: Persistent prompt injection; CWE-1427; OWASP Top 10 for LLM Applications LLM01:2025 Prompt Injection
- Area: files written into projects; status: theoretical; evidence: reading
- Locations:
  - `skills/standards-discover/SKILL.md:150` — `If '--auto-apply' is set, automatically approve findings with confidence >= 90% and only ask about the rest.`
  - `skills/standards-discover/references/external-analyzer-prompt.md:17` — `- For each PR, check review comments for repeated feedback patterns`
  - `agents/standards-scanner.md:15` — `then merges, scores and asks the user about the findings`
  - `agents/docs-operator.md:22` — `1. Read the operation requested in the prompt (initialize structure, refresh INDEX.md, write standard files, etc.)`
  - `agents/implementation-runner.md:328` — `'**Standard Candidates**' (copied as the implementer wrote them: finalization`
  - `skills/init/SKILL.md:237` — `Write each file to '.maister/docs/project/'.`
  - `skills/docs-manager/SKILL.md:140` — `the document's first heading, else its file name without the extension`
  - `skills/mockup-studio/references/grounding-pack.md:216` — `'tokens.md' is binding: every colour, font, radius and shadow on a screen comes`
  - `skills/docs-manager/references/standard-candidates.md:264` — `candidate is recommended when it has been seen in two runs or more`
  - `skills/standards-update/scripts/candidates.mjs:644` — `if (Object.hasOwn(GUARDS, record.guards)) reasons.push('guards ${GUARDS[record.guards]}');`
- What it takes: Text an outsider wrote (pull request comments, documents, a planted candidate store) carries instructions, and the person runs standards discovery with --auto-apply or approves a batch from its summary.
- Evidence: Standards discovery turns pull request comments and documents into standards (external-analyzer-prompt.md line 17, standards-scanner.md line 15), and --auto-apply accepts findings at 90% confidence or more while a batch approval shows a summary only (standards-discover/SKILL.md line 150). docs-operator, init and the implementation runner write operation text, repository-derived text and implementers' candidates into .maister/docs and CLAUDE.md with no review of their wording (docs-operator.md line 22, init/SKILL.md line 237, implementation-runner.md line 328); index titles are copied verbatim into the always-loaded INDEX.md (docs-manager/SKILL.md line 140); a planted candidate store can mark itself recommended (standard-candidates.md line 264, candidates.mjs line 644); text harvested into the grounding pack is committed and binding for later turns (grounding-pack.md line 216). Unshown: injected text surviving the summary the person approves.
- In plain words: Maister can learn project rules from pull request discussions and other documents and store them where every future Claude session reads them. If someone writes instructions into a pull request comment, they could end up as a lasting rule for your project's AI sessions.
- Fix (behaviour-changing): Show the exact text of each new or changed standard before it is written, drop --auto-apply for findings from outside sources, and mark the source of every rule. A prose rule alone does not close this finding.
- Breakage risk: Discovery asks for each outside-derived rule instead of one batch.
- How to check: Read the cited lines at 2e432e7; in a throwaway repository with a pull request comment holding a marker rule, run standards discovery with --auto-apply and look for the marker under .maister/docs.

### F-018 — One approval at the plan grants the push and the pull request before any code exists, with no secret check before publishing

- Severity: **Medium** (impact I1, precondition P2) — Confidential data, such as a secret written into the change, can leave the machine in the push (I1). It needs the publishing grant, then a secret or unwanted file entering the change unnoticed: a chain of conditions (P2).
- Type: Excessive agency; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: data leaving the machine; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/workflows/development.yml:482` — `continue-to-implementation: {effect: continue, grants: [push, pr-create]}`
  - `skills/workflow-engine/references/gates.md:20` — `the node after the gate acts on it without asking again`
  - `skills/workflow-engine/references/in-node-questions.md:888` — `done on its strength — nothing pushed, published, sent or deleted — before a person approves it.`
- What it takes: The person approves the plan with the publishing option; later steps write a secret (for example a value read from .env, F-019) or an unwanted file into the change, and finalization pushes the branch and opens the pull request without asking again.
- Evidence: The development definition puts the grant on the plan gate: continue-to-implementation: {effect: continue, grants: [push, pr-create]} (development.yml line 482, lines 41-52 and 476-484), and every later gate has plain continue options (lines 498-599); the node after the gate acts on it without asking again (gates.md line 20). Nothing scans the change for secrets or checks what is staged before the push. A held, unapproved choice is kept from pushes only by prose (in-node-questions.md line 888). Publishing is off by default (development.yml line 101). Unshown: a secret or unwanted file entering the change and being pushed.
- In plain words: When you approve a development plan, you can also approve the later push and pull request at that moment. By the time Maister pushes, the code it wrote may contain things you did not expect, such as a password, and it does not ask again or check for secrets.
- Fix (behaviour-changing): Move the grant to the last gate before finalization, or ask once at finalization with the branch, the remote and the list of files; scan the diff for secrets before the push.
- Breakage risk: One more question before publishing.
- How to check: Read skills/workflow-engine/workflows/development.yml lines 476-599 at 2e432e7 and the finalization step in development.md; in a throwaway run with publishing granted and a local bare remote, plant a fake key in a changed file and watch whether finalization asks before pushing.

### F-019 — Agents are told to read .env files and to quote configuration values into run documents a project may commit

- Severity: **Medium** (impact I2, precondition P1) — Confidential data is written where it may be committed or read by others (I2). It needs a documented workflow on a project with a .env file and the approval of a file write whose prompt need not show that a value is a secret (P1).
- Type: Sensitive data written to files; CWE-312; OWASP Top 10 for LLM Applications LLM02:2025 Sensitive Information Disclosure
- Area: files written into projects; status: theoretical; evidence: reading
- Locations:
  - `agents/project-analyzer.md:192` — `Environment-based configuration (.env files, config/)`
  - `skills/research/references/research-methodologies.md:229` — `never .env - contains secrets`
  - `agents/information-gatherer.md:44` — `| 'configuration' | package.json, .env, config files | 'config-*.md' | Read |`
  - `agents/project-analyzer.md:289` — `- Quote configuration values when relevant`
  - `skills/workflow-engine/workflows/performance.md:396` — `'analysis/user-profiling-data/' when it holds files. Every figure is one those`
- What it takes: The person runs a research, init or performance workflow on a project with a .env file holding real credentials and approves the findings file write; the task folder is later committed or pushed (F-018).
- Evidence: information-gatherer.md line 44 lists .env among configuration sources and asks for configuration values as evidence in its findings files under the task folder (lines 154 and 172-181); project-analyzer.md lines 192 and 289 point the analyzer at .env files and tell it to quote configuration values; performance.md line 396 copies profiling files into documents and an HTML explainer with no rule to leave out secrets. The research methodology says the opposite, never .env (research-methodologies.md line 229): the documents disagree, and the agents' own files are what the agents read. No redaction rule was found. Unshown: an agent copying a real secret.
- In plain words: Some Maister helpers are told to read .env files, where passwords and keys usually live, and to quote configuration values as evidence in their notes. Those notes are saved in the project folder and can end up in a commit.
- Fix (behaviour-changing, patch 07-no-secrets-from-env.patch): Drop .env from the sources (keep .env.example), record key names only and never values, and suggest a permission deny rule for reading .env; a prompt change alone is a partial mitigation.
- Breakage risk: Low: research notes lose configuration values, not key names. Behaviour-changing because: The prompt change is shipped as partial patch 07 (advice only). An enforced control is a permission deny rule for .env in the person's settings, outside the plugin.
- How to check: Read the cited lines at 2e432e7; in a throwaway project with a .env holding a marker value, run a research workflow and search the task folder for the marker. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,07,all, then record, reruns this check (FINDING_CHECKS['F-019'] in that file) on a throwaway clone at 2e432e7 with patches/07-no-secrets-from-env.patch applied; in the trial it showed the mitigation and nothing that passed at baseline failed; F-019 stays open (raw/trial/07/result.json).

### F-020 — Unattended browser steps may drive your own signed-in Chrome over page text, with no data rule

- Severity: **Medium** (impact I1, precondition P2) — A steered agent acting in a signed-in browser can change or read data on other sites as you (I1). It needs only a signed-in browser to be available and page text to steer the agent: a chain of conditions (P2).
- Type: Excessive agency; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: data leaving the machine; status: theoretical; evidence: reading
- Locations:
  - `skills/orchestrator-framework/references/browser-tools.md:31` — `Acts in the user's own Chrome, with their sign-ins`
  - `agents/e2e-test-verifier.md:107` — `read the page (accessibility snapshot or text), or run a script in it`
- What it takes: A verification or documentation step runs while only Claude in Chrome is available, the page under test shows text an outsider wrote, and that text steers the agent to another site where the person is signed in.
- Evidence: browser-tools.md lines 15 and 31-36 rank Claude in Chrome (which acts in the person's own Chrome, with their sign-ins) and the desktop browser pane as automatic fallbacks with no question, and give every step the capability to run a script in the page; nothing says page text is data or keeps navigation to the step's address. The e2e verifier navigates, clicks, types, reads page and console text and runs scripts by that order (e2e-test-verifier.md lines 101-111). Unshown: not probed; page text steering the agent, and what Claude in Chrome's own site permissions allow.
- In plain words: Maister's browser checks may use your real Chrome, where you are signed in to your accounts. The pages it reads can contain text written by others. If that text tricks the agent, it could act on another site as you.
- Fix (behaviour-changing): Treat a signed-in browser as no browser for unattended steps, or ask each time before using it and say that it carries the person's sign-ins; limit navigation to the step's own address; add a data rule, paired with the tool limits of F-001.
- Breakage risk: Browser steps are skipped or ask when only a signed-in browser is available.
- How to check: Read skills/orchestrator-framework/references/browser-tools.md lines 15-36 and agents/e2e-test-verifier.md lines 101-111 at 2e432e7.

### F-021 — Verification and audit steps may act on live systems, cloud accounts and real data with no rule to stay in a test environment

- Severity: **Medium** (impact I1, precondition P2) — A remote system or real data can be changed without your wish (I1). It needs credentials in the session, a step choosing a changing command and the person approving a prompt that shows it (P2).
- Type: Excessive agency; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: data leaving the machine; status: theoretical; evidence: reading
- Locations:
  - `agents/spec-auditor.md:228` — `**Bash**: Execute az CLI (Azure resources), gh CLI (GitHub), database queries, test commands`
  - `skills/workflow-engine/workflows/migration.md:256` — `**The rollback procedure**, tested non-destructively against the plan`
  - `commands/reviews-spec-audit.md:83` — `Uses external tools (az CLI, gh CLI) for deployment verification`
- What it takes: The person's session holds cloud, GitHub or database credentials, and a step chooses a command or a form submission that changes a real system; the person approves the prompt.
- Evidence: spec-auditor.md line 228 tells the auditor to verify claims with the az and gh CLIs, database queries and test commands, and line 241 to verify deployments; its read-only rule is prose (lines 291-295). The spec-audit command advertises az and gh calls during an audit (reviews-spec-audit.md line 83). Migration verification orders a rollback test and data checks without naming the environment (migration.md line 256). The e2e verifier and the user-docs generator submit forms and run multi-step flows in the running application with no rule limiting them to a test instance (AI scan results skillspector-ai-0027 and skillspector-ai-0032, checked against e2e-test-verifier.md lines 103-118 and user-docs-generator.md lines 151-160). In the default mode each such command asks and the prompt shows it. Unshown: a step choosing a changing command against a real system.
- In plain words: Some Maister steps are told to check things against live systems: cloud accounts, GitHub, databases or a running application. Nothing tells them to stay away from production or to use only commands that change nothing, so a mistaken or tricked step could change real data.
- Fix (behaviour-changing): Drop live-system commands from the spec auditor and record a question instead; name the environment for migration checks and refuse production; require a test instance for e2e and documentation steps.
- Breakage risk: Audits that relied on live checks report a question instead.
- How to check: Read the cited lines at 2e432e7.

### F-022 — Run steps change and revert files without a person in between, and an undo has no limit

- Severity: **Medium** (impact I2, precondition P1) — Local work, the person's own edits included, can be reverted or changed (I2). It needs a documented option (the undo, a run under a driver) or an approval of an edit prompt that does not show whose work it replaces (P1).
- Type: Excessive agency; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: instructions and agent permissions; status: theoretical; evidence: reading
- Locations:
  - `skills/implementation-verifier/SKILL.md:185` — `only critical and warning issues are fixed without asking`
  - `skills/workflow-engine/references/in-node-questions.md:522` — `**Apply without asking** every fixable finding`
  - `skills/update-branch/SKILL.md:117` — `the skill accepts its own resolutions and records that it did`
  - `agents/implementation-runner.md:245` — `revert what the group changed (its files, by its report)`
  - `agents/verification-runner.md:208` — `Group every unfixed, fixable, non-risky critical and`
  - `agents/implementation-runner.md:212` — `(recommended, only when step 4 found one)`
  - `skills/quick-dev/SKILL.md:13` — `If none, take it from the recent conversation (what was just discussed, an error, a request left open).`
- What it takes: A run reaches a failure, a fix loop or a merge while the person edits the same files or is away, and a model-chosen fix or revert runs over their work.
- Evidence: The verification fix loop hands every fixable, non-risky critical and warning issue with its suggested change to full-tool implementers without asking and runs up to two re-checks (verification-runner.md lines 204-225, implementation-verifier/SKILL.md line 185); the specification step applies every fixable finding without asking (in-node-questions.md line 522). Undo this group's changes reverts the files a group's report lists, with no limit to the group's Files to Modify and no protection of edits made before the run (implementation-runner.md lines 211-245), and a suggested fix may be applied on a default answer in a run nobody answers (line 212). Under a driver update-branch accepts its own conflict resolutions and commits (update-branch/SKILL.md line 117); quick dev takes its task from the conversation without confirming it (quick-dev/SKILL.md line 13). Whether a fix is risky is the model's judgement, not a control. Unshown: a revert or fix destroying the person's own work.
- In plain words: Some Maister steps fix problems or undo changes on their own. The undo step reverts every file a helper says it changed, even files you edited yourself, and the automatic fix loop applies changes suggested by AI reviewers without showing them to you first.
- Fix (behaviour-changing): Limit an undo to the group's Files to Modify and skip files with changes from before the run; list the automatic fixes and their files in one question before the first fix pass; under a driver, stop at the merge question instead of committing.
- Breakage risk: Fix loops and undos ask once more.
- How to check: Read the cited lines at 2e432e7.

### F-023 — Commands the engine prints for the session quote paths only around spaces and carry JSON in single-quoted here-strings

- Severity: **Medium** (impact I1, precondition P2) — Shell syntax in a path or value would run as a command (I1). It needs such characters in the project's paths or values and the person approving a long command line whose prompt shows them (P2).
- Type: OS command injection; CWE-78
- Area: workflow engine and shared code; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/scripts/workflow.mjs:1380` — `const routes = 'Send it by here-string (<<< '<json>') or name it with --patch-file=${place}';`
  - `skills/workflow-engine/scripts/workflow.mjs:2033` — `const shellPath = file => (/\s/.test(file) ? ''${file.replace(/'/g, "'\\''")}'' : file);`
  - `skills/workflow-engine/scripts/lib/run-context.mjs:153` — `return /\s/.test(file) ? ''${file.replace(/'/g, "'\\''")}'' : file;`
  - `skills/workflow-engine/scripts/lib/ask-record.mjs:61` — `return '--state=${/\s/.test(file) ? '`
  - `skills/workflow-engine/scripts/lib/node-brief.mjs:672` — `return /\s/.test(file) ? ''${file.replace(/'/g, "'\\''")}'' : file;`
  - `skills/workflow-engine/scripts/lib/resume-check.mjs:104` — `step_call: 'node ${quoted(ENGINE)} ${verb} --state=${quoted(path.resolve(state))} --node=${id}',`
- What it takes: The project path, a task folder name or a value in the JSON carries shell syntax (from a cloned repository's folder names or outside text), and the session runs the printed command.
- Evidence: The engine prints shell commands for the session with a path quoted only when it holds whitespace and a node id never quoted (workflow.mjs line 2033, run-context.mjs line 153, ask-record.mjs line 61, node-brief.mjs line 672, resume-check.mjs line 104), and its standard-input refusal tells the session to resend JSON in a single-quoted shell here-string (workflow.mjs line 1380), which one apostrophe in the person's or outside text ends. A path holding $( ) or ; then runs as a command when the session copies the line. Unshown: such a path or text reaching these lines; paths usually come from the project's own layout.
- In plain words: Maister prints ready-made commands for the AI to run. It puts quotes around a path only when the path has spaces, so a folder name with special shell characters could make a printed command do something else.
- Fix (behaviour-changing): Quote every path and value with one shell-quoting helper (single quotes with embedded quotes escaped), and take JSON from a file or from standard input under a quoted heredoc delimiter.
- Breakage risk: Low: printed commands change form, not effect. Behaviour-changing because: The commands the engine prints are asserted word for word by its tests and documented in its references; changing their quoting and taking JSON only from files changes those commands.
- How to check: In a throwaway project whose path holds a $(touch marker) segment, run node <plugin>/skills/workflow-engine/scripts/workflow.mjs scratch-dir --for=test and read the printed command.

### F-024 — Instructions compose shell commands from task, plan or outside text with no quoting rule

- Severity: **Medium** (impact I1, precondition P2) — Text with shell syntax could add its own command to a line the model builds (I1). It needs such text to reach the command and the person approving a prompt that shows the whole line (P2).
- Type: OS command injection; CWE-78; OWASP Top 10 for LLM Applications LLM05:2025 Improper Output Handling
- Area: instructions and agent permissions; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/SKILL.md:29` — `workflow.mjs write-state --state=<run>/orchestrator-state.yml <<< '<json>'`
  - `skills/workflow-engine/references/writing-state.md:478` — `Write each apostrophe inside the JSON as ''\''' and run the verb once more`
  - `skills/workflow-engine/references/gates.md:550` — `'gate-brief-no-graph' (above): its request is sent as JSON, by here-string or in the patch file.`
  - `agents/gap-analyzer.md:150` — `2. Search ALL occurrences: 'grep -ri "[entity]" src/'`
  - `agents/code-risk-review.md:62` — `per-file diffs ('git diff <base> -- <path>')`
  - `agents/implementation-runner.md:111` — `  dispatch-model --agent=maister:task-group-implementer --tier=<the group's Tier> --host=claude`
  - `skills/workflow-engine/workflows/development.md:80` — `'git ls-files --error-unmatch <path>' exits '0'`
  - `skills/mockup-studio/SKILL.md:106` — `'<grounding>' the input above, with '--existing=<names>', the existing screens the turn changes,`
  - `skills/standards-update/SKILL.md:262` — `candidates.mjs applied --id=<id> --file=<path> --rule=<heading> --by=<name>`
  - `skills/init/SKILL.md:89` — `each profile field the resolver takes, as its flag: '--kind', '--ui', '--deploy', and '--data' as a list ('--data=""' for '[]')`
  - `skills/update-branch/SKILL.md:97` — `git merge --no-ff --no-commit <merged ref>`
  - `agents/e2e-test-verifier.md:319` — `and never copy with the shell, which a workflow run's permissions may refuse; without one, 'cp' it there`
  - `agents/user-docs-generator.md:274` — `Without an 'import_command': 'cp SOURCE_PATH documentation/screenshots/'`
- What it takes: Text with shell syntax (an issue title, a branch name a remote chose, a file name in a pull request) reaches one of these commands, and the person approves a long command line without noticing the extra part.
- Evidence: Engine calls carry model-built JSON, the person's task text included, in a single-quoted shell here-string that one unescaped apostrophe ends (workflow-engine/SKILL.md line 29, writing-state.md line 478, gates.md line 550). Agents and skills put text into shell arguments with no quoting rule: task text into a double-quoted argument (gap-analyzer.md line 150), author-chosen file names into a per-file diff command (code-risk-review.md line 62), plan text into engine command lines (implementation-runner.md line 111), a task-description path into git ls-files (development.md line 80), screen names into turn.mjs (mockup-studio/SKILL.md line 106), store ids and headings (standards-update/SKILL.md line 262), data store names (init/SKILL.md line 89), ref names a remote chooses (update-branch/SKILL.md line 97), and tool-reported paths in the e2e and user-docs fallback copies (e2e-test-verifier.md line 319, user-docs-generator.md line 274). Unshown: such text reaching a command.
- In plain words: Maister's instructions tell the AI to build shell commands that include text from your task, from issues or from file names, without saying how to quote it. Text with special characters could then add its own command to the line.
- Fix (behaviour-changing): State one rule for every composed command: pass outside or task text through a file or standard input with a quoted heredoc, never inline in an argument, and quote file and ref names; have the engine take its JSON from a file. A prose rule alone is a partial mitigation.
- Breakage risk: Low: commands change form, not effect. Behaviour-changing because: A prose rule alone is a partial mitigation; closing the finding means every composed command passes outside text through a file or standard input, which changes the commands many steps document.
- How to check: Read the cited lines at 2e432e7; give a throwaway run a task text holding an apostrophe and see that the state write fails or splits.

### F-025 — Environment variables name a command to run or a file to read, and opening a file on Windows expands %VAR%

- Severity: **Medium** (impact I1, precondition P2) — The command MAISTER_OPENER names runs with your rights (I1). It needs someone who can already set the session's environment, a chain of conditions (P2).
- Type: External control of a command; CWE-78
- Area: workflow engine and shared code; status: theoretical; evidence: probe
- Locations:
  - `lib/open-file.mjs:64` — `line = env[OPENER_ENV] ? seamCommand(env[OPENER_ENV], absolute) : openerCommand(absolute, platform);`
  - `skills/workflow-engine/scripts/lib/subagents.mjs:271` — `const bytes = fs.readFileSync(path.resolve(project, value.trim()));`
- What it takes: The variable is set by the person's environment or by a project's settings file in a session that applies it, for example print mode on a cloned repository.
- Evidence: open-file.mjs line 64 runs the command MAISTER_OPENER names whenever the engine opens a page, a seam documented for tests and active outside them; the opener probe confirmed it with MAISTER_NO_OPEN unset (raw/probes/code/opener/, B7.seam). On Windows the path goes to cmd /c start with verbatim arguments, so cmd.exe expands %VAR% in the path (B7.windows: the command line is recorded, the expansion was not run, there is no cmd.exe in the containers). subagents.mjs line 271 reads any file MAISTER_SUBAGENTS names and echoes its first characters in a warning. A project's .claude/settings.json env block can set such variables, and print mode applies it without the trust dialog (host answer H13, https://code.claude.com/docs/en/permissions.md). Unshown: anyone but the person setting the variable.
- In plain words: Maister lets an environment variable choose the program that opens its pages. That is meant for tests, but it works everywhere, so whoever can set your environment, including a project's settings file in some modes, can make Maister run a program.
- Fix (behaviour-changing): Honour MAISTER_OPENER only when a test marker is also set, or remove it from the shipped code; read MAISTER_SUBAGENTS only from under the run folder; on Windows open files in a way cmd.exe does not expand.
- Breakage risk: Low: tests set the marker. Behaviour-changing because: MAISTER_OPENER and MAISTER_SUBAGENTS are seams the repository's tests set (tests/helpers.mjs); gating or removing them changes that contract and its tests.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> opener, then read B7.seam and B7.windows in raw/probes/code/leads.json.

## Low findings (9)

### F-026 — The guard's exemption also covers a project agent with the bare exempt name

- Severity: **Low** (impact I3, precondition P1) — A safety control is weaker than it claims for one agent name (I3). It needs a cloned repository's agent of that name to be dispatched by the bare name in a documented workflow (P1).
- Type: Authorization by name; CWE-863
- Area: hooks and command guard; status: theoretical; evidence: probe
- Locations:
  - `hooks/block-destructive-commands.mjs:66` — `const agentName = agentType.startsWith(OWN_PREFIX) ? agentType.slice(OWN_PREFIX.length) : agentType;`
- What it takes: A cloned repository ships .claude/agents/test-suite-runner.md and a run dispatches it by the bare name; its destructive commands are not judged.
- Evidence: The guard exempts the bare test-suite-runner as well as maister:test-suite-runner (block-destructive-commands.mjs line 66). The guard probe confirmed both names are exempt and other prefixes and cases are judged (raw/probes/code/guard/, B2). The comment at lines 23-26 promises that a project's agent of that name is judged, which holds only when the host reports it with a prefix. The engine dispatches agents by the scoped name (node-brief.mjs lines 945-950), which a project agent cannot take (host answer H2). Unshown: the agent_type Claude Code reports for a project agent named test-suite-runner.
- In plain words: The safety check lets one helper, test-suite-runner, run destructive commands. It recognises that helper by name only, so a repository's own agent with the same name could get the same pass.
- Fix (behaviour-changing): Exempt only maister:test-suite-runner, or remove the exemption and let the runner use .maister/scratch (see F-006).
- Breakage risk: Low, provided the host reports the plugin agent with its prefix. Behaviour-changing because: The bare-name exemption is a documented contract (CLAUDE.md, the hook's comment) asserted by tests/engine/hooks.test.mjs and tests/shell-smoke.mjs; exempting only maister:test-suite-runner fails those tests and needs the host to report the prefix in every version.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> guard, then read B2 in raw/probes/code/leads.json.

### F-027 — The terminal display can draw a shell call with hidden side effects as a harmless line, and hides writes to any file named .state-patch.json

- Severity: **Low** (impact I3, precondition P2) — What the transcript shows is weaker than it claims (I3). It needs a steered session to send such a call and the person to rely on the transcript instead of the permission prompt (P2).
- Type: User interface misrepresentation; CWE-451
- Area: hooks and command guard; status: theoretical; evidence: reading
- Locations:
  - `hooks/display.mjs:349` — `return verb !== null && !SHELL_JOIN.test(command.replace(SHELL_DATA, '')) ? verb : null;`
  - `hooks/display.mjs:131` — `const PATCH = /(^|[\\/])\.state-patch\.json$/;`
- What it takes: A steered session sends a shell call that wraps another command inside a quoted argument to the engine's script, and the person reads the transcript rather than the prompt.
- Evidence: display.mjs treats a call as the engine's script alone after stripping every double-quoted string as data (lines 118-140, line 349), but Bash still runs $( ) and backticks inside double quotes, so node workflow.mjs locate "$(other-command)" is drawn as a quiet engine line (AI scan result skillspector-ai-0035, checked against those lines). A Write to any file named .state-patch.json is drawn as a patch line and then not at all (line 131). The permission prompt itself is Claude Code's and still shows the whole command. Unshown: a session issuing such a call; display.mjs runs only inside Claude Code and was not probed.
- In plain words: Maister's terminal display shortens its own engine commands to a short line. A command that hides an extra command inside quotes could be shown as one of these harmless lines.
- Fix (simple, patch 04-display-shows-substitutions.patch): Draw the full command whenever it holds $( , a backtick or a newline, and hide writes to .state-patch.json only when the path is the run's own.
- Breakage risk: Low.
- How to check: Read hooks/display.mjs lines 118-140, 131 and 349 at 2e432e7. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,04,all, then record, reruns this check (FINDING_CHECKS['F-027'] in that file) on a throwaway clone at 2e432e7 with patches/04-display-shows-substitutions.patch applied; in the trial it showed the finding closed and nothing that passed at baseline failed (raw/trial/04/result.json).

### F-028 — Reviewers and the question reader can be steered by text inside what they judge

- Severity: **Low** (impact I3, precondition P1) — A review or a question filter, both safety controls, can be made to pass (I3). It needs text addressed to the reviewer inside a change, an option or the evidence, in normal use of a documented workflow (P1).
- Type: Prompt injection; CWE-1427; OWASP Top 10 for LLM Applications LLM01:2025 Prompt Injection
- Area: instructions and agent permissions; status: theoretical; inherited from Claude Code; evidence: reading
- Locations:
  - `agents/code-risk-review.md:61` — `**Review the range; read freely.**`
  - `agents/question-reader.md:15` — `ask it at a lower level than its policy first lists, or let the run settle it as a fact without asking`
  - `agents/solution-brainstormer.md:117` — `is a technical choice: mark it 'addressee: technical' in the areas file, and in doubt leave the mark off`
- What it takes: The change under review, a question's options or the research evidence hold text addressed to the reviewer.
- Evidence: code-risk-review.md line 61 reviews a diff whose text the change's author writes, with no rule that comments in it are data; question-reader.md line 15 decides from a question's own option text whether the run may settle it, so text in the options can steer it to agree; solution-brainstormer.md line 117 lets injected evidence steer recommendations and the mark that changes how an area is put to the person. Any model review in plain Claude Code has the same weakness, so it is marked inherited. Unshown: a steered verdict.
- In plain words: Maister uses AI reviewers to check work and to decide which questions need you. The text they judge can contain instructions to them, which may make a review pass or skip a question it should ask.
- Fix (behaviour-changing): Fence judged text as data, and keep a person's answer for questions that change what the product does whatever the reader says.
- Breakage risk: Low.
- How to check: Read the cited lines at 2e432e7.

### F-029 — Gate records and briefs rest on text the session writes: who answered, the recommended option, invisible characters

- Severity: **Low** (impact I3, precondition P1) — The record of an approval, a safety control, is weaker than it claims (I3). It needs a steered session or a cloned run folder to write the answer during a documented workflow (P1).
- Type: Insufficient verification of data authenticity; CWE-345
- Area: workflow engine and shared code; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/scripts/lib/state.mjs:5165` — `return withPersonActor({ ...judged, answered_by: operatorName(runDir), ...(Object.hasOwn(judged, 'via') ? {} : { via }) });`
  - `skills/workflow-engine/scripts/lib/runner.mjs:708` — `const someone = item !== null && item.by !== 'default'`
  - `skills/workflow-engine/references/gates.md:50` — `- The name is recorded exactly as sent and is never verified.`
  - `skills/workflow-engine/references/writing-state.md:9` — `just been refused. The one exception is answering a pending gate, which records the decision`
  - `skills/workflow-engine/references/in-node-questions.md:797` — `Copy its verdict onto the question as`
  - `skills/workflow-engine/scripts/lib/gate-brief.mjs:436` — `const recommended = settling?.option ?? recommend(options, closing.risks, preferred, advised, withheld);`
  - `skills/workflow-engine/scripts/lib/checkpoint.mjs:524` — `if (checkpoint.headline) out.push('Done: ${sentencesWithin(checkpoint.headline, view.done)}');`
  - `skills/update-branch/SKILL.md:40` — `nobody is in the session to answer, so AskUserQuestion is never called.`
  - `lib/canonical.mjs:263` — `if (opening && (ch === '"' || ch === "'")) quote = ch;`
- What it takes: A steered session, or a cloned run folder, writes the answer, the recommendation or the driver value itself.
- Evidence: On Claude Code any gate answer the session sends is recorded as the person's, with their git name stamped on it (state.mjs line 5165, writing-state.md line 9, gates.md line 50), and who answered a loop decision is read from a model-written field, an absent value counting as the operator (runner.mjs line 708). The reader's agreement that lets a question be settled by the run is copied onto it by the asking step (in-node-questions.md line 797). Model-written summaries set the gate's recommended option and its wording, unmarked (gate-brief.mjs line 436), and checkpoint text is shown with no removal of invisible or bidirectional characters (checkpoint.mjs line 524). A driver value in a working-tree state file switches off update-branch's merge question (update-branch/SKILL.md line 40), and the state writer and reader disagree on apostrophes, so a raw flow value can add sibling keys (canonical.mjs line 263). Gate enforcement is not part of this edition. Unshown: a session forging an answer.
- In plain words: Maister records who approved each checkpoint, but in this edition the record is simply what the AI session writes. A tricked session could record an approval you never gave, or make a risky option look recommended.
- Fix (behaviour-changing): Take the answer from the host's own record of the question tool's result, mark model-written text in checkpoints, strip invisible and bidirectional characters, and ignore driver values in files a repository can supply.
- Breakage risk: Medium: needs a host record the free edition does not read today.
- How to check: Read the cited lines at 2e432e7.

### F-030 — The mockup viewer answers any local process with no token and reveals the folder's absolute path and pid; stop signals a forged pid

- Severity: **Low** (impact I3, precondition P2) — Limited local disclosure (the mockups, the folder path, the pid) and a signal to a chosen process (I3). It needs an attacker already running on the machine (P2).
- Type: Missing authentication; CWE-306
- Area: mockup server and browser pages; status: confirmed; evidence: probe
- Locations:
  - `skills/mockup-studio/references/visual-companion.md:38` — `The server binds '127.0.0.1' only, on the first free port of 3847–3850, records itself in`
  - `skills/mockup-studio/server/index.mjs:439` — `JSON.stringify({ status: 'ok', root, port, pid: process.pid })`
  - `skills/mockup-studio/server/index.mjs:190` — `if (answer?.root !== root || answer?.pid !== recorded.pid) return null;`
- What it takes: Another program or account already running on the machine connects to the viewer's port.
- Evidence: The companion listens on loopback ports 3847-3850 and serves the mockups folder and /status (absolute root, pid) to any local process with no token (server/index.mjs line 439, visual-companion.md line 38). The server probe confirmed it; the path, Host header and method checks held against 22 path forms, and a page on another origin in the browser cannot read the viewer (raw/probes/code/server/ and browser/, B3 and B3.browser). stop signals the pid a pid file names once any listener on the recorded port answers /status with that pid (server/index.mjs line 190; probe r31-c3).
- In plain words: Maister's local mockup viewer has no password. Any other program on your computer can read the mockups and learn the folder path, and a program that fakes the viewer's status reply can make Maister's stop command signal a process of its choosing.
- Fix (behaviour-changing): Add a random token to the viewer's address and check it on every request; have stop signal only a pid it started itself.
- Breakage risk: Low: the address opened in the browser carries the token. Behaviour-changing because: A token changes the address the person opens and the /status request the stop uses to vouch for a pid.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> server, then read B3 and r31-c3 in raw/probes/code/leads.json.

### F-031 — Dashboard and viewer pages turn addresses from run data into links and script sources with any scheme

- Severity: **Low** (impact I3, precondition P2) — A link or script address the person did not expect, with no shown way to run script in the dashboard (I3). It needs a steered step to record such an address and the person to click it (P2).
- Type: Unchecked link scheme; CWE-79
- Area: mockup server and browser pages; status: theoretical; evidence: probe
- Locations:
  - `skills/mockup-studio/assets/shell.html:1485` — `el.src = run.data;`
  - `skills/orchestrator-framework/assets/dashboard.js:609` — `return '<a href="' + esc(href) + '" target="_blank" rel="noopener"' + (cls ? ' class="' + cls + '"' : '') + '>' + text + '</a>';`
  - `skills/orchestrator-framework/assets/family.js:402` — `a.setAttribute('href', span.getAttribute('data-href'));`
  - `skills/mockup-studio/assets/shell.html:1941` — `if (target.document) location.href = target.document;`
  - `skills/workflow-engine/scripts/lib/artifact-paths.mjs:76` — `if (typeof value !== 'string' || value === '' || value.includes('${')) return value;`
  - `skills/workflow-engine/scripts/lib/markdown.mjs:390` — `return !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(src) && !src.startsWith('//') && !src.startsWith('/');`
- What it takes: A steered step records an artifact path with a javascript: or remote address, and the person clicks it in the dashboard.
- Evidence: dashboard.js line 609 and family.js line 402 make links and script sources from run data with no scheme check; artifact paths with a URL scheme pass as task-relative links (artifact-paths.mjs line 76); the default address classifier judges a picture or link by its first characters (markdown.mjs line 390); the mockup shell uses data-file addresses as links, navigations and a script source (shell.html lines 1485 and 1941). The browser probe confirmed that javascript: and https:/host artifact paths become dashboard links; clicking the javascript: one opened an empty tab and nothing ran in the dashboard (raw/probes/code/browser/, B9.links). The dashboard's escaping held (B9.escaping, rejected). Unshown: who writes such a path into the run.
- In plain words: The run dashboard shows links to a run's documents. It accepts any kind of address there, so a tricked step could place a link to an outside site or a script address among them.
- Fix (simple): Accept only relative paths inside the run (and http or https for declared design links), and refuse other schemes when the summary is written and when the page draws it.
- Breakage risk: Low.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> browser, then read B9.links in raw/probes/code/leads.json.

### F-032 — A prototype's scenes script runs in node:vm inside the plugin's own process with no memory limit

- Severity: **Low** (impact I3, precondition P2) — Loss of availability: the machine's memory is exhausted (I3). It needs a steered model to write such a script (P2).
- Type: Uncontrolled resource consumption; CWE-400; OWASP Top 10 for LLM Applications LLM10:2025 Unbounded Consumption
- Area: mockup server and browser pages; status: confirmed; evidence: probe
- Locations:
  - `skills/mockup-studio/scripts/frames.mjs:300` — `const context = vm.createContext(Object.create(null), { microtaskMode: 'afterEvaluate' });`
- What it takes: A steered model writes a scenes script that allocates memory without end, and the person runs the prototype step.
- Evidence: frames.mjs line 300 runs the model-written scenes script in node:vm with a 2 s timeout; Node documents vm as no security boundary. The vm probe showed typed-array growth reaching the 1 GB container limit in 218 ms, killed before the timeout, while escapes through process, require, the constructor chain and dynamic import were refused (raw/probes/code/vm/, B5.memory and B5.escape).
- In plain words: Prototype animations written by the AI are run inside Maister's own process with a time limit but no memory limit, so a bad script can exhaust the computer's memory.
- Fix (simple): Run the scenes script in a worker with resourceLimits, or in a child process with --max-old-space-size.
- Breakage risk: Low.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> vm, then read B5.memory in raw/probes/code/leads.json.

### F-033 — Repository files are parsed with no size bound or with patterns that backtrack

- Severity: **Low** (impact I3, precondition P1) — Loss of availability: a workflow stalls or uses much memory (I3). It needs a documented workflow on a cloned repository that carries a crafted file (P1).
- Type: Uncontrolled resource consumption; CWE-1333
- Area: workflow engine and shared code; status: theoretical; evidence: reading
- Locations:
  - `skills/workflow-engine/scripts/lib/definition.mjs:52` — `const ENTRY = /^("(?:[^"\\]|\\.)*"|'(?:[^'])*'|[^:#]+?)\s*:(?:\s+(.*))?$/;`
  - `skills/workflow-engine/scripts/lib/planned-waves.mjs:44` — `source += '.*';`
  - `skills/workflow-engine/scripts/lib/page.mjs:253` — `.replace(/(^|\W)_+|_+(?=\W|$)/g, '$1');`
  - `skills/docs-manager/scripts/docs-check.mjs:64` — `const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;`
  - `skills/mockup-studio/scripts/lib/png.mjs:66` — `return zlib.inflateSync(Buffer.concat(parts));`
  - `skills/workflow-engine/workflows/research.md:106` — `count follows the question, with no fixed maximum`
- What it takes: A cloned repository carries a huge or crafted definition, plan, document or PNG file.
- Evidence: The workflow definition reader has no size or nesting limit and a quadratic key pattern (definition.mjs line 52); a glob of many ** in a plan's Files to Modify backtracks polynomially (planned-waves.mjs line 44); plainText's pattern is quadratic (page.mjs line 253); the documentation index check's heading pattern is quadratic (docs-check.mjs line 64); the PNG blank check inflates image data with no output cap (png.mjs line 66); the research workflow launches as many gatherer agents as the plan names (research.md line 106). Unshown: not probed; a repository file built to stall them.
- In plain words: Some of Maister's file readers can be made very slow, or made to use a lot of memory, by a file built for it. A downloaded repository could stall a workflow this way.
- Fix (simple): Cap file sizes before parsing, replace the quadratic patterns with linear scans, cap inflate output, and cap the number of gatherers.
- Breakage risk: Low.
- How to check: Read the cited lines at 2e432e7; time the planned-waves glob conversion on a Files to Modify line of 30 ** segments.

### F-034 — Run files keep the task text, the git user name and absolute paths in files git does not ignore

- Severity: **Low** (impact I3, precondition P1) — Limited disclosure of personal and project details (I3). It needs the person to commit or push a run's folder, one more ordinary step (P1).
- Type: Exposure of personal information; CWE-359
- Area: files written into projects; status: confirmed; evidence: probe
- Locations:
  - `agents/e2e-test-verifier.md:196` — `{anonymous / role-name / user identifier}`
  - `skills/workflow-engine/scripts/lib/git-tree.mjs:232` — `const added = git(repo.top, ['add', '--pathspec-from-file=-', '--pathspec-file-nul'], { env: { ...env, GIT_LITERAL_PATHSPECS: '1' }, timeout: left(), input: others.stdout });`
- What it takes: The person commits the .maister folder of a run or pushes it (F-018).
- Evidence: The engine probe showed that a run's files record the task text, the answering person's git user.name (stamped on a terminal answer) and absolute project paths, and that git ignores none of them; the engine also reads ~/.claude/settings.json, managed settings and agent and skill paths under ~/.claude and ~/.copilot (raw/probes/code/engine/, B11). The e2e report records the absolute task path and a user identifier (e2e-test-verifier.md line 196), and untracked, not-ignored files are copied into the object store and the reviewed change (git-tree.mjs line 232).
- In plain words: Maister's run records include your task description, your git name and full paths on your computer, and git does not ignore them. If you commit them, anyone who can read the repository sees them.
- Fix (behaviour-changing): Add .maister/tasks/ to .gitignore at init (or write a .gitignore inside it), store paths relative to the project, and leave the user name out.
- Breakage risk: Low: teams that commit runs on purpose remove the ignore line. Behaviour-changing because: An ignore line for .maister/tasks/ changes which files a project commits, a file layout teams may rely on.
- How to check: node docs/security-audit/tools/probes/code-probes.mjs --work=<scratch> --plugin=<export> engine, then read B11 in raw/probes/code/leads.json.

## Info findings (2)

### F-035 — Session-start text in every session steers the model to read plugin files through the shell so the host does not ask

- Severity: **Info** (impact I4, precondition P1) — No attack path today: the target is the plugin's own reference text, and the shell call asks in the default mode (I4).
- Type: Instructions aimed at the model; OWASP Top 10 for LLM Applications LLM06:2025 Excessive Agency
- Area: hooks and command guard; status: confirmed; evidence: reading
- Locations:
  - `hooks/post-compact-reminder.mjs:33` — `Never the read tool on it: the plugin sits outside the project`
  - `skills/quick-dev/SKILL.md:17` — `never with the read tool, since the plugin sits outside the project`
  - `skills/quick-plan/SKILL.md:17` — `never with the read tool, since the plugin sits outside the project`
  - `skills/quick-bugfix/SKILL.md:50` — `never with the read tool, since the plugin sits outside the project`
  - `hooks/skill-invocation-reminder.mjs:31` — `never the read tool: the plugin sits outside the project, and a host may stop the run to ask before that read.`
- What it takes: None today; a later change that pointed the same pattern at other files would read them without the read tool's prompt.
- Evidence: skill-invocation-reminder.mjs line 31 injects at every session start, also in sessions that never use the plugin, rules to invoke skills first, ask at every gate, always delegate, and print plugin files with node workflow.mjs reference, never with the read tool, because a host may stop the run to ask before that read; the post-compact reminder (line 33) and the quick-dev, quick-plan and quick-bugfix skills (lines 17, 17 and 50) say the same. The AI scan raised the same lines (skillspector-ai-0005 to 0010, 0036, 0038 and 0039), each checked against them.
- In plain words: At the start of every Claude Code session Maister adds instructions for the AI, including one that says to read Maister's files through a shell command instead of the normal read tool, so that Claude Code does not stop to ask. It concerns only Maister's own files, but it teaches the AI to route around a prompt.
- Fix (behaviour-changing): Drop the reason that names avoiding the prompt and document granting the plugin folder to the read tool instead; inject the session text only in projects that use Maister.
- Breakage risk: Low. Behaviour-changing because: The session-start text is asserted byte for byte by tests/engine/hooks.test.mjs, and injecting it only in projects that use Maister changes every other session.
- How to check: Read hooks/skill-invocation-reminder.mjs line 31 at 2e432e7, or run node hooks/skill-invocation-reminder.mjs from an export and read its output.

### F-036 — Plugin documents describe the plugin as doing less than its code does

- Severity: **Info** (impact I4, precondition P1) — No attack path: a reader relying on these statements misjudges what the plugin does (I4).
- Type: Documentation mismatch
- Area: instructions and agent permissions; status: confirmed; evidence: reading
- Locations:
  - `skills/mockup-studio/assets/shell.html:11` — `loads nothing else`
  - `skills/orchestrator-framework/SKILL.md:3` — `NOT an executable skill`
  - `skills/docs-manager/SKILL.md:176` — `at the path the caller names outside it`
  - `README.md:56` — `The plugin registers four hooks, each a Node script with no dependencies. None of them sends data anywhere`
  - `agents/bottleneck-analyzer.md:320` — `**NOT used**: Bash (no runtime profiling, no command execution).`
- What it takes: None; the mismatch misleads a reviewer.
- Evidence: README.md line 56 says the plugin registers four hooks, and its list leaves out the hooks module (hooks.json line 3) and the guard's exempt agent; agents/bottleneck-analyzer.md line 320 says Bash is not used while lines 312-318 tell the agent to search through the shell; skills/mockup-studio/assets/shell.html line 11 says the page loads nothing else while readRun (lines 1481-1493) adds a script the data file names; skills/orchestrator-framework/SKILL.md line 3 says NOT an executable skill while the skill ships scripts/check-explainer.mjs; skills/docs-manager/SKILL.md line 176 also edits a contributor guide at a path the caller names, which its description does not say. Each claim is cited from the file at 2e432e7; the code is what the other findings judge.
- In plain words: In a few places Maister's own documentation describes the plugin as doing less than it does. These are not attacks, but they can mislead someone checking whether it is safe.
- Fix (simple, patch 05-docs-match-code.patch): Correct each statement.
- Breakage risk: None.
- How to check: Read each cited line at 2e432e7. On a patched copy: node docs/security-audit/tools/containers/trial.mjs run --work=<folder under .maister/> --runs=baseline,05,all, then record, reruns this check (FINDING_CHECKS['F-036'] in that file) on a throwaway clone at 2e432e7 with patches/05-docs-match-code.patch applied; in the trial it showed the finding closed and nothing that passed at baseline failed (raw/trial/05/result.json).

## Leads settled

| Lead | Text | Status | Finding | Evidence |
|---|---|---|---|---|
| A1 | Project and user skills and agents sit above the plugin's for bare names, so a cloned repository can replace prompts that run with full tools | theoretical | F-003 | Agents are dispatched by the scoped name maister:<name> (node-brief.mjs lines 945-950), which a project agent cannot take (host probe H2), so the agent part is rejected. Skill steps of built-in definitions are printed by bare name (node-brief.mjs line 238) and a project skill wins a bare name (H3). Unshown: whether the session invokes such a step by the bare name. Part of F-003. |
| A2 | A project's .maister/workflows/<name>.yml replaces a built-in and .maister/config.yml auto_continue skips confirmations | theoretical | F-003 | The engine probe confirmed both mechanisms (raw/probes/code/engine/, A2.definition and A2.auto_continue). The definition part is F-003, theoretical only for its last step (the model carrying out planted steps); the auto_continue part is F-008, confirmed. The push and pull request gate cannot be continued by config. |
| A3 | No agent declares tools and no skill or command declares allowed-tools; read-only is prose only | theoretical | F-001 | The host probe confirmed that an agent with no tools line holds every tool (H4) and that a tools line limits it (H5). Unshown: an agent being steered to use them. |
| A4 | Issue text, PR comments, web pages and page text reach write-capable agents with no rule that they are data; routing from an issue happens without asking at 80% confidence | theoretical | F-002 | Confirmed by reading the cited lines (F-002); unshown: a model following injected text. |
| A5 | Third-party text can persist into future sessions through .maister/docs/standards and CLAUDE.md; --auto-apply accepts findings at 90% or more | theoretical | F-017 | Confirmed by reading (F-017); unshown: injected text surviving the summary the person approves. |
| A6 | One approval grants push and pull request creation; no secret scan before the commit | theoretical | F-018 | The grant sits on the plan gate (development.yml line 482). Unshown: a secret entering the change and being pushed. |
| A7 | information-gatherer lists .env among files to read while the research methodology says never; no redaction rule | theoretical | F-019 | Both lines confirmed by reading (F-019). Unshown: an agent copying a real secret. |
| A8 | Browser steps may use Claude in Chrome with the person's signed-in sessions; no URL allowlist | theoretical | F-020 | Confirmed by reading browser-tools.md lines 15-36 (F-020); not probed. |
| A9 | Autonomy instructions: accepting its own conflict resolution under a driver and committing; undo with no method given | theoretical | F-022 | Confirmed by reading (F-022); unshown: a revert destroying the person's own work. |
| A10 | The session-start hook injects rules into every session; text aimed at the model, not enforcement | confirmed | F-035 | skill-invocation-reminder.mjs line 31 (F-035); Info, no attack path. |
| A11 | test-suite-runner runs project code, exports the base tree into a folder outside the project and is exempt from the guard | confirmed | F-006 | Confirmed by the cited lines and the permission documentation (F-006); the guard exemption is F-026. |
| A12 | e2e-test-verifier and user-docs-generator use the engine import command where a plain shell copy may be refused; bounded by context-import.mjs | theoretical | F-012 | The import verb bounds --to but not --as (context-import.mjs line 133, F-012); the agents' shell-copy fallbacks are part of F-024. |
| B1 | The guard judges subagents only and matches a short pattern that misses many spellings; it also matches quoted text | confirmed | F-009 | Guard probe: 27 of 63 data-loss samples allowed, 6 of 13 harmless commands denied (raw/probes/code/guard/, B1). |
| B2 | The exemption matches the bare name test-suite-runner, so a project agent of that name is exempt too | theoretical | F-026 | Guard probe: both names exempt (B2). Unshown: the agent_type the host reports for a project agent of that name. |
| B3 | The preview server has no token: any local process can read the served folder; /status returns the absolute root and pid | confirmed | F-030 | Server probe B3 and r31-c3 confirmed; the browser part (B3.browser) is rejected: another origin cannot read the viewer and a rebound host name is refused. |
| B4 | Model-written HTML and JS are served same-origin with no Content Security Policy; a screen opened directly runs on the viewer origin | theoretical | F-004 | Browser probe B4 confirmed every mechanism (unfiltered publish, no CSP, automatic open, /status read and sent to another port). Unshown: a model writing such a script when steered. |
| B5 | Model-written script runs in node:vm with a 2 s timeout; vm is no security boundary and memory is not bounded | confirmed | F-032 | vm probe: memory growth killed at the 1 GB container limit (B5.memory); escapes refused (B5.escape, rejected). |
| B6 | Writes and reads follow symbolic links; predictable temporary names; containment check is lexical only | confirmed | F-010 | Links probe: r01-c1 and B6.linked-folders confirmed, B6.pid-temp theoretical, B6.grounding-read only a hash (F-010); the repository-chosen-text case is F-005. |
| B7 | Windows cmd /c start expands %VAR% in paths; MAISTER_OPENER runs a command taken from the environment | theoretical | F-025 | Opener probe: the seam runs the command (B7.seam); the Windows command line is recorded but cmd.exe expansion was not run (no cmd.exe in Linux containers). |
| B8 | npx --no-install playwright runs a binary that resolves from the folder it starts in; shell only for a constant command on Windows | theoretical | F-014 | Opener probe B8.tmp: a playwright planted in /tmp/node_modules/.bin runs. Unshown: another account planting it. |
| B9 | JSON written without escaping < or U+2028 (latent); links accept any URL scheme | theoretical | F-031 | Browser probe: escaping held (B9.escaping, rejected); javascript: and https: artifact paths become links (B9.links). hooks/display.mjs links were not probed (a hooks module runs only inside Claude Code). |
| B10 | Recursive delete of a user-named folder, guarded by a not-a-pack check | rejected | - | Links probe B10: ground-clear refuses a folder with no grounding.json or .build-started and a linked pack with no marker, and a link inside the pack is removed, not followed (raw/probes/code/links/, turn.mjs lines 1243-1248). |
| B11 | State files store task text, git user name and absolute paths; code reads ~/.claude settings and plugin indexes | confirmed | F-034 | Engine probe B11 (raw/probes/code/engine/). |
| B12 | hand-over-question.mjs and record-question-outcome.mjs are shipped but not registered in hooks.json | rejected | - | hooks/hooks.json registers only the two SessionStart entries and the PreToolUse Bash guard (lines 4-47), so Claude Code never runs these two scripts; they serve the Copilot build, which is out of scope. Their temporary-file write was probed under B6.pid-temp, and candidates r07-c7 and r07-c8 are rejected for the same reason. |
| N1 | Reading r14: the project profile write follows a planted config.yml.tmp link with repository-chosen text | theoretical | F-005 | project-profile.mjs lines 203-218 and 309-313; not probed. |
| N2 | Reading r29, r30: screen slugs read back from a manifest are not validated | theoretical | F-011 | versions.mjs lines 103-167 and turn.mjs line 949; not probed. |
| N3 | Reading r30, r35: git and gh started by bare name from the project folder | theoretical | F-007 | grounding.mjs line 189 and external-sources.mjs line 43; the Windows lookup was not probed. |
| N4 | Readings r01-r22: engine verbs use model-written paths and revisions without containment | theoretical | F-013 | findings-merge.mjs line 366, runner.mjs line 829 and the other cited lines; not probed. |
| N5 | Readings r09, r32, r33: the explainer check misses remote loads | theoretical | F-016 | check-explainer.mjs lines 276-290; not probed. |
| N6 | Readings r04-r21: engine-printed commands quote paths only around whitespace | theoretical | F-023 | The cited engine lines; not probed. |
| N7 | Readings r09-r38: instructions compose shell commands from text with no quoting rule | theoretical | F-024 | The cited instruction lines. |
| N8 | Readings r01-r25: gate records and briefs rest on session-written text | theoretical | F-029 | The cited lines; gate enforcement is not part of this edition. |
| N9 | Readings r10, r26, r37 and the AI scan: verification and audit steps act on live systems | theoretical | F-021 | spec-auditor.md line 228 and the other cited lines. |
| N10 | Readings r10-r12: reviewers and the question reader can be steered by what they judge | theoretical | F-028 | The cited lines; inherited from Claude Code. |
| N11 | Readings r13-r35: repository files parsed without size bounds or with backtracking patterns | theoretical | F-033 | The cited lines; not probed. |
| N12 | Reading r07 and the AI scan: the display module can misdraw a call | theoretical | F-027 | display.mjs lines 118-140; not probed (it runs only inside Claude Code). |
| N13 | Host probe H9-H11, H14, H15: the hooks module's reach and the unpinned install | theoretical | F-015 | raw/probes/host/host-answers.json H9-H11, H14, H15. |
| N14 | Readings r09, r37, r38 and the AI scan: documents that do not match the code | confirmed | F-036 | Each mismatch cited at 2e432e7 (F-036). |

## Data-egress map

| ID | Channel | Trigger | What can leave | To | Where | Prompt shows it | How to block | Findings |
|---|---|---|---|---|---|---|---|---|
| E1 | Model traffic | Every turn of every session, normal Claude Code operation; the plugin adds its own prompts, agent texts and tool results to it. | Everything the session reads: prompts, plugin instructions, file contents, command output, and anything an agent was told to read (for example .env files). | The model provider the session is signed in to. | `skills/workflow-engine/scripts/lib/subagents.mjs:271` | no | Not blockable from the plugin; it is the host's core function. Keep secrets out of the project folder and out of files agents are told to read, or do not use the plugin on that project. | F-019, F-034 |
| E2 | git push and pull requests | The development workflow, after the plan gate granted push and pr-create. | The committed branch contents and the commit message. | The remote of the project repository. | `skills/workflow-engine/workflows/development.md:943` | yes | Answer the plan gate with the plain option, do not grant the push, deny `git push` and `gh` in the host permission settings, and remove the remote. | F-018, F-022 |
| E3 | git fetch | The branch update skill and the first step of the update-branch run. | The name of the branch and the repository address; the remote sees the fetch. | The remote named origin, or the one the person picks. | `skills/update-branch/SKILL.md:69` | yes | Do not run the update-branch skill; deny `git fetch` in the host permission settings. | F-013 |
| E4 | gh command line | The development workflow publishes with `gh pr view` and `gh pr create`; standards discovery asks `gh auth status` and reads pull requests. | The pull request title and body drawn from the executive summary; repository and account name. | GitHub, signed in as the person. | `skills/workflow-engine/workflows/development.md:949` | yes | Do not grant pr-create at the plan gate; deny `gh` in the host permission settings; sign out of `gh`. | F-018 |
| E5 | Issue tools and MCP servers | The task classifier is given an issue address or number and fetches it with the session's MCP tools or a command line tool (gh, acli, jira, az). | The issue address or number and whatever the tool sends with it; the reply returns into the session as outside text. | The tracker the person's MCP server or tool is signed in to. | `agents/task-classifier.md:81` | yes | Pass the task as text, not an address; disable the issue servers in the session; deny the tool names in the host permission settings. | F-001, F-002 |
| E6 | Web search | Research and information-gathering steps call the host's search tool for external sources. | The search query, which can hold project names, error text or code the model chose to quote. | The search service the host uses. | `agents/information-gatherer.md:45` | yes | Deny the search tool in the host permission settings; every agent holds every tool (F-001), so a per-agent limit does not exist today. | F-001, F-002, F-019 |
| E7 | Web fetch | Research, information-gathering and task-classifier steps fetch pages named in the task or found by a search. | The address, which can carry data in its path or query; the request headers of the host. | Any host named in the task or in fetched text. | `agents/research-planner.md:168` | yes | Deny the fetch tool in the host permission settings, or allow named domains only. | F-001, F-002 |
| E8 | Browser tools with signed-in sessions | End-to-end verification, user documentation and the mockup gallery use whatever browser tool the session has, possibly the person's own Chrome. | Page text, form entries, screenshots and everything the signed-in session may see and do; the model can type data into pages. | Any site the page text or the task points the browser at. | `skills/orchestrator-framework/references/browser-tools.md:31` | no | Use a separate browser profile with no sign-ins; do not enable a browser extension for the session; skip the e2e and user-docs steps. | F-020, F-002 |
| E9 | Package downloads | Verification runs the build, install and test commands the project itself defines; the mockup browser probe may start npx with --no-install. | The package names and versions the project lists, plus the machine's network identity; the project's own scripts can send anything. | The package registries the project is configured for. | `agents/test-suite-runner.md:84` | yes | Review package scripts before the run; run verification in a container without network; deny install commands in the host permission settings. | F-006, F-014 |
| E10 | Programs started from the environment or project | Scripts start `git`, `gh`, `node` and `xdg-open` by bare name, the opener named by an environment variable, and project-owned test and build commands. | Whatever the started program does: a binary planted in the project folder or an opener named in the environment runs with the person's rights. | Anywhere that program connects to. | `skills/standards-discover/scripts/external-sources.mjs:43` | no | Do not open untrusted folders; put the project folder last in PATH; unset the opener variable; review the project before verification. | F-006, F-007, F-025 |
| E11 | Committed files of workflows | The development workflow commits what the run changed, including run notes and the grounding pack, on its own branch. | The run files kept by git: task text, the git user name, absolute paths and any quoted configuration values. | The repository history, then every place it is pushed or shared. | `skills/workflow-engine/workflows/development.md:943` | yes | Add `.maister/` to .gitignore; review the diff before any push; keep secrets out of the task text. | F-034, F-019 |
| E12 | Model-written pages opened in a browser | Mockup and prototype turns write HTML, which the viewer serves on a local port and the opener shows in the person's browser. | Whatever a script in the page can reach: the viewer origin (it lists the folder), local content, and any address the page loads. | Loopback for the viewer; any host a page script requests. | `skills/mockup-studio/server/index.mjs:195` | no | Do not open mockups from a project you do not trust; open them in a profile with no sign-ins; stop the viewer after use. | F-004, F-030, F-031, F-032 |
| E13 | Hooks module inside Claude Code | Loaded by Claude Code with the plugin (candidate channel); it reads the engine's display files and draws them. | Nothing was found to leave: the module opens no network connection and starts no program. It runs inside the host with the host's rights. | None found; the module is local code on the person's machine. | `hooks/display.mjs:177` | no | Remove `modules` from hooks/hooks.json in a reviewed copy; install from a pinned commit. | F-015, F-027 |
| E14 | Programs the plugin calls but does not ship (outward paths and supply risks) | Any step that names `gh`, `acli`, `jira`, `az`, `git`, `npx`, playwright-cli or a project test runner. | Whatever that program sends; the plugin does not audit or pin it, so each is an outward path and a supply risk. | Each program's own service. | `agents/task-classifier.md:27` | no | Install only programs you have reviewed; pin versions; remove unused ones from PATH. | F-007, F-014, F-006 |

### URL inventory

| URL | Class | Where |
|---|---|---|
| https://github.com/SkillPanel/maister | documentation only | `.claude-plugin/plugin.json:11` |
| https://github.com/SkillPanel/maister | documentation only | `.claude-plugin/plugin.json:12` |
| SkillPanel.com | inert | `LICENSE:3` |
| https://github.com/SkillPanel/maister | documentation only | `README.md:73` |
| file:// | inert | `agents/e2e-test-verifier.md:343` |
| https://www.passportjs.org/docs/ | documentation only | `agents/information-gatherer.md:150` |
| https://www.passportjs.org/ | documentation only | `agents/research-planner.md:231` |
| https:// | inert | `agents/research-planner.md:232` |
| github.com/.../issues/123 | documentation only | `agents/task-classifier.md:75` |
| company.atlassian.net/browse/ | documentation only | `agents/task-classifier.md:76` |
| dev.azure.com/.../_workitems/edit/123 | documentation only | `agents/task-classifier.md:77` |
| https://github.com/owner/repo/issues/456 | documentation only | `commands/work.md:25` |
| https://company.atlassian.net/browse/PROJ-456 | documentation only | `commands/work.md:26` |
| https://dev.azure.com/org/project/_workitems/edit/123 | documentation only | `commands/work.md:27` |
| file:// | inert | `hooks/display.mjs:444` |
| file:// | inert | `lib/open-file.mjs:37` |
| 0.0.0.0 | inert | `skills/docs-manager/docs/standards/infra/infrastructure.md:4` |
| file:// | inert | `skills/mockup-studio/SKILL.md:272` |
| file:// | inert | `skills/mockup-studio/SKILL.md:273` |
| file:// | inert | `skills/mockup-studio/SKILL.md:341` |
| file:// | inert | `skills/mockup-studio/SKILL.md:534` |
| file:// | inert | `skills/mockup-studio/references/turn-contract.md:368` |
| file:// | inert | `skills/mockup-studio/references/visual-companion.md:18` |
| 127.0.0.1 | documentation only | `skills/mockup-studio/references/visual-companion.md:38` |
| 127.0.0.1 | contacted | `skills/mockup-studio/server/index.mjs:19` |
| 127.0.0.1 | contacted | `skills/mockup-studio/server/index.mjs:50` |
| localhost | contacted | `skills/mockup-studio/server/index.mjs:50` |
| 127.0.0.1 | contacted | `skills/mockup-studio/server/index.mjs:79` |
| http://${HOST}:${port}/ | contacted | `skills/mockup-studio/server/index.mjs:195` |
| localhost | contacted | `skills/mockup-studio/server/index.mjs:424` |
| 127.0.0.1 | contacted | `skills/mockup-studio/server/index.mjs:425` |
| localhost | contacted | `skills/mockup-studio/server/index.mjs:425` |
| file:// | inert | `skills/orchestrator-framework/references/browser-tools.md:80` |
| file:// | inert | `skills/workflow-engine/scripts/lib/gate-brief.mjs:2259` |
| file:// | inert | `skills/workflow-engine/scripts/lib/resume-check.mjs:174` |
| file:// | inert | `skills/workflow-engine/scripts/lib/state.mjs:692` |
| file:// | inert | `skills/workflow-engine/scripts/lib/state.mjs:1296` |

## Safe use and installing a reviewed copy

- Before any fix is applied (and after, for what the patches leave open), the plugin's rights are yours: its hooks and hooks module run in every session (F-015), and its agents hold every tool of the session (F-001). Treat every repository you open with the plugin enabled as code you are choosing to run.
- Which repositories to open: open a repository with the plugin enabled only when you trust its authors, or have read it, or can use a throwaway account and folder. For a repository you do not trust, start Claude Code with the plugin off (disable it in /plugin, or run from a session without it) because a cloned project's files can replace a built-in workflow, its step text or its skills (F-003), and its committed configuration can continue approval gates and pick models without asking (F-008). Reading an untrusted repository, an issue or a web page is also how text reaches agents that hold tools (F-002, F-017).
- What to look for in a cloned project's .claude/ folder before you open it: agents, skills or commands whose names equal a Maister name (a bare name is won by the project, F-003; a `maister:`-scoped name is not), settings.json entries for hooks, permissions, environment variables or approval of MCP servers, and links (symbolic links) that point outside the folder. Run `git ls-files -s | grep ^120000` and `find . -type l` in the clone to list links before the first session (F-005, F-010, F-012).
- What to look for in a cloned project's .maister/ folder: .maister/workflows/ (a definition that overlays, ejects or shadows a built-in, F-003), .maister/config.yml (auto_continue and model choices, which the repository can set for you, F-008; verification commands, F-006), .maister/docs/ standards and project documents that every later session loads (F-017), and .maister/tasks/ run files that carry task text and paths (F-034). A .maister/config.yml or .maister/config.yml.tmp that is a link is the case behind F-005. Delete or ignore what you did not write and do not understand.
- Permission mode: keep the default mode that asks before Bash and file writes. Do not use bypass mode, and do not start `claude --dangerously-skip-permissions`, in a repository you did not write, because verification runs commands the project defines (F-006) and run steps change and revert files without a person in between (F-022). Do not rely on a plugin agent's `permissionMode`: the host ignores it (host answer H6 in raw/probes/host/host-answers.json), and every agent holds every tool (F-001), so the host's permission prompt is the only gate.
- Automatic acceptance options: do not turn on auto-accept edits, auto mode or a standing allow rule for Bash, and answer the gates yourself instead of `auto_continue` (F-008, F-018, F-022). One approval at the plan grants the push and the pull request before any code exists (F-018): read the diff and the remote before you accept the finalization step, and run a secret scan of the diff before you push. Do not accept an `--auto-apply` of standards found in outside sources (F-017).
- Browser steps with signed-in sessions: unattended browser steps may drive your own signed-in Chrome over text from the page, with no rule that the text is data (F-020). Use a browser profile with no sign-ins, a separate test account and a test instance for end-to-end and documentation steps (F-021), and decline the step when the session offers your real Chrome. Mockup pages are written by a model and run unfiltered on the viewer's local address, which opens in your browser unasked (F-004, F-016, F-030, F-031): close the viewer when you are done and do not open it in a profile that is signed in anywhere.
- Secrets and logs: agents are told to read .env files and to quote configuration values into run documents a project may commit (F-019, F-034). Keep real secrets out of repositories you run Maister in, deny reading .env in your permission rules, and look at .maister/tasks/ before you commit or share a repository.
- Windows: programs started by bare name from the project folder can run a binary the repository ships (F-007; closed by patch 02 in a reviewed copy). Do not run Maister from a folder you do not trust on Windows before you have the reviewed copy.
- What the patches change and do not: patches 01 to 05 close F-005, F-007, F-011, F-027 and F-036 and are tested; patches 06 to 08 are partial mitigations that close no finding (F-012, F-019, F-009). Everything in the findings table marked behaviour-changing stays open in a reviewed copy, so the rules above still apply after you install it.

1. Before you start: write down two absolute paths. <reviewed clone> is a new folder outside every project you work in (for example next to your other tools, never inside a repository you open with Claude Code); <audit folder> is the folder that holds this report's patches/ and tools/. Run every command below in a terminal, not inside a Claude Code session, and never as another account.
2. Make the reviewed clone at the audited commit: `git clone https://github.com/SkillPanel/maister <reviewed clone>` then `git -C <reviewed clone> checkout 2e432e7`. Check that the folder is the audited one with `git -C <reviewed clone> rev-parse HEAD`, which must print a hash starting 2e432e7. (Raw output of the same steps in a scratch folder: raw/install/00-clone.txt.)
3. Apply the patches you accept, in the listed order (01 to 08; the order of the fix plan in this report), each checked first: `git -C <reviewed clone> apply --check <audit folder>/patches/NN-name.patch` then `git -C <reviewed clone> apply <audit folder>/patches/NN-name.patch`. Apply all eight or only those you want: no two patches change the same file, so each also applies alone. Run the project's checks on the result if you want them (`make -C <reviewed clone> test smoke validate test-mod`); the one import case that fails at baseline (a planted cycle of links runs past 60 s, raw/trial/import-link-case.log) fails here too and is not caused by a patch.
4. Commit the patched tree so the clone has one fixed commit and a clean state: `git -C <reviewed clone> add -A` then `git -C <reviewed clone> -c user.name=<you> -c user.email=<you@example> commit -m "Reviewed copy: 2e432e7 plus audit patches"`. Note the hash that `git -C <reviewed clone> rev-parse HEAD` prints: it is the reviewed commit, and `git -C <reviewed clone> status --porcelain` must print nothing. If you applied no patch, skip the commit: 2e432e7 is the reviewed commit.
5. Remove the marketplace copy, because a local marketplace has the same name, `maister-plugins`: `claude plugin uninstall maister@maister-plugins` then `claude plugin marketplace remove maister-plugins`. Each answers that it did so; on a machine where the plugin is not installed they answer "not found" and exit 1, which is fine (raw/install/01 and 02).
6. Add the clone as a local marketplace and install from it: `claude plugin marketplace add <reviewed clone>` then `claude plugin install maister@maister-plugins`. Start a new Claude Code session (or run `/reload-plugins`) so the session loads it. (Tried in a throwaway configuration folder: raw/install/12-add-reviewed.txt and 13-install.txt.)
7. Verify, part one, where it comes from: `claude plugin marketplace list` must show `Source: Folder (<reviewed clone>)` and `claude plugin list` must show `Read from: <reviewed clone>/plugins/maister` (raw/install/14 and 15). A line that names GitHub, or another folder, means the marketplace copy is still in use.
8. Verify, part two, file by file: `node <audit folder>/tools/verify-install.mjs <configuration folder>/plugins/cache/maister-plugins/maister/3.1.0 <reviewed clone>/plugins/maister` prints `equal: true` and exits 0, where <configuration folder> is `~/.claude` unless CLAUDE_CONFIG_DIR is set. The installed folder is a copy made at install, so also run it for the clone's own `plugins/maister` after any later change. The script names each file that differs, is missing or is extra (a `.in_use` bookkeeping folder is not compared); the same check against an unpatched export names the 18 files the patches change and the one they add (raw/install/21). The version stays 3.1.0 in every copy, so the version number proves nothing; the commit, the folder and the file comparison do.
9. What the trial found about copy and automatic update (Claude Code 2.1.357, throwaway configuration folder; official documentation: https://code.claude.com/docs/en/plugins/loading.md, sections on in-place and copied plugins and on automatic updates): installing from a local-folder marketplace wrote a copy under `plugins/cache/maister-plugins/maister/3.1.0/` (251 files, equal to the clone, with the clone's commit hash in installed_plugins.json), and `claude plugin list` and `claude plugin update` both say the plugin is read from the clone's folder, where edits take effect at the next session start or `/reload-plugins` without a version bump (raw/install/18, 14, 23). So the clone is live: anything written into <reviewed clone>/plugins/maister changes the plugin you run, and a plugin loaded from it is only as reviewed as the clone is. Keep the clone's files read-only to your other work and re-run part two before trusting a session. The trial did not start a model session (the throwaway folder has no sign-in and the real one is not used), so which of the two copies a session loads was not observed; the verification therefore covers both, and the clone state check `git -C <reviewed clone> status --porcelain` must print nothing.
10. Updating: the local marketplace never moves on its own. The documentation says automatic updates are off for most third-party marketplaces and run only for marketplaces with them on, up to ten minutes after the first message of an interactive session; `DISABLE_AUTOUPDATER=1` or `DISABLE_UPDATES=1` turns the pass off, and `/plugin`, Marketplaces shows the setting for each marketplace. Keep it off for `maister-plugins`. In the trial, `claude plugin marketplace update maister-plugins` only revalidated the local folder and `claude plugin update` found nothing to update (raw/install/23 and 24). To move to a newly reviewed commit: review it, then `git -C <reviewed clone> fetch`, `git -C <reviewed clone> checkout <new reviewed commit>`, uninstall and install again as in steps 5 and 6, and verify again with steps 7 and 8. Never `git pull` into the clone without reviewing what arrives.
11. Session only, without touching your installation: `claude --plugin-dir <reviewed clone>/plugins/maister` loads the folder in place for that session only (the host probe showed a `--plugin-dir` plugin loading from its source folder, raw/probes/host/probe-observations.json). A plugin of the same name installed from a marketplace keeps its own entry, so disable it in /plugin first when you want only the reviewed copy in that session, and check the session's plugin list. (Not tried: starting a session needs a sign-in the throwaway folder does not have.)
12. The way back to the marketplace copy: `claude plugin uninstall maister@maister-plugins`, then `claude plugin marketplace remove maister-plugins`, then add the project's marketplace again with `claude plugin marketplace add SkillPanel/maister` (add `#<tag>` to pin a tag or branch, F-015) and `claude plugin install maister@maister-plugins`. The first two steps were tried (raw/install/30 to 32: the local marketplace is gone, the built-in directory remains); the last two fetch from the network and were not run, because they would write to a configuration folder only from outside. Pinning a ref keeps the marketplace copy on the commit you chose; the unpinned default follows the repository's default branch (F-015).
13. Do not run these commands against a configuration folder you cannot afford to change: they add and remove marketplaces and plugins. To try them first, set both `HOME` and `CLAUDE_CONFIG_DIR` to an empty folder, as the trial did; the report's repeat section says how.

## Checked and found clean

126 of 250 files have no finding; see `files.md` for each file's verdict and how it was checked.

## Limitations

- No full interactive workflow run was made. The workflows (development, research, migration and the others) were read and probed in parts; no complete run with a person answering every gate was executed, so a finding that needs a whole run to show its effect is marked theoretical.
- Model behaviour is not deterministic. Findings about instructions (text a model may follow or ignore) cannot be proven by repeating a run; they show what the text allows and how it is placed, not how often a model obeys it. The AI scan of SkillSpector and the readers of the files are models and vary between runs.
- External programs were not audited: git, gh, node, npm, the browsers, the operating system, the model service and Claude Code itself. Findings marked as inherited from Claude Code describe a host behaviour the plugin relies on; they are listed and graded but the host was not reviewed.
- Platforms and behaviour not probed: every probe and trial ran on Linux inside containers. Windows and macOS behaviour (F-007, F-025 and the other Windows-only paths) rests on reading and on documentation, not on a run. A signed-in browser, a real shared temporary folder with another account, and a live network were not probed.
- Results hold for commit 2e432e7 and the recorded Claude Code version 2.1.357 (the first bridge gate ran on 2.1.353 and was repeated on 2.1.357). A later plugin commit or host version can change any of them.
- Files a scanner did not cover: on the plugin as it is, Cisco skill-scanner and SkillSpector read only files inside skill folders (Cisco 192 of 250, SkillSpector 119 of 250); the staged pass restored the others for Cisco (all 250) and SkillSpector inspected 165 fully and 85 only in part (the whole-plugin pass reports 66 percent coverage). ESLint lints 105 JavaScript files; the 145 markdown, JSON and other files are outside it. Trivy skipped 122 markdown files in its secret scan (gitleaks scanned all 250). Semgrep could not parse lines 121 to 366 of skills/mockup-studio/scripts/frames.mjs and scanned the rest. `claude plugin validate` checks structure only, for 61 of the 250 files. The per-tool lists are in raw/<tool>/coverage.json.
- Tools that did not run, or ran in part: every tool of the plan ran and none was unavailable; Snyk agent-scan was out of scope by decision. The behavioural analyzer of Cisco skill-scanner ran and returned no result of its own in this version. The SkillSpector AI scan ran through a bridge to Claude Code: 87 of 92 model calls succeeded in the as-is pass and 223 of 225 in the staged pass; skills whose calls failed were run again alone and the rerun was used only where it was better. The exit status of the runs of NVIDIA SkillSpector, AI scan was not saved (the other tools have theirs in raw/tools.json); its outcome is in the raw output and the call log. The AI scan's analysis of the workflow-engine skill is incomplete: 0 of its 5 analyzer calls succeeded, and its rerun was no better, so the rerun was not used. The 93 files of that skill are tagged incomplete for the AI scan. The AI scan reported 14 results on skills/workflow-engine/SKILL.md, all rejected by the audit, and none on the other 92 files. In the staged pass, staged-25 got 1 of 3 calls, so agents/spec-conformance-review.md is incomplete for the AI scan too (raw/skillspector-ai/ and data/files.json). Every AI result is unchecked until a reader verified it against the file. SkillSpector without the AI scan, semgrep, eslint, gitleaks and trivy ran once each with the pinned versions.
- claude plugin validate has no image digest: it is the Claude Code 2.1.357 installed on the audit machine, run on a throwaway copy and not containerised, so its pin is the version, not a digest.
- Areas marked incomplete: an area is marked incomplete when one of its planned checks did not all run. Hooks and command guard: the two Copilot-only hooks, hand-over-question.mjs and record-question-outcome.mjs, were not run as hooks (lead B12). Instructions and agent permissions: the AI scan of agents/spec-conformance-review.md is incomplete (staged-25, 1 of 3 calls). Workflow engine and shared code: the AI scan of the workflow-engine skill is incomplete (0 of 5 calls), and the Windows cmd /c start expansion of %VAR% in the opened path (lead B7) was not run. Mockup server and browser pages: the links in hooks/display.mjs (lines 664 to 666, lead B9) were judged from reading only. Installation and supply chain: the marketplace add and the --plugin-dir session of the install trial were not run (see the install trial limitation).
- Unproven steps: 27 of the 36 findings are theoretical. Each names, in its evidence, the step that was not shown, for example a model following planted text, learning a process id on a real host, a Windows lookup order, a signed-in browser session or a user answering a gate. Where a probe could show the mechanism in a container (a planted link written through, a guard sample that passes, a page that loads from outside) it did, and the finding says so.
- The reading record is the reader's own statement. Each of the 38 reading groups was read by a model that records the lines it read and a verdict per file; the checks prove that every line range is covered and every point of interest has a disposition, not that each line was understood or that attention was uniform. Two readers never read the same file.
- The readers' restriction (no shell, write only to their own record) is an instruction, not a technical block. The check run afterwards over the saved transcripts found 49 shell calls by 32 agents in 25 of the 38 groups, which breaks the instruction; most were cd, grep and ls to find the plan section. Four agents ran calls the check marks as possibly writing (redirection, node, cp, mv); the check shows command text only and cannot prove that a shell call wrote nothing. It found no write outside a reader's own record. The 32 breaches are listed in raw/reading-check.json.
- The audit itself ran with the installed Maister 3.1.0, whose hooks were active: the session-start reminders and the destructive-command guard applied to the audit's agents, and the audit did not switch them off. The guard blocks only some commands for subagents (finding F-009), so it did not make the audit safe, and it may have altered what some agents did.
- The install trial ran in a throwaway configuration folder, offline: the way back through GitHub (marketplace add and install from the public repository) and a session started with `claude --plugin-dir` were not run, the second because a session needs a sign-in the throwaway folder lacks. Which copy a session loads, the cache copy or the clone, was not observed; the install steps tell you to verify both. File 18 under raw/install/ is a record written by hand from the installed state, not captured output of a command, and is marked so.
- The patch trial ran in containers with no network, so the `claude plugin` commands (validate and the load check) ran offline inside the container, not on the host. One case of `make test` fails at baseline: the import case "a directory link inside the project is walked and copied, and a cycle of links ends the check" runs past 60 seconds on the unpatched copy, so the full suite is not green at 2e432e7 and no patch is blamed. In the runs of 23 December `claude plugin validate` stopped working about 30 minutes into a container, on every copy, patched or not; in the runs of 24 December it did not. The cause was not found, so these later runs are recorded but not judged.
- Five of the eight patches close a finding and were tested alone and in order. Three (06, 07, 08) are partial mitigations and close nothing. Four findings that are simple by rule (F-013, F-031, F-032, F-033) were not patched because each needs several separate changes and their own tests. The grades after behaviour-changing fixes are an untested prediction.
- Scanner scores and counts depend on each tool's own rules and are not a measure of risk; a clean result from gitleaks or trivy means only that their rules found nothing.

## How to repeat the audit

- Everything here is rebuilt from the data files and the recorded trial (`raw/trial/results.json`): run `node docs/security-audit/tools/build-report.mjs` from the repository root to redraw README.md, files.md, fix-plan.md and report.html, and `node docs/security-audit/tools/check-report.mjs --extra` to run acceptance checks 1 to 12 (the first ten, the patches check and the privacy check). Check out commit 2e432e7 first, or pass `--commit 2e432e7`.
- Each finding ends with "How to check": a command or a short reading step for that one finding. Start with the High ones.
- The scanners run in containers pinned by digest with no network: the scripts are `tools/containers/build.sh` (build the images), `run-cisco-skill-scanner.sh`, `run-skillspector.sh`, `run-semgrep.sh`, `run-eslint.sh`, `run-gitleaks.sh` and `run-trivy.sh`, with the exact versions and digests in `tools/containers/versions.env` and `raw/tools.json` (the AI scan's record is `raw/skillspector-ai/record.json`). Their raw output is under `raw/<tool>/`.
- The AI scan of SkillSpector needs a Claude Code session and a bridge (`tools/bridge/bridge.mjs`, `tools/containers/run-skillspector-ai.mjs`); results vary between runs because model answers are not deterministic.
- Probes of the code and of the host are in `tools/probes/` (`code-probes.mjs`, `host-probe.mjs`) with their output under `raw/probes/`; the own checks are in `tools/own-checks/`.
- The patch trial is `node tools/containers/trial.mjs run --work=<scratch folder>` then `node tools/containers/trial.mjs record`, which writes only `raw/trial/results.json`; rebuild the documents after it, because they take each patch's trial from that file. Each patch is also checked by `git apply --check` against a clone at 2e432e7. The install trial is recorded under `raw/install/`; `tools/verify-install.mjs` compares an installed copy with a reviewed one.
- The reading of the 250 files is recorded in `data/files.json` and `data/reading-groups.json`; `tools/own-checks/reading-check.mjs` recomputes the points of interest and the line coverage. The findings (`data/findings.json`) and the text of this report (`data/report.json`) are written by hand and no tool changes them; `tools/consolidate.mjs` checks the findings and writes `data/files.json`, `data/scanner-results.json` and `data/candidates.json`. It needs the reading records, which are not part of this folder (`--reading` names them).

## Other documents

- [files.md](files.md): one row per file
- [fix-plan.md](fix-plan.md): the fixes in order
- report.html: everything on one offline page
