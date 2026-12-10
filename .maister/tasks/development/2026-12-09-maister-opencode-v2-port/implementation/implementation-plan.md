# Implementation Plan: Maister on OpenCode V2

## TL;DR
- 13 task groups and 95 steps. The work opens with a spike on the installed OpenCode 2.3.2. If registering from a plugin fails there, the run stops and asks you before anything else is built.
- The engine is taught the `opencode` host in four groups that run one after another, because they share the same files: host foundation, models, delegation and dispatch names, then the question profile. The hook-logic exports come next.
- The OpenCode build core (group 7) can run alongside engine groups 3-6. After it come the build rewrites, the plugin jobs, the install script (which can run alongside 8-9), then Make/lint/CI, the documentation and a closing test review.
- Every open audit finding (1, 3-11) is a named step in the group it touches. Finding 2 (cmd quoting) is left open: group 8 stops and asks for that choice before it writes the quoting.

## Key Decisions
- Every group depends on the spike, directly or through another group — the spec makes the run stop and ask if plugin registration fails, and the hook names, plugin-entry spelling and question result shape later groups use come from the spike.
- The engine host sites are split into four groups that run in order (2 foundation, 3 models, 4 delegation and dispatch, 5 questions) — they share `state.mjs`, `node-brief.mjs` and `workflow.mjs`, so running them together would collide. Models come before dispatch names because `dispatchName` uses `opencodeCopyId`.
- Engine tests on the `opencode` host do not wait for the build — group 2 adds a test helper that copies `plugins/maister/` into a temp folder with `lib/host.mjs` set to `'opencode'`. Tests that need the full build use `variantRoot('opencode')` from group 7.
- The build is split into core (group 7: guards, staging, names, registry, commands, interface) and prose rewrites (group 8). Both edit `build.mjs`, so they run in order. The core touches no engine file, so it runs alongside groups 3-6.
- Group 7 creates `jobs.mjs` and `install.mjs` as header-only modules — the build copies all four entry files and stops on a missing one; groups 9 and 10 fill them in.
- The plugin jobs (group 9) are tested against a built variant — `jobs.mjs` imports the tree's `lib/` modules by relative path, and those paths only resolve inside a build.
- Audit findings are placed where the audit puts their fix: 1 → group 8; 3 → groups 8 and 9; 4 → groups 5, 6 and 9; 5 → group 7; 6 → group 11; 7 → group 8; 8 → group 10; 9 → group 5; 10 → groups 8 and 11; 11 → group 3.
- The Copilot before-and-after comparison is a step in the final group — requirement 23 needs Copilot's built markdown byte-identical to the base commit `2e432e7`.

## Open Questions / Risks
- You have not yet chosen how the Windows cmd case is handled when the build folder's path holds a space (audit finding 2), so the plugin-root quoting cannot be finished. The quoting is one function, `quoteRoot`, with the quote character and cmd behaviour in one table entry. The cmd part of the space-in-path build test reads the same entry, so it can follow either option the audit lists: single quotes with cmd tested on a folder without a space and a guide note, or double quotes with refusal of a build path holding cmd-special characters → group 8 stops and asks for the choice if none is recorded, and groups 9 (session quoting sentence) and 12 (guide note) follow it.
- If OpenCode 2.3.2 cannot register skills, agents and commands from a plugin, nothing after the spike can be built as specified → group 1 stops the run and asks you before any other route is planned.
- If OpenCode ignores a changed question input before the call, you may be asked the session's retyped question instead of the engine's → group 1 records the behaviour, the hand-over fails open, and the answer record still runs.
- Four engine groups and the hook-export group run one after another on the deep tier, so they take most of the run's time → only the build core (group 7) and the install script (group 10) can run alongside them.
- The plan holds about 79 focused tests plus up to 10 in the review — well above the usual 16-34, because eleven groups each ship 2-8 tests for a change that spans the engine, a build, a plugin and an installer.
- A slip in the about 30 shared engine edits would change Claude Code or Copilot behaviour → group 13 compares the Copilot build with the base commit, and verification runs the full suite and `make smoke`.
- The by-hand runtime checks on OpenCode 2.3.2 (install, `/maister-development` end to end, every other workflow through its first checkpoint, the guard, compaction, `opencode run`) are not a task group → verification runs them.

## Overview
Total Steps: 95
Task Groups: 13
Expected Tests: about 79 across groups 2-12 (2-8 each), plus up to 10 in group 13 — at most 98

## Implementation Steps

### Task Group 1: OpenCode 2.3.2 spike
**Dependencies:** None
**Files to Modify:** platforms/opencode/plugin.mjs
**Tier:** deep — unproven runtime behaviour every later group builds on
**Serves:** 2, 3, 5, 8, 9, 10, 20
**Estimated Steps:** 8

- [ ] 1.0 Complete the OpenCode 2.3.2 spike
  - [ ] 1.1 Write the probe list as a throwaway plugin in a scratch folder made by `node plugins/maister/skills/workflow-engine/scripts/workflow.mjs scratch-dir --for=opencode-spike`, with one probe for each spike item in the spec's *First spike against OpenCode 2.3.2*, plus finding 2's added item: which shell OpenCode's shell tool runs on Windows (Git Bash, PowerShell or cmd)
    - These are recorded runtime probes, not automated tests — the spec's Testing Approach says the spike needs none
  - [ ] 1.2 Registration probe: register one skill, one agent and one command through `ctx.skill.transform`, `ctx.agent.transform` and `ctx.command.transform`. Check them with `opencode debug agents` and the `/` menu. Check that a skill with `autoinvoke: true` and an "Internal to Maister" description loads by name from another skill
    - If registration fails: stop this group and return a decision a person has to make, naming what failed. Configuration folder entries were ruled out (decision registration-by-plugin), so the run asks you before choosing another route
  - [ ] 1.3 Agent probe: an agent registered with `model` (with a `#variant`, or the record's own variant field) runs on that model; a `hidden: true` copy stays out of the agent list and can still be dispatched; permissions can deny the `subagent` tool; record the `subagent` tool's argument names
  - [ ] 1.4 Question tool probe: whether `tool` `execute.before` can replace the question tool's `input`. Record the exact `execute.after` payload for an answer, a dismissal and an `opencode run` cancellation, and for a call holding several questions
  - [ ] 1.5 Session probe: the event or hook names for session instructions, compaction and the shell environment (`shell` `create.before` or its 2.3.2 equivalent); the input `permission.hook("evaluate")` receives for a subagent's shell call (agent id field, command field); which shell the shell tool runs on Windows
  - [ ] 1.6 Install probe: the plugin-entry spelling a local file takes in the global configuration's `plugin` list; whether `opencode plugin remove` removes it; the configuration path `opencode debug paths` prints; whether `process.execPath` inside the plugin is the `opencode` executable `models` runs on; whether a local `plugin.mjs` importing `@opencode/plugin` loads with no `node_modules` beside it
  - [ ] 1.7 Write `platforms/opencode/plugin.mjs` with a header comment recording each finding: exact event and hook names, entry spelling, question result shapes, the evaluate input and the Windows shell. For each negative finding, name the fallback the spec's Open Questions / Risks gives (the hand-over fails open; no answer note when no answer can be read)
  - [ ] 1.8 Ensure the spike is complete
    - Re-run the registration probe once against the recorded entry spelling
    - Every item in 1.1 has a recorded result

**Acceptance Criteria:**
- The header of `platforms/opencode/plugin.mjs` records a result for every spike item in the spec, plus the Windows shell item
- Registration is proven, or the run has stopped with a decision returned
- The question tool's answer, dismissal and cancellation shapes are written down exactly, for group 6's OpenCode result reader

### Task Group 2: Engine host foundation and environment
**Dependencies:** 1
**Files to Modify:** plugins/maister/lib/host.mjs, plugins/maister/lib/host-env.mjs, plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs, plugins/maister/skills/workflow-engine/scripts/workflow.mjs, plugins/maister/skills/workflow-engine/scripts/lib/runner.mjs, plugins/maister/skills/workflow-engine/scripts/lib/display-files.mjs, plugins/maister/skills/workflow-engine/scripts/lib/items.mjs, plugins/maister/skills/workflow-engine/scripts/lib/run-context.mjs, plugins/maister/skills/workflow-engine/scripts/lib/resume-check.mjs, plugins/maister/interface.json, tests/helpers.mjs, tests/engine/opencode-host.test.mjs, tests/engine/dispatch-model.test.mjs, tests/engine/delegation.test.mjs
**Tier:** deep — cross-cutting edits to engine code that Claude Code and Copilot share
**Serves:** 4, 12, 20, 23
**Estimated Steps:** 8

- [ ] 2.0 Complete the engine host foundation
  - [ ] 2.1 Write 8 focused tests in `tests/engine/opencode-host.test.mjs`
    - `HOSTS` holds claude, copilot and opencode
    - A table test walks `HOSTS` over every host-keyed map this group touches (`host-env.mjs`, `INSTALL_2X`, `HOST_LABELS`, the run-context index table). Groups 3-5 add their own maps to this table
    - `byHost` throws on a host its table lacks, naming the host
    - The `--host` refusal reads "claude, copilot or opencode"
    - On an opencode tree, the session id is read from `MAISTER_SESSION_ID` and `CLAUDE_CODE_SESSION_ID` is ignored; `CLAUDE_PROJECT_DIR` and `CLAUDE_PID` are ignored too
    - The 2.x refusal on opencode names finishing on Claude Code or Copilot with Maister 2.x; the too-old-Node message offers no 2.x fallback
    - `HOST_LABELS.opencode` is `OpenCode`; on opencode the run context lists the index
    - Add the `hostTree('opencode')` helper to `tests/helpers.mjs`: a temp copy of `plugins/maister/` with `lib/host.mjs` set to `'opencode'`
  - [ ] 2.2 Create `plugins/maister/lib/host-env.mjs`: one table of the environment names each host reads (project dir, config dir, session id, subagent depth, process id), plus `byHost(table, host)`, which throws on a missing host. The claude and copilot entries name exactly what is read today; opencode names `MAISTER_SESSION_ID` or none
  - [ ] 2.3 `lib/host.mjs`: the comment names both builds (value unchanged). `graph.mjs:133` `HOSTS` gains `opencode`; the tune `provider` list at `:3989` is derived from `HOSTS`. `projectRoot` and `claudeConfigDir` (`:1062-1071`) read through `host-env.mjs`; `userHomes` (`:1086`) adds OpenCode's configuration folder on opencode only
  - [ ] 2.4 `workflow.mjs`: the refusals (`:971`, `:2137`, `:2140`) and usage lines (`:477`, `:495`) are derived from `HOSTS`; `:715` and `:1076` use `projectRoot()`. Update only the pinned refusal text in `tests/engine/dispatch-model.test.mjs:689` and `tests/engine/delegation.test.mjs:102`
  - [ ] 2.5 `display-files.mjs:90` and `runner.mjs:975` read through `host-env.mjs` (no process id on opencode); `items.mjs:64` gains `opencode: 'OpenCode'`; `run-context.mjs:329` becomes a per-host table in which opencode lists the index, as Copilot does
  - [ ] 2.6 `resume-check.mjs:110-116`, `:146`, `:160`: `INSTALL_2X` gains an opencode entry naming both install lines, and the `?? INSTALL_2X.claude` fallbacks become `byHost`. `lib/editions.mjs` stays unchanged
  - [ ] 2.7 Regenerate `plugins/maister/interface.json` with `node tools/interface.mjs --root plugins/maister` and check that the diff is additive only
  - [ ] 2.8 Ensure the host foundation tests pass
    - Run ONLY `tests/engine/opencode-host.test.mjs` and the two edited pinned tests
    - Do NOT run the entire test suite

**Acceptance Criteria:**
- The 8 tests pass
- On the opencode host no engine module this group touches reads a `CLAUDE_*` variable
- Claude Code and Copilot read exactly the environment names they read before

### Task Group 3: Models on OpenCode
**Dependencies:** 2
**Files to Modify:** plugins/maister/skills/workflow-engine/scripts/lib/subagents.mjs, plugins/maister/skills/workflow-engine/scripts/lib/dispatch-model.mjs, plugins/maister/skills/workflow-engine/scripts/lib/state.mjs, plugins/maister/skills/workflow-engine/scripts/workflow.mjs, plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs, plugins/maister/interface.json, tests/engine/opencode-models.test.mjs, tests/engine/opencode-host.test.mjs
**Tier:** deep — a state schema addition at the freeze and a subprocess call with no shell
**Serves:** 7, 23
**Estimated Steps:** 8

- [ ] 3.0 Complete model choice on OpenCode
  - [ ] 3.1 Write 8 focused tests in `tests/engine/opencode-models.test.mjs`, using the `MAISTER_OPENCODE_MODELS` seam
    - Nothing set: the base agent and no model
    - Tier, agent and step settings apply in that precedence, naming copies `maister-<agent>--<slug>`
    - An unlisted model gives one warning at the freeze, is recorded in `orchestrator.options.models_unavailable`, and dispatches the base agent
    - Effort is never printed
    - An invalid cell is refused (a Claude alias, a Copilot id with no provider, whitespace)
    - `explore` stays on OpenCode's own setting and gets the `agent.explore.model` note
    - Audit finding 11: two configured models with the same slug are refused, and the message names both
  - [ ] 3.2 `subagents.mjs:161-184` `SHIPPED`: add opencode entries (reviewers and spec auditor `deep`, implementer ceiling `deep`, docs operator and standards scanner `inherit`) with no model cell. `CELL_KEYS` (`:196`) and the validation (`:372-385`) accept `opencode` as `provider/model[#variant]` or `inherit`
  - [ ] 3.3 Add `opencodeCopyId(agent, model)` (slug: the model lowercased, each run of characters outside `a-z0-9` turned into `-`) and `opencodeModelsOf(block)`. Audit finding 11: the cell validation refuses a configuration naming two OpenCode models with the same slug, naming both
  - [ ] 3.4 `subagents.mjs:742`, `:789`: on opencode the built-in `explore` uses OpenCode's own setting, with one note; a pin applies only when it is `inherit` or `provider/model`. `bareAgent` (`:831`) also strips `maister-` and a `--<slug>` suffix on opencode
  - [ ] 3.5 `dispatch-model.mjs:100-110`: on opencode it prints `<agent>: agent <id>, model <provider/model[#variant]|session> — source: <level>`, with no effort. It names the base agent for an unlisted model. Without `--state` it runs the availability check itself; when the list cannot be read it gives one warning and uses the models as set
  - [ ] 3.6 At the freeze on opencode, `state.mjs` runs `<MAISTER_OPENCODE_BIN or opencode> models` through `execFile` with no shell and a 15-second limit. It seeds `orchestrator.options.models_unavailable`, drops it from patches as `subagents` is dropped, and prints one `warning:` line per unlisted model. Declare the key in `interface-shapes.mjs` and regenerate `plugins/maister/interface.json` (additive)
  - [ ] 3.7 Add `SHIPPED` and `CELL_KEYS` to the host-map table in `tests/engine/opencode-host.test.mjs`
  - [ ] 3.8 Ensure the model tests pass
    - Run ONLY `opencode-models.test.mjs` and `opencode-host.test.mjs`

**Acceptance Criteria:**
- The 8 tests pass
- A Claude Code or Copilot `subagents` block resolves exactly as before
- `interface.json` changes only by the added key

### Task Group 4: Delegation and dispatch names
**Dependencies:** 3
**Files to Modify:** plugins/maister/skills/workflow-engine/scripts/lib/state.mjs, plugins/maister/skills/workflow-engine/scripts/lib/runner.mjs, plugins/maister/skills/workflow-engine/scripts/lib/brief.mjs, plugins/maister/skills/workflow-engine/scripts/lib/node-brief.mjs, plugins/maister/skills/mockup-studio/scripts/turn.mjs, tests/engine/opencode-delegation.test.mjs, tests/engine/opencode-host.test.mjs
**Tier:** deep — delegation mode and the delegate check are shared across every host
**Serves:** 4, 5, 12, 19, 23
**Estimated Steps:** 8

- [ ] 4.0 Complete delegation and dispatch names on OpenCode
  - [ ] 4.1 Write 8 focused tests in `tests/engine/opencode-delegation.test.mjs` on a `hostTree('opencode')`
    - The freeze is inline at depth 1, source `opencode default`, with `OPENCODE_REASON`
    - `runHost` returns opencode through `frozenHost`; the runner goes inline
    - `dispatchName`: `maister-<agent>`, a copy id for a set and available model, `explore` and `general` for the built-ins
    - `modelText` prints the `agent <id>` form with no effort
    - The tool words are "subagent tool" and "skill tool"; a `skill:` step prints `maister-<skill>`
    - `assertDelegates` accepts a prefixed name, a copy id and `explore`
    - `turn.mjs` prints `/maister-mockup-studio`
  - [ ] 4.2 `state.mjs:4008-4031` `seedDelegation` and `hostDepth`: opencode is `inline`, depth 1, source `opencode default`, reason `OPENCODE_REASON`; the depth variable is read on claude only, through `host-env.mjs`. Add `frozenHost(delegation)` beside the existing `frozenOnCopilot`
  - [ ] 4.3 `runner.mjs:428-430`: inline with the host's reason when frozen on Copilot or OpenCode. `brief.mjs:128-129` `runHost` uses `frozenHost`
  - [ ] 4.4 `node-brief.mjs:945-949` `dispatchName` prints `maister-<agent>`, or `opencodeCopyId(agent, model)` for a set and available model; the built-ins of `graph.mjs:140` print as `explore` and `general`. `modelText` (`:691-700`) prints the `dispatch-model` opencode form
  - [ ] 4.5 Tool words per host: `node-brief.mjs:237-238` `SCHEMES`, `:737`, `:935` and `state.mjs:6206` print "subagent tool" and "skill tool" on opencode. A `skill:` step's printed name is `maister-<skill>` there
  - [ ] 4.6 `state.mjs:6194` `assertDelegates` compares names through `bareAgent`, with built-ins case-folded. `mockup-studio/scripts/turn.mjs:413` prints the command as each host spells it
  - [ ] 4.7 Add the tool-word table and the delegation reason table to the host-map table test
  - [ ] 4.8 Ensure the delegation tests pass
    - Run ONLY `opencode-delegation.test.mjs` and `opencode-host.test.mjs`

**Acceptance Criteria:**
- The 8 tests pass
- On Claude Code and Copilot, dispatch names, tool words and delegation mode print exactly as before

### Task Group 5: The OpenCode question profile and records
**Dependencies:** 4
**Files to Modify:** plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs, plugins/maister/skills/workflow-engine/scripts/workflow.mjs, plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs, plugins/maister/skills/workflow-engine/scripts/lib/area-brief.mjs, plugins/maister/skills/workflow-engine/scripts/lib/decision-areas.mjs, plugins/maister/skills/workflow-engine/scripts/lib/question-set.mjs, plugins/maister/skills/workflow-engine/scripts/lib/node-brief.mjs, plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs, plugins/maister/skills/workflow-engine/scripts/lib/state.mjs, plugins/maister/skills/workflow-engine/scripts/lib/interface-shapes.mjs, plugins/maister/interface.json, tests/engine/opencode-questions.test.mjs, tests/engine/opencode-host.test.mjs
**Tier:** deep — the record of who answered guards the state writer's refusal
**Serves:** 6, 10, 19, 23
**Estimated Steps:** 9

- [ ] 5.0 Complete the opencode question profile
  - [ ] 5.1 Write 8 focused tests in `tests/engine/opencode-questions.test.mjs`
    - `questionCallOf`: no preview, `multiple`, no Other, recommended option first with "(Recommended)"
    - Every `--picker`-taking form (`gate-brief --ask`, `--ask --note`, `--ask --patch-file`, `--json`; `area-brief --ask`, `--json`) defaults to `opencode` on an opencode tree
    - A question set of six prints two consecutive calls (4 + 2), in set order
    - `.ask.json` is `{calls: [{call, ids, options}]}`, and each call's `used` mark is written atomically
    - Answer evidence is read on opencode
    - Audit finding 9: `printRichAsk` on opencode prints the OpenCode `question:` line, `answerLines` with `noteCall` on `--picker=opencode`, `questionCallOf`, and writes the record
    - `foldedQuestion` and `askWithLine` take their opencode form
  - [ ] 5.2 `checkpoint.mjs:1128-1141`: add `questionCallOf` beside `callOf` (no preview, `multiple`, no Other); the revise note at `:1180` takes the profile
  - [ ] 5.3 `workflow.mjs` `PICKERS` (`:595`, `:1574-1577`, usage `:486-487`, doc `:94-95`, `:122`) gains `opencode`, allowed with `--ask --patch-file` too. On a tree whose `SHIPPED_HOST` is `opencode`, every form that takes `--picker` defaults to `opencode`, so a prose call naming no picker (`gates.md:865`, `in-node-questions.md:225`, `:236`) gets the OpenCode call
  - [ ] 5.4 Audit finding 9: `workflow.mjs:1695-1720` `printRichAsk`/`printCall` get an opencode branch. It prints the OpenCode `question:` line, `answerLines` with `noteCall` on `--picker=opencode`, and `questionCallOf`, and writes the record through `recordAsk`
  - [ ] 5.5 `gate-brief.mjs:255`, `:554`, `:890`, `:919-922` gain a third profile, `opencode`. `area-brief.mjs:127-133`, `:142`, `decision-areas.mjs:664` and `question-set.mjs:~410-436` gain the `opencode` form: one question per set entry, `multiple` for `multi_select`, ids kept in the record, consecutive calls of at most four in set order
  - [ ] 5.6 `node-brief.mjs`: `ASK_FORM` (`:597`) gains `opencode: '--ask --picker=opencode'`; `FOLDED_QUESTION` (`:604`) is true for opencode; `:593`, `:625-627` and `:666` use `byHost` instead of `?? ASK_FORM.claude`; `foldedQuestion` (`:646`) picks its profile and record per host; `askWithLine` (`:1066`) runs on Copilot and OpenCode, each in its tool's words
  - [ ] 5.7 `ask-record.mjs`: `QUESTION_LINE` gains opencode (pass the call whole; a dismissed question is asked again; cancelled twice, stop and ask for an interactive session). `:75`, `:84` and `:111` record and retire on opencode. `recordAsk` writes `{calls: [{call, ids, options}]}`, and the verb prints `askText(call)` under the OpenCode `question:` line. Audit finding 4: each call entry carries a `used` mark, written atomically
  - [ ] 5.8 `state.mjs:1665` and `:5238`: answer evidence on Copilot and OpenCode. Declare any new request keys in `interface-shapes.mjs`, regenerate `interface.json` (additive), and add `ASK_FORM`, `FOLDED_QUESTION` and `QUESTION_LINE` to the host-map table test
  - [ ] 5.9 Ensure the question tests pass
    - Run ONLY `opencode-questions.test.mjs` and `opencode-host.test.mjs`

**Acceptance Criteria:**
- The 8 tests pass
- The `rich` and `plain` profiles print exactly as before
- No `?? claude` fallback is left in the host-keyed lookups this group touches

### Task Group 6: Hook logic as exported functions
**Dependencies:** 1, 5
**Files to Modify:** plugins/maister/lib/stdin.mjs, plugins/maister/hooks/block-destructive-commands.mjs, plugins/maister/hooks/skill-invocation-reminder.mjs, plugins/maister/hooks/post-compact-reminder.mjs, plugins/maister/hooks/hand-over-question.mjs, plugins/maister/hooks/record-question-outcome.mjs, tests/engine/hook-exports.test.mjs
**Tier:** deep — the guard is a safety boundary, and the shell smoke runs these scripts from paths holding a space
**Serves:** 8, 9, 10, 18, 23
**Estimated Steps:** 7

- [ ] 6.0 Complete the hook exports
  - [ ] 6.1 Write 8 focused tests in `tests/engine/hook-exports.test.mjs`
    - `judge` with host claude or copilot matches the script on `maister:` agents and does not refuse the Windows forms
    - `judge` with host opencode refuses `maister-` agents and their copies, judged as the base agent, on the POSIX forms, on `Remove-Item` and its aliases with recurse and force switches in any order or prefix, and on `rd`/`rmdir /s` and `del`/`erase /s` with `/q` or `/f`, also inside `cmd /c` and `powershell -Command`
    - `judge` lets `maister-test-suite-runner` and its copy through
    - `sessionRules` and `compactReminder` equal the scripts' output; `forgetConventions` removes the marker
    - `handOver` acts only on a fresh matching record, and only once. Audit finding 4: calls with the same signature match in set order, first unused first
    - Audit finding 4: two pages both answered give a merged `person` note covering both; page 1 dismissed and page 2 answered give `none`
  - [ ] 6.2 `lib/stdin.mjs`: add a main-module helper that compares the real path of the module with the real path of `process.argv[1]`; each hook script runs its stdin entry only through it
  - [ ] 6.3 `block-destructive-commands.mjs`: export `judge({agent, command, host})`. Claude Code and Copilot keep the `maister:` prefix and today's forms. On opencode the prefix is `maister-`, the bare name strips a `--<slug>` suffix, and the PowerShell and cmd forms of requirement 9 are added. The whitelist is unchanged
  - [ ] 6.4 `skill-invocation-reminder.mjs` exports `sessionRules(pluginRoot)`; `post-compact-reminder.mjs` exports `compactReminder(pluginRoot)` and `forgetConventions(project, session)`. Each reminder text stays in its own file, so the gate-rule lint counts (8 full, 10 tail) are unchanged
  - [ ] 6.5 `hand-over-question.mjs` exports `signature`, `freshRecords` and `handOver`, with a call-shape parameter for OpenCode's calls. Audit finding 4: the `used: true` mark goes on the call's entry in `.ask.json`, written atomically; calls with the same signature match in set order, first unused first; the record is renamed to `.ask.used.json` once every call is used
  - [ ] 6.6 `record-question-outcome.mjs` exports `noteOf`, `typedOf`, `tiedRuns` and `writeNote`, plus an OpenCode result reader for the shapes group 1 recorded. Audit finding 4: on opencode, a call's note merges with a current note tied to the same `.ask.json` (`questions`, `answers` and `typed` unioned). The outcome stays `person` only while every answered call was a person's; one dismissal, cancellation or failure makes it `none`. After a hand-over, the record matches its call by question text
  - [ ] 6.7 Ensure the hook tests pass
    - Run ONLY `hook-exports.test.mjs`, plus the unchanged `tests/engine/hooks.test.mjs` and `node tests/shell-smoke.mjs --shell=bash`, which the spec requires to pass unchanged

**Acceptance Criteria:**
- The 8 tests pass; `hooks.test.mjs` and the bash shell smoke pass unchanged
- No hook script changes its stdin behaviour on Claude Code or Copilot
- The gate-rule lint still counts 8 full copies and 10 tails

### Task Group 7: OpenCode build core, registry and commands
**Dependencies:** 1, 2
**Files to Modify:** platforms/opencode/build.mjs, platforms/opencode/jobs.mjs, platforms/opencode/install.mjs, platforms/opencode/README.md, tests/helpers.mjs, tests/engine/opencode-build.test.mjs
**Tier:** standard — new behaviour in one layer, porting `build.sh`'s rules
**Serves:** 1, 2, 3, 11, 13
**Estimated Steps:** 9

- [ ] 7.0 Complete the build core
  - [ ] 7.1 Write 8 focused tests in `tests/engine/opencode-build.test.mjs`
    - Names are prefixed; there are 16 generated commands plus the 5 source commands
    - The six internal skills are marked `internal` and get no command
    - `registry.json` holds its fields; the dropped files are absent; `lib/host.mjs` reads `'opencode'`; the manifest keeps its name and version
    - Unsafe output paths are refused
    - A refused unknown construct leaves the earlier build intact
    - Audit finding 5: no shipped file holds `.building-`, and every absolute path written is the final output folder
    - CRLF input is built correctly
    - A preload naming no shipped skill, and a command-name collision, each stop the build
  - [ ] 7.2 `platforms/opencode/build.mjs` CLI (`--out`, `--baseline`, `--require-baseline`) and guards, ported from `build.sh` 42-104. It never replaces the source, a folder inside or holding it, or a non-empty folder that is not an OpenCode build, and it refuses a source file that already holds its placeholder
  - [ ] 7.3 Staging: copy to `<out>.building-<pid>`; after every check passes, rename `<out>` to `<out>.previous-<pid>`, rename staging to `<out>`, then delete the previous folder. Roll back on a failed second rename; on an earlier failure, remove staging. Audit finding 5: every absolute path the build writes (markdown, `registry.json`, the last printed line) is the final `<out>`, never the staging folder
  - [ ] 7.4 Drop `hooks/hooks.json`, `hooks/display.mjs`, `hooks/edition-check.mjs`, `types/`, `tsconfig.json` and the source `interface.json`. Strip CR from every `*.md`. Copy `plugin.mjs`, `jobs.mjs`, `install.mjs` and `README.md` from `platforms/opencode/`; a missing one stops the build. Create `jobs.mjs` and `install.mjs` as header-only modules, filled in by groups 9 and 10. Write `platforms/opencode/README.md`: install, update, remove, the first command, and where the documentation lives, citing no repository `docs/` path
  - [ ] 7.5 The manifest description is rewritten for OpenCode; `SHIPPED_HOST` is rewritten to `'opencode'` and asserted. Further asserts: `plugin.mjs` imports only `@opencode/plugin` and relative modules, and no kept hook script starts a process
  - [ ] 7.6 Names: frontmatter `name:` becomes `maister-<name>`; `/maister:<name>`, `maister:<agent>` and `maister:<skill>` become `maister-<name>`; a `maister:` form naming nothing shipped stops the build. Generate `commands/<skill>.md` for the 16 user-startable skills (load `maister-<skill>` with the `skill` tool; the typed arguments go as a block of their own, word for word); a collision with a source command stops the build. Write `registry.json` with the internal description, and check that every agent's `skills:` preload names a shipped skill
  - [ ] 7.7 Interface: `node tools/interface.mjs --root <staging>` with the baseline; the last printed line is `Install: node <absolute out>/install.mjs` with forward slashes. Group 8's `quoteRoot` quotes it
  - [ ] 7.8 `tests/helpers.mjs`: `variantRoot(kind = 'copilot')` keeps Copilot's behaviour; `variantRoot('opencode')` reads `MAISTER_TEST_OPENCODE_VARIANT`, checks for `registry.json`, or else builds into a temp folder
  - [ ] 7.9 Ensure the build core tests pass
    - Run ONLY `opencode-build.test.mjs`

**Acceptance Criteria:**
- The 8 tests pass
- `node platforms/opencode/build.mjs` builds into `dist/opencode/` with Node and no bash; `platforms/copilot-cli/build.sh` is untouched
- A failed build never leaves a half-converted tree

### Task Group 8: Build prose rewrites, passages and survival checks
**Dependencies:** 6, 7
**Files to Modify:** platforms/opencode/build.mjs, platforms/opencode/passages.json, platforms/opencode/init-subagents.yml, tests/engine/opencode-build.test.mjs
**Tier:** deep — about forty anchored rewrites whose survival checks are brittle against source wording
**Serves:** 1, 4, 5, 6, 7, 14, 17, 19, 21
**Estimated Steps:** 8

- [ ] 8.0 Complete the build rewrites
  - [ ] 8.1 Append 8 focused tests to `tests/engine/opencode-build.test.mjs`
    - Tool, waiting, plan-mode and instructions-file rewrites hold; "Git Bash" survives
    - The three reference lines name the OpenCode facts; the reminder text and engine flags are rewritten; the 2.x install fallback lines are rewritten; no agent keeps a `model:` line
    - Audit finding 7: the fifteen rich picker passages in eight files each have a row; an unlisted passage stops the build, and so does a row whose passage is gone
    - Audit finding 1: workflow-author's `preview <name>` survives, and an unlisted "pass every preview" line inside a kept passage stops the build
    - The init block is replaced; the research lines are added
    - Audit finding 3: a root holding whitespace is quoted as one token, `'<root>/skills/…'`; a root without whitespace is written unquoted; a path that is not a `node` argument is written bare
    - Space-in-path build: a rewritten command is run from a build folder whose path holds a space, under bash, PowerShell and cmd. Audit finding 10: each shell's check runs where that shell exists, and is skipped otherwise with one printed line. The cmd part reads the same quoting entry as `quoteRoot`, so it follows whichever option of audit finding 2 you choose
  - [ ] 8.2 Anchored rewrites with survival checks naming file, line and construct: Tools (`question`, `skill`, `subagent`, `shell`, `websearch`/`webfetch`, `explore`, `general`; "Git Bash" left alone), Waiting (decision wait-for-subagents), Plan mode in `quick-plan/SKILL.md` and `quick-bugfix/SKILL.md` (ported from `build.sh` 244-267), and Instructions file (`CLAUDE.md` and `.claude/CLAUDE.md` become `AGENTS.md`)
  - [ ] 8.3 Plugin root, following audit finding 3: `${CLAUDE_PLUGIN_ROOT}` and `$CLAUDE_PLUGIN_ROOT` become the final absolute `<out>` with forward slashes. A path is quoted only when the root holds whitespace, and only where it is the argument to `node` in a code span or a fenced line; the quotes wrap the whole path token, up to the next whitespace or closing backtick, never the root alone. Everywhere else the path is written bare. One function, `quoteRoot`, holds the quote character and cmd behaviour in one table entry
    - Before writing that entry, read the choice on audit finding 2 recorded in the run. If none is recorded, stop the group and return a decision a person has to make, naming the audit's two options
  - [ ] 8.4 Host variables in references (`gates.md:586`, `grammar.md:275`, `writing-state.md:209-212`); any other `CLAUDE_*` name in markdown stops the build. Reminder text in `skill-invocation-reminder.mjs`: the delegation phrase and the permission-mode list. Engine flags: `--host=claude` becomes `--host=opencode`, `--picker=rich` becomes `--picker=opencode`, and the dispatch phrase gets one anchored rule per wording (the eleven sites the audit's recommendation 5 lists), with its survival check. Install lines at `workflow-engine/SKILL.md:252-254`; no `/plugin` form may survive
  - [ ] 8.5 Drop every agent `model:` line. Add the no-web-search line of requirement 14 to `agents/information-gatherer.md` and `agents/research-planner.md`. Write `platforms/opencode/init-subagents.yml` (the same `agents` and `workflows` structure, commented-out `opencode: <provider>/<model>[#<variant>]` tier lines, no model name), and replace the fenced block at `init/SKILL.md:152-200` with it; a missing anchor stops the build
  - [ ] 8.6 Write `platforms/opencode/passages.json`, following audit finding 7: the fifteen rich picker passages in eight files, keyed by file and ordinal, each "keep with rewrites" or "replace with the text in the row". Host passages: question-shape passages keep `claude-code`; message-sharing and delegation passages keep `copilot`. Following audit finding 1, it also lists as line rows, each with its rewrite, the unmarked lines that tell the session to write or pass a preview: `product-design/references/interaction-patterns.md:84`, `:154` and `:183`. A line row whose anchor is gone stops the build
  - [ ] 8.7 Preview survival check, following audit finding 1: it covers the kept rich passages only, and no kept passage may hold `preview` unless its row allows it. Text describing the `rich` profile, workflow-author's `preview` command and mockup-studio's preview turn stays as written
  - [ ] 8.8 Ensure the rewrite tests pass
    - Run ONLY `opencode-build.test.mjs`

**Acceptance Criteria:**
- The 8 tests pass
- `node platforms/opencode/build.mjs` finishes on the current source; no source markdown file is edited
- The quoting follows the recorded choice on audit finding 2, or the group has stopped with that decision returned

### Task Group 9: Plugin entry and its jobs
**Dependencies:** 3, 5, 6, 8
**Files to Modify:** platforms/opencode/plugin.mjs, platforms/opencode/jobs.mjs, tests/engine/opencode-plugin.test.mjs
**Tier:** deep — the guard and the answer record are safety boundaries running in-process in OpenCode
**Serves:** 3, 5, 6, 7, 8, 9, 10, 20
**Estimated Steps:** 7

- [ ] 9.0 Complete the plugin entry and jobs
  - [ ] 9.1 Write 8 focused tests in `tests/engine/opencode-plugin.test.mjs`, run against `variantRoot('opencode')`
    - The guard refuses each POSIX, PowerShell and cmd form for a `maister-` subagent and its copy, and denies a `maister-` shell call whose command cannot be read
    - The guard lets `maister-test-suite-runner`, its copy, the main session and non-Maister agents through
    - Reminders are placed at start and after compaction, and the marker is removed; the OpenCode paragraph holds the wait rule, the dismissal rule and audit finding 3's quoting sentence
    - Shell environment: `MAISTER_SESSION_ID` is set only when the id matches `SESSION_ID`; `MAISTER_OPENCODE_BIN` is set
    - The hand-over acts only on a fresh matching record, once
    - Answer notes are written for a person's answer, a dismissal and a cancellation. Audit finding 4: two pages answered are covered; page 1 dismissed with page 2 answered gives `none`
    - Registration records include hidden copies, among them a copy for a model named only in an overlay; a colliding id is logged
    - `docs-operator`'s `system` text holds `docs-manager`'s body
  - [ ] 9.2 `jobs.mjs` registration: read `registry.json`. Skills get `autoinvoke: true` and their body. Agents get `mode: subagent`, their body as `system`, their description, permissions denying the `subagent` tool, no model, and their preloaded skills appended. Hidden copies are taken from `.maister/config.yml`, every overlay and its profiles, the handed-in ladder and the frozen `subagents` of unfinished runs, through `opencodeModelsOf` and `opencodeCopyId`. A colliding id gets one log line
  - [ ] 9.3 Session instructions and compaction: `sessionRules` plus one OpenCode paragraph. It holds the wait rule, the dismissal rule, and, following audit finding 3, the sentence "when the plugin root holds whitespace, quote every path under it as one single-quoted word", using the quote character group 8 settled. After compaction, `compactReminder`, then `forgetConventions` where `.maister/tasks` exists
  - [ ] 9.4 Guard job: a shell evaluation by a `maister-` agent calls `judge({agent, command, host: 'opencode'})`; a refusal returns `effect: "deny"` with the guard's message; an unreadable command is denied; every other evaluation passes untouched
  - [ ] 9.5 Shell environment job; hand-over job (question tool `execute.before`, main session only, through `handOver`); answer-record job (`execute.after` and failure, through the merging `noteOf` and `writeNote`). No note is written when group 1 found no readable answer
  - [ ] 9.6 `plugin.mjs`: one `Plugin.define` from `@opencode/plugin` mapping each event group 1 recorded to one job. Every job fails open except the guard
  - [ ] 9.7 Ensure the plugin tests pass
    - Run ONLY `opencode-plugin.test.mjs`

**Acceptance Criteria:**
- The 8 tests pass
- `plugin.mjs` imports only `@opencode/plugin` and relative modules; neither it nor `jobs.mjs` uses `child_process`
- Every job except the guard fails open

### Task Group 10: Install script
**Dependencies:** 1, 7
**Files to Modify:** platforms/opencode/install.mjs, tests/engine/opencode-install.test.mjs
**Tier:** standard — edits one user configuration file through a temporary file
**Serves:** 2, 11
**Estimated Steps:** 6

- [ ] 10.0 Complete the install script
  - [ ] 10.1 Write 7 focused tests in `tests/engine/opencode-install.test.mjs` with `--config-dir`
    - Audit finding 8: installing twice is byte-identical, including when another plugin's entry follows Maister's
    - An earlier Maister entry is replaced in place
    - Comments and other entries survive
    - A fake `~/.claude/skills/maister` is untouched
    - Remove leaves no Maister entry
    - An entry whose folder is gone is left in place, and its text and the manual removal line are printed
    - An unsafe file shape changes nothing and prints the manual line
  - [ ] 10.2 Modes `install` (the default), `update` and `remove`. Configuration directory: `--config-dir`, else `opencode debug paths` (`execFile`, no shell), else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`. Use `opencode.jsonc` if present, else `opencode.json`, created as `{ "plugin": [<entry>] }` when absent
  - [ ] 10.3 An earlier OpenCode Maister is any entry pointing into a folder whose `.claude-plugin/plugin.json` is named `maister` and whose `lib/host.mjs` reads `opencode`. Following audit finding 8: the new entry takes the place of the first earlier entry, the other earlier entries are removed, and an entry already equal to the new one is left untouched
  - [ ] 10.4 Text-level edit of the `plugin` array, so comments and formatting survive; write through a temporary file and a rename. An unsafe shape changes nothing and prints the exact entry to add by hand. The entry uses the spelling group 1 recorded
  - [ ] 10.5 Output: what was removed and added, then "restart OpenCode". `remove` also names `opencode plugin remove <entry>` as the alternative when group 1 found it works. Never touch `~/.claude`, a project, or anything else
  - [ ] 10.6 Ensure the install tests pass
    - Run ONLY `opencode-install.test.mjs`

**Acceptance Criteria:**
- The 7 tests pass
- The script spawns only `opencode debug paths`, without a shell

### Task Group 11: Make, OpenCode lint and CI
**Dependencies:** 5, 8, 9, 10
**Files to Modify:** Makefile, tests/opencode-lint.mjs, tests/engine/opencode-lint.test.mjs, .github/workflows/test.yml, plugins/maister/interface.json
**Tier:** standard — wiring that mirrors the Copilot build's make, lint and CI steps
**Serves:** 1, 15, 22, 23
**Estimated Steps:** 6

- [ ] 11.0 Complete Make, lint and CI
  - [ ] 11.1 Write 5 focused tests in `tests/engine/opencode-lint.test.mjs`
    - The lint passes on a fresh build
    - It fails on each planted construct: a Claude tool name in shipped markdown, `maister:` in `registry.json`, a `model:` line in an agent, `CLAUDE_PLUGIN_ROOT` in markdown, another `SHIPPED_HOST`, `child_process` in `jobs.mjs`, `--picker=rich` in markdown, a missing containment sentence, a `docs/` citation
    - Audit finding 6: it does not fail on engine `.mjs` that keeps "Task tool", `general-purpose`, `--picker=rich` or `rich-picker` on purpose
  - [ ] 11.2 `tests/opencode-lint.mjs --variant=<dir>` with every check listed in the spec. Audit finding 6: the Claude-only tool-name check and the picker/host-marker check cover only shipped markdown, `registry.json`, the generated commands and the two rewritten reminder scripts. The containment, scratch-file and search-scope sentences are read from the Makefile's `CONTAINMENT`, `SCRATCH` and `SEARCH`
  - [ ] 11.3 Makefile: `OPENCODE_VARIANT ?= dist/opencode`. `build` runs `node platforms/opencode/build.mjs --out "$(OPENCODE_VARIANT)"` after Copilot's build, so its install line prints last. `validate` builds it, then runs `tests/opencode-lint.mjs` and the five `--variant=` lints on it. `test` builds a scratch OpenCode copy beside Copilot's and exports `MAISTER_TEST_OPENCODE_VARIANT`. `clean` removes both builds
  - [ ] 11.4 `.github/workflows/test.yml`: the Linux job gets the OpenCode build through `make build`, `make validate` and `make test`. The Windows job gets a build step with `cygpath -m "$RUNNER_TEMP"` that exports `MAISTER_TEST_OPENCODE_VARIANT`, and a lint step. Audit finding 10: the Windows job runs the space-in-path build test's bash, PowerShell and cmd checks. The publish job and `release.yml` are untouched
  - [ ] 11.5 Run `make build` (on Windows without make, the Makefile's node commands) and commit the regenerated `plugins/maister/interface.json`; check its diff from the base commit is additive only
  - [ ] 11.6 Ensure the lint tests pass
    - Run ONLY `opencode-lint.test.mjs`, then `make validate` once

**Acceptance Criteria:**
- The 5 tests pass and `make validate` passes with the OpenCode build covered
- Nothing publishes the OpenCode build

### Task Group 12: Documentation
**Dependencies:** 9, 10
**Files to Modify:** docs/opencode.md, README.md, docs/README.md, docs/configuration.md, platforms/opencode/README.md, CONTRIBUTING.md, CLAUDE.md, .claude/rules/plugin-authoring.md, tests/engine/opencode-docs.test.mjs
**Tier:** standard — a new English guide whose change list must match what was built
**Serves:** 13, 16
**Estimated Steps:** 6

- [ ] 12.0 Complete the documentation
  - [ ] 12.1 Write 3 focused tests in `tests/engine/opencode-docs.test.mjs`
    - `docs/opencode.md` lists every command the build generates (21)
    - It holds each required section
    - Its change list names `display.mjs` and `edition-check.mjs` as not carried over
  - [ ] 12.2 `docs/opencode.md`, following `docs/copilot.md`'s sections:
    - what Maister on OpenCode is and how it differs from Claude Code
    - requirements: OpenCode V2 and Node.js 20
    - build, install, update and remove, with the remove-mode fallback
    - the first run and every command
    - answering questions, including a dismissal and `opencode run`
    - models: the worked example with the session on Qwen and the reviews and spec audit on a Claude model, and what an unavailable model does
    - the guard and its Windows forms
    - research without web search
    - troubleshooting
    - the change list of every converted part, saying why `display.mjs` and `edition-check.mjs` are not carried over
    - the build-folder-with-a-space note, written to the choice recorded on audit finding 2
  - [ ] 12.3 `README.md`: an OpenCode `<details>` install block, the host comparison retitled for three hosts with an OpenCode column, and a docs-list line. `docs/README.md`: a row for the guide. `docs/configuration.md` (`:218-248`): the `opencode` cell, linking to the guide's models section
  - [ ] 12.4 Finish `platforms/opencode/README.md` (no repository `docs/` path). `CONTRIBUTING.md`: the OpenCode build, its lint and its tests in the change loop
  - [ ] 12.5 `CLAUDE.md`: the layout (`platforms/opencode/`, `dist/opencode/`), the commands table, and a non-obvious-behaviour entry for the OpenCode build and plugin; the gate-rule sentence stays untouched. `.claude/rules/plugin-authoring.md`: an "OpenCode build compatibility" section (the rewrites, a `passages.json` row for every new host passage, the lint, source that reads correctly after the renames)
  - [ ] 12.6 Ensure the docs tests pass
    - Run ONLY `opencode-docs.test.mjs` and `node tests/group-list-lint.mjs`, which covers `docs/`

**Acceptance Criteria:**
- The 3 tests pass
- The gate-rule lint counts are unchanged
- The guide covers every item of requirement 16

### Task Group 13: Test Review & Gap Analysis
**Dependencies:** 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12
**Files to Modify:** tests/engine/opencode-host.test.mjs, tests/engine/opencode-models.test.mjs, tests/engine/opencode-delegation.test.mjs, tests/engine/opencode-questions.test.mjs, tests/engine/hook-exports.test.mjs, tests/engine/opencode-build.test.mjs, tests/engine/opencode-plugin.test.mjs, tests/engine/opencode-install.test.mjs
**Tier:** standard — reviewing tests across many layers
**Serves:** None

- [ ] 13.0 Review and fill critical gaps
  - [ ] 13.1 Review the tests from groups 2-12 (about 79)
  - [ ] 13.2 Analyse gaps for this feature only. Check every host site in the spec's *Engine host sites* table, and every `?? claude` or `=== 'copilot'` branch site, against the host-map table test and the group tests
  - [ ] 13.3 Write up to 10 additional strategic tests
  - [ ] 13.4 Copilot before and after: build the Copilot variant from base commit `2e432e7` and from the working tree, and check that the markdown is byte-identical. Shared `.mjs` and `interface.json` may differ only by OpenCode additions
  - [ ] 13.5 Run the feature-specific tests only (expect about 79-89 in total)

**Acceptance Criteria:**
- All feature tests pass (about 79-89 in total)
- No more than 10 tests added
- The Copilot build's markdown is byte-identical to the base commit's

## Execution Order

1. OpenCode 2.3.2 spike (8 steps)
2. Engine host foundation and environment (8 steps, depends on 1)
3. Models on OpenCode (8 steps, depends on 2)
4. Delegation and dispatch names (8 steps, depends on 3)
5. The OpenCode question profile and records (9 steps, depends on 4)
6. Hook logic as exported functions (7 steps, depends on 1, 5)
7. OpenCode build core, registry and commands (9 steps, depends on 1, 2; runs alongside 3-6)
8. Build prose rewrites, passages and survival checks (8 steps, depends on 6, 7)
9. Plugin entry and its jobs (7 steps, depends on 3, 5, 6, 8)
10. Install script (6 steps, depends on 1, 7; runs alongside 8-9)
11. Make, OpenCode lint and CI (6 steps, depends on 5, 8, 9, 10)
12. Documentation (6 steps, depends on 9, 10; runs alongside 11)
13. Test Review & Gap Analysis (5 steps, depends on 1-12)

## Standards Compliance

No Maister standards found. The project has no `.maister/docs/` index. Every group follows this repository's `CLAUDE.md` hard rules and `.claude/rules/plugin-authoring.md`, as the spec's Standards Compliance lists them:
- Group 1 (Spike): none matched
- Group 2 (Host foundation): none matched
- Group 3 (Models): none matched
- Group 4 (Delegation and dispatch): none matched
- Group 5 (Question profile): none matched
- Group 6 (Hook exports): none matched
- Group 7 (Build core): none matched
- Group 8 (Build rewrites): none matched
- Group 9 (Plugin jobs): none matched
- Group 10 (Install): none matched
- Group 11 (Make, lint, CI): none matched
- Group 12 (Documentation): none matched
- Group 13 (Test review): none matched

## Notes

- Test-Driven: each group starts with 2-8 tests; the spike records runtime probes instead
- Run Incrementally: only the new tests after each group
- Mark Progress: check off steps as they are completed
- Reuse First: `build.sh`'s host-neutral steps (ported, never edited), `tools/interface.mjs`, `checkpoint.mjs` `callOf`, the Copilot inline-delegation path, `ask-record.mjs`, `subagents.mjs` resolution, `lib/run-dirs.mjs`, `lib/state-scan.mjs` and the `--variant` lints
- Never commit `dist/opencode/`; commit `plugins/maister/interface.json` whenever `make build` changes it
- On Windows without `make`, use the node commands the Makefile's recipes run
