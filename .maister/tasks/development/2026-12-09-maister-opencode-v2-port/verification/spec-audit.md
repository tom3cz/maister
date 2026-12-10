# Specification audit (re-audit): Maister on OpenCode V2

## TL;DR
- All 21 earlier findings are resolved in the amended spec. Finding 13 (quote a build path that holds a space) is written in as you decided.
- The spec is still non-compliant: the new preview check would stop every build, because "preview" is also the name of a workflow-author command and of a mockup-studio turn.
- 11 new findings: 1 high, 4 medium, 6 low. Ten can be fixed in the spec without a new choice. One needs your decision: cmd does not treat single quotes as quoting, so the cmd part of the new space-in-path build test cannot pass.

## Key Decisions
- Finding 13 is not reopened. The new findings about it cover only how the quoting is written: quote the whole path rather than the root alone, quote only when the path holds whitespace, and say which places count as commands. They also cover the cmd part of the test. All of these follow from the decision, and `skill-invocation-reminder.mjs` and `ask-record.mjs` already quote this way.
- Splitting a question set into calls of four is kept. What it lacks is a way to merge the answer notes of one set, because the state writer reads one note per run.

## Open Questions / Risks
- If your build folder's path holds a space, a command the build wrote fails in cmd, which does not treat single quotes as quoting. You have not yet chosen whether the cmd part of the new build test runs on a folder without a space, or whether the build quotes with double quotes instead. → Finding 2.
- On a question set of five or more questions, the record of who answered could accept the session's own picks for an earlier page, or refuse your real answers, because each page's note replaces the one before. → Finding 4 merges the notes of one set.

## Summary
- **Mode:** pre-implementation. This is a re-audit of the amended `implementation/spec.md`.
- **Compliance status:** ❌ Non-Compliant. There is one high finding, which can be fixed. The earlier critical and high findings are resolved.
- **Read:**
  - `implementation/spec.md` (amended)
  - `analysis/requirements.md`
  - `analysis/gap-analysis.md`
  - `analysis/design-context/brief.md`
  - the earlier report
- **Checked against the code:**
  - every source markdown occurrence of `CLAUDE_*`, `${CLAUDE_PLUGIN_ROOT}`, "preview", `` `model` and `effort` `` and the picker and host markers
  - `hooks/skill-invocation-reminder.mjs`, `post-compact-reminder.mjs`, `record-question-outcome.mjs` and `hand-over-question.mjs`
  - `ask-record.mjs`
  - `state.mjs`: `answerEvidence`, `answerCovered` and `retireNote` at 5200-5480
  - `workflow.mjs`: `PICKERS` and the `--picker` handling at 1570-1810
  - `node-brief.mjs`: `dispatchName` and `modelText`
  - `subagents.mjs` `readHandedIn`
  - `tests/shell-smoke.mjs`, the `Makefile` and `.gitignore`
- **Checked on this machine:**
  - In PowerShell, `node 'C:/a b'/skills/x.mjs` reaches node as two arguments, `C:/a b` and `/skills/x.mjs`.
  - `node 'C:/a b/skills/x.mjs'` reaches node as one argument.

## Earlier findings: status

| # | Earlier finding | Status | Where the amended spec settles it |
|---|---|---|---|
| 1 | Claude Code dispatch names and tool words printed by the engine | Resolved | Key Decisions, last bullet; *Engine host sites*: `dispatchName`, `modelText`, `SCHEMES`/`:737`/`:935`/`state.mjs:6206`, `skill:` step, `assertDelegates`, `turn.mjs:413`; tests in *Testing Approach* |
| 2 | Three `CLAUDE_*` reference lines stop the build | Resolved | *Build rewrites*, Host variables in references. These are still the only `CLAUDE_*` names in source markdown besides `CLAUDE_PLUGIN_ROOT`. |
| 3 | Promised wait and dismissal rules have no source | Resolved | *The plugin entry and its jobs*, Session instructions (`jobs.mjs` paragraph); *Build rewrites*, Reminder text |
| 4 | No survival check for the dispatch phrase and previews | Resolved, but the fix introduces new finding 1 | *Build rewrites*, Engine flags, Previews, Passages, Tools (Git Bash) |
| 5 | A prose call that names no picker gets Copilot's shape | Resolved | `PICKERS` row: every `--picker` form defaults to `opencode` |
| 6 | No rule for sets of more than four questions | Resolved, but the fix introduces new finding 4 | *The OpenCode question profile and records* |
| 7 | Hidden copies are taken from fewer sources than the engine | Resolved | Key Decisions; *Registry and registration*, Hidden copies; plugin-job test |
| 8 | Guard's fail-closed rule is too broad | Resolved | Guard: only a `maister-` shell evaluation is judged |
| 9 | No fallback when the answer cannot be read | Resolved | Open Questions / Risks, third bullet; Answer record |
| 10 | Spike leaves out three facts | Resolved | *First spike*, last three items |
| 11 | Preloaded skill dropped | Resolved | *Registry and registration*, At load; plugin-job test |
| 12 | "Every workflow and command" missing from the success criteria | Resolved | *Success Criteria*, third bullet; *Testing Approach*, By hand |
| 13 | Whitespace in the build path | Decided ("Write the path quoted") and written in | Requirement 21; Build rewrites, Plugin root; Last line printed; Open Questions / Risks, last bullet; build test. See new findings 2 and 3. |
| 14 | Install-line rewrite hits the 2.x fallback | Resolved | *Build rewrites*, Install lines |
| 15 | Rename over an existing `<out>` | Resolved | *The OpenCode build*, Staging |
| 16 | Requirement 13 counts one hook | Resolved | Requirement 13 |
| 17 | Requirement 3's "nothing shadows" | Resolved | Requirement 3 |
| 18 | Entry whose folder is gone | Resolved | *Requirement 2*; install test |
| 19 | Record and printed text differ | Resolved | *The OpenCode question profile and records*, last bullet |
| 20 | `docs/configuration.md` not in the docs list | Resolved | *Documentation* |
| 21 | `maister:` lint bullet unscoped | Resolved for that bullet. Two other bullets have the same gap (new finding 6). | *Make, tests and CI* |

## Critical Issues
None.

## Important Gaps

### 1. The preview survival check stops every build
- **Spec reference:** *Build rewrites*, Previews: "The survival check is that no shipped markdown holds the word `preview` outside a passage whose row allows it." That check came from the fix to earlier finding 4.
- **Evidence:**
  - "preview" means something else in two skills that ship unchanged:
    - `skills/workflow-author/SKILL.md:4`, `:72`, `:170`, `:273` and `:306` (the `preview <name>` command)
    - `skills/mockup-studio/SKILL.md:262-316`, `references/turn-contract.md:16-156` and `references/visual-companion.md:48-49` (`turn.mjs finish --preview`, a preview turn)
    - `workflow-engine/references/writing-state.md:602`
  - Option-preview text also sits outside every marked passage, where `passages.json` has no row that could allow or rewrite it. Some of it describes the engine's `rich` profile, which still exists:
    - `workflow-engine/references/gates.md:277-280`, `:343-345`
    - `references/decision-areas.md:175-217`
    - `references/in-node-questions.md:59`, `:97`
    - `references/verbs.md:28`
    - `workflows/product-design.md:680`
  - Some of it instructs the session to put context in previews:
    - `product-design/references/interaction-patterns.md:84` ("the review's preview"), `:154` ("its own text, options and previews") and `:183` ("Put it in the question, the options and the previews"). Its only marked passage is lines 92-94.
  - Read as written, the build stops on workflow-author and mockup-studio, which must keep the word.
- **Category:** Unimplementable as written.
- **Severity:** High. The build cannot finish, and the words cannot be removed from source (requirement 19).
- **Fixability:** Fixable. In *Build rewrites*, Previews, replace the survival sentence with this:
  - The check covers the kept rich passages only: no kept passage holds `preview` unless its row allows it.
  - `passages.json` also lists, as line rows with their rewrite, each unmarked line that tells the session to write or pass a preview. The known lines are `interaction-patterns.md:84`, `:154` and `:183`; a line row whose anchor is gone stops the build.
  - Text that describes the `rich` profile, workflow-author's `preview` command and mockup-studio's preview turn stays as written.
  - Add one build test: workflow-author's `preview <name>` survives, and an unlisted "pass every preview" line inside a kept passage stops the build.

### 2. The cmd part of the space-in-path build test cannot pass with single quotes
- **Spec reference:**
  - Requirement 21
  - *Build rewrites*, Plugin root ("single-quoted wherever it runs as a command")
  - *Testing Approach*, Build: "a build into a folder whose path holds a space, with a rewritten command run from it under bash, PowerShell and cmd"
  - *Open Questions / Risks*, last bullet: the test "shows whether it holds"
- **Evidence:**
  - cmd.exe does not treat single quotes as quoting. `tests/shell-smoke.mjs:11-12` says so ("cmd.exe takes no single quotes, so its lines quote with `"`"), and its `quote` at `:72` uses `"` for cmd. So `node 'C:/a b/x.mjs'` gives node `'C:/a` as one argument and `b/x.mjs'` as another.
  - The test's cmd part therefore fails whenever the path holds a space. The risk bullet treats as open a result that is already known.
  - The engine's own printed state paths are single-quoted on every host (`ask-record.mjs:59` `gateTarget`). In a run folder with a space, cmd fails on those whatever the build writes.
  - Which shell OpenCode's shell tool runs on Windows is not on the spike's list.
- **Category:** Contradictory: the decision's quoting against the test paired with it.
- **Severity:** Medium. The test as specified cannot pass, and anyone with a space in the build path who runs the install line in cmd gets a failure the guide does not mention.
- **Fixability:** Needs decision. Your decision to write the path quoted stands. The open choice is how the cmd case is specified. Either way, add a spike item: which shell OpenCode's shell tool runs on Windows (Git Bash, PowerShell or cmd).

### 3. How the quoted plugin root is written is not specified
- **Spec reference:** *Build rewrites*, Plugin root; *The OpenCode build*, Last line printed; *The plugin entry and its jobs*, Session instructions.
- **Evidence:**
  - Quoting the root alone breaks PowerShell. Every command use in source is `node ${CLAUDE_PLUGIN_ROOT}/skills/…/workflow.mjs …`, for example `commands/reviews-spec.md:21` and `skills/run/SKILL.md:62`. Rewritten as "the root single-quoted", that becomes `node 'C:/a b'/skills/…`, which PowerShell splits into two arguments (checked on this machine). bash joins it into one.
  - The spec does not say whether the path is quoted always or only when it holds whitespace. "As the engine's briefs already do" points to the conditional form: `skill-invocation-reminder.mjs:25` `quoted` and `ask-record.mjs:59` quote only on `/\s/`. Quoting always would break cmd for every user, even with no space in the path.
  - "Wherever it runs as a command" is not anchored, yet the spec requires every rule to be anchored. The source also names the root as a file path to hand to an agent, for example `workflows/research.md:96`, `:146`, `:237`, `:239` and `skills/run/SKILL.md:57`, where quotes would become part of the path.
  - The session rules imported from `skill-invocation-reminder.mjs:31` say "run each of its scripts as `node ${PLUGIN_ROOT}/…`" without quotes. That text is unchanged by requirement 18, so a session builds unquoted commands from it.
- **Category:** Ambiguous.
- **Severity:** Medium. A literal reading breaks every engine command in PowerShell for a path with a space.
- **Fixability:** Fixable. In *Build rewrites*, Plugin root, say:
  - The quotes wrap the whole path token: the root and the rest of the path, up to the next whitespace or closing backtick. They never wrap the root alone.
  - It is quoted only when the absolute root holds whitespace, as `quoted` in `skill-invocation-reminder.mjs` does.
  - "Runs as a command" means the path is the argument to `node` in a code span or a fenced line. Everywhere else the path is written bare.
  - In Session instructions, add a sentence to the `jobs.mjs` paragraph: when the plugin root holds whitespace, quote every path under it as one single-quoted word.
  - In the build test, check `'<root>/skills/…'` as one token, and check that a path without a space is written unquoted.

### 4. Splitting a question set into calls breaks the record of who answered
- **Spec reference:** *The OpenCode question profile and records*: "a question set prints consecutive calls of at most four questions"; "The answer record maps that call's labels back through its own `ids` and `options` into Copilot's note shape …, so `answerEvidence` and the state writer's refusal are reused unchanged". *The plugin entry and its jobs*, Question hand-over: "marks it used, and renames the record … once each of its calls is used".
- **Evidence:**
  - Sets are uncapped and paged in one turn (`in-node-questions.md:215-217`, `:639`).
  - Each answer replaces the run's one note (`record-question-outcome.mjs:31`, "Every tied result replaces the earlier note"). The state writer reads only that note (`state.mjs:5237-5257`).
  - An unbound `person` note covers every in-step answer (`state.mjs:5289`, `answerCovered`). Two failures follow:
    - Page 1 dismissed, page 2 answered: the session's own picks for page 1 are accepted as a person's.
    - Page 1 answered, page 2 dismissed: the `none` note refuses the person's real page 1 answers.
  - Neither "reused unchanged" holds.
  - The spec does not say where the per-call "used" mark lives.
  - Two pages of one set can share a signature, for example two pages of Keep/Change questions. The hand-over and the answer record then cannot tell which call's `ids` apply.
- **Category:** Missing requirement / incorrect assumption about existing code.
- **Severity:** Medium. On OpenCode, the record of who answered sets of five or more questions is wrong in both directions.
- **Fixability:** Fixable. Add to that section:
  - On OpenCode, a call's note merges with a current note tied to the same `.ask.json`. Its `questions`, `answers` and `typed` are unioned.
  - The outcome stays `person` only while every answered call of that record was a person's; one dismissal, cancellation or failure makes the merged note `none`.
  - The "used" mark is a `used: true` on the call's entry in `.ask.json`, written atomically.
  - Calls with the same signature are matched in set order, first unused first. After the hand-over, the answer record matches its call by question text.
  - Add plugin-job tests: two pages both answered are covered, and page 1 dismissed with page 2 answered gives `none`.

### 5. The written absolute root could name the staging folder
- **Spec reference:** *The OpenCode build*, Staging (the build works in `<out>.building-<pid>`, then renames it); *Build rewrites*, Plugin root ("the build's absolute path"); Requirement 21; `registry.json` `path` fields.
- **Evidence:**
  - The rewrites run inside the staging folder. "The build's absolute path" can be read as the folder being written.
  - If it is the staging path, every rewritten command and every absolute registry path points at a folder deleted at the swap, so the build is broken on its first run.
  - The test "the absolute root written" does not check which root.
- **Category:** Ambiguous.
- **Severity:** Medium.
- **Fixability:** Fixable. In Staging, add that every absolute path the build writes, in markdown, `registry.json` and the last printed line, is the final `<out>`, never the staging folder. Add to the build test that no shipped file holds `.building-`.

## Minor Discrepancies

### 6. Two OpenCode lint checks would fail on engine code that keeps Claude Code wording on purpose
- **Spec reference:** *Make, tests and CI*, `tests/opencode-lint.mjs`: the Claude-only tool names bullet, and the "a picker or host marker, or `--picker=rich|plain`" bullet. Neither names a file scope.
- **Evidence:**
  - Shipped engine modules keep the other hosts' words, as the host-site rows say ("each host's tool words"):
    - "Task tool" / "Skill tool" in `graph.mjs`, `node-brief.mjs` and `state.mjs`
    - `general-purpose` in `graph.mjs` (`BUILT_IN_AGENTS`)
    - `--picker=rich` in `workflow.mjs:1710`, `node-brief.mjs` and `area-brief.mjs`
    - `rich-picker` in `graph.mjs`
  - The Copilot checks in the `Makefile` (`:56`, `:161`, `:173`) are limited to `*.md` for this reason.
- **Severity:** Low. **Fixability:** Fixable. Limit both bullets, as the `maister:` bullet is limited, to shipped markdown, `registry.json`, the generated commands and the two rewritten reminder scripts.

### 7. There are fifteen rich picker passages, not eight
- **Spec reference:** *Build rewrites*, Passages: "`passages.json` lists the eight picker passages too".
- **Evidence:** Source holds 15 `<!-- rich-picker -->` passages in 8 files: `in-node-questions.md` 5, `gates.md` 4, and one each in `performance.md`, `product-design.md`, `research.md`, `interaction-patterns.md`, `quick-design/SKILL.md` and `standards-discover/SKILL.md`. Rows are keyed by file and ordinal.
- **Severity:** Low. **Fixability:** Fixable. Read "the fifteen rich picker passages (in eight files)".

### 8. Installing twice can reorder the plugin list
- **Spec reference:** *Requirement 2*: every earlier Maister entry "is removed before the new one is added"; "Running install twice leaves the configuration byte-identical."
- **Evidence:** When another plugin's entry follows Maister's, removing Maister's entry and adding it back puts it last, so the second install changes the bytes. The install test does not name an entry after Maister's.
- **Severity:** Low. **Fixability:** Fixable. In *Requirement 2*, say:
  - The new entry takes the place of the first earlier Maister entry, and the other earlier entries are removed.
  - An entry already equal to the new one is left untouched.
  - The "installing twice" test includes another plugin's entry after Maister's.

### 9. The rich gate-brief call in `workflow.mjs` has no host-site row
- **Evidence:**
  - `workflow.mjs:1695-1720` `printRichAsk` prints `QUESTION_LINE.claude`, `answerLines` with `noteCall` hard-coded to `--ask --picker=rich --note=` (`:1710`), and `callOf`, and keeps no record.
  - The OpenCode profile needs its own branch here, but the table names only `:595`, `:1574-1577` and the usage lines.
- **Severity:** Low. **Fixability:** Fixable. Add an *Engine host sites* row: on OpenCode, `workflow.mjs` `printRichAsk`/`printCall` prints the OpenCode `question:` line, `answerLines` with `noteCall` on `--picker=opencode`, `questionCallOf`, and writes the record through `recordAsk`.

### 10. The shell checks of the build test name no host where each shell runs
- **Spec reference:** *Testing Approach*, Build (bash, PowerShell, cmd); *Make, tests and CI*, CI (Linux job runs `make test`).
- **Evidence:** cmd does not exist on the Linux runner. The spec does not say which runner runs each shell's check.
- **Severity:** Low. **Fixability:** Fixable. Add: each shell's check runs where that shell exists, and is skipped otherwise with one printed line. The Windows job runs all three.

### 11. Two models can give the same copy id
- **Spec reference:** *Registry and registration*, Hidden copies: the slug is the model lower-cased, with each run of characters outside `a-z0-9` turned into `-`.
- **Evidence:** Some distinct ids give the same slug. For example, `provider/model#high` and a hypothetical `provider/model-high` both give `provider-model-high`. The plugin would register two copies with one id but different models. `dispatchName` and `bareAgent` cannot tell them apart.
- **Severity:** Low. **Fixability:** Fixable. Add to the cell validation (`subagents.mjs` `CELL_KEYS` row): a configuration that names two OpenCode models with the same slug is refused, and the message names both. Add one model test.

## Clarification Needed
- Finding 2 is the only open choice: how the cmd case is specified when the build path holds a space. Every other finding is settled by the spec, the code or an earlier answer, and its fix is stated in the finding.

## Extra Features
- None new. `passages.json` line rows (finding 1) and merged notes (finding 4) serve requirements 19 and 10, which were asked for.

## Recommendations
1. Apply finding 1 before planning. Without it the build cannot finish.
2. Fold findings 3, 4 and 5 into their sections as written.
3. Ask finding 2 as one question.
4. Fix the low findings (6-11) in the same revision. Each is one sentence or row.
5. Warning, no spec change needed: the dispatch-phrase rewrite needs about eleven anchored rules, because "`model` and `effort`" appears in eleven differently worded sentences, some across line breaks (`implementation-runner.md:25`, `:149`, `:265`; `verification-runner.md:120`, `:216`; `implementation-plan-executor/SKILL.md:43`; `implementation-verifier/SKILL.md:50`; `node-conventions.md:7`; `verbs.md:66`; `product-design.md:71`, `:155`). The survival check catches any that are missed.
