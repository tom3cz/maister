# Codebase Analysis Report

**Date**: 2026-12-09
**Task**: Port the Maister plugin to OpenCode V2 as a third generated host, with every script adapted and an English guide
**Description**: "Przekonwertuj maister plugin przeznaczony dla claude code na działający w pełni w OpenCode. Upewnij się że wszystki skrypty zostały dostosowane. Chcę równiez dostać jasną instrukcję co zostało zmienione i jak tego używać." (Convert the Maister plugin to work fully in OpenCode, adapt every script, and give a clear guide to what changed and how to use it.) Approved design: `analysis/design-context/brief.md`.
**Analyzer**: codebase-analyzer skill (4 Explore agents: File Discovery, Code Analysis, Context Discovery, Pattern Mining)

---

## TL;DR
- The plugin already has one generated host, Copilot. Its build (`platforms/copilot-cli/build.sh`, 548 lines), its Makefile, test and CI wiring are the template for OpenCode. But the build is bash-only and uses the `maister:` namespace form, so the OpenCode build is a new Node script that borrows its host-neutral steps.
- Host awareness rests on one marker (`lib/host.mjs` `SHIPPED_HOST`) and one list (`graph.mjs:133` `HOSTS`). It then fans out into about a dozen host-keyed maps and about ten binary `=== 'copilot'` branches. With those branches, a new host silently gets Claude's behaviour (nested delegation, rich picker with previews, Claude model aliases, Claude's 2.x install line). Each branch needs an explicit `opencode` entry.
- The hooks are stdin/stdout entry scripts that export nothing. An in-process OpenCode plugin can only reuse them once their logic is pulled out into pure functions (`judge`, `signature`, `noteOf`, the reminder text).
- Risk is medium-high. Engine edits touch code paths Claude and Copilot share, and `interface.json` will drift. The question hand-over and the outcome record depend on OpenCode V2 tool hooks that the 2.3.2 check did not verify.

## Key Decisions
- **One marker holds the host's identity.** The build sets the host by rewriting `export const SHIPPED_HOST = 'claude';`, and the scripts must read that marker, never the plugin's name — `plugins/maister/lib/host.mjs:7`, `platforms/copilot-cli/build.sh:327-337`, `.claude/rules/plugin-authoring.md`.
- **One exported list holds the allowed hosts, with three hard-coded copies beside it.** `HOSTS = ['claude', 'copilot']` is at `skills/workflow-engine/scripts/lib/graph.mjs:133`. Two places do not derive from it: a tune entry's `provider` check (`graph.mjs:3989`) and the `--host` refusal text in `workflow.mjs:971` and `:2140`. Two tests pin that text: `tests/engine/dispatch-model.test.mjs:689` and `delegation.test.mjs:102`.
- **The freeze settles delegation, and it is binary today.** `seedDelegation` and `hostDepth` (`lib/state.mjs:4008-4027`) nest any run whose host is not `copilot`. `frozenOnCopilot` (`:4042`) works from a regex on the depth source, and `runner.mjs:428-430` reads it. Recording inline delegation on OpenCode, as the brief requires, needs an `opencode` branch in each place.
- **The checkpoint call already has the shape OpenCode's question tool takes.** `checkpoint.mjs:1128-1141` (`callOf`) emits `{questions:[{question, header, multiSelect, options:[{label, description, preview}]}]}`, and `answerLines` (`:1143`) maps labels back to ids. OpenCode's tool differs only by having no `preview` and `multiple` in place of `multiSelect`. So OpenCode needs a variant of the rich profile without previews, not the Copilot form profile (`formOf`, `:1086-1096`).
- **Subagent model cells are keyed by host.** `CELL_KEYS = ['claude', 'copilot', 'effort', 'premium']` is at `lib/subagents.mjs:196`. An unknown key drops the whole block (`:368-369`), and a missing cell resolves to OMIT, which inherits silently (`:879-881`). So an `opencode` cell that takes `provider/model[#variant]` is a new key with its own validation (`:372-385`). Leaving it unset already means "session model".
- **The edition check runs only on Claude Code.** `editions.mjs:84` returns null unless `SHIPPED_HOST` is `claude`, and it reads `~/.claude` settings (`:90`). In OpenCode it would find nothing — see Open Questions.
- **The Copilot build cannot be reused as-is.** It needs bash (mktemp, `sed -i` with OSTYPE branches, `find -exec`, arrays). It writes `/maister:<name>` and `maister:<agent>`, and `make validate` refuses a leftover `maister-<name>` (`Makefile:196-206`). The brief calls for a Node build with `maister-` names, so the OpenCode build is new code in `platforms/opencode/`. The host-neutral steps it can port are output guards, the baseline, the CRLF strip, survival greps, the picker and host-passage renderers, lib asserts and the interface regeneration.
- **Hook scripts cannot be imported as they stand.** Each hook reads stdin when imported and exits with its own codes (`hooks/block-destructive-commands.mjs`, `hand-over-question.mjs`, `record-question-outcome.mjs`, `post-compact-reminder.mjs`, `skill-invocation-reminder.mjs`). The in-process OpenCode plugin needs their logic exported as pure functions, with thin entry wrappers kept for Claude Code and Copilot.
- **The guard's own-agent prefix is `maister:`.** `OWN_PREFIX = 'maister:'` is at `block-destructive-commands.mjs:41`, so an OpenCode agent named `maister-test-suite-runner` would not match the whitelist unless the prefix is made host-aware.
- **`dist/` is already git-ignored** (`.gitignore:16`), so `dist/opencode/` needs no new ignore line. `.gitattributes` forces LF on `*.mjs/*.js/*.json/*.yml/*.sh` but not on `*.ts`.
- **The test helper requires a Claude manifest in any variant.** `variantRoot` (`tests/helpers.mjs:93-112`) reads `MAISTER_TEST_VARIANT` and refuses a tree without `.claude-plugin/plugin.json`. Either the OpenCode build writes that file, or the helper is generalized.
- **No shipped file may cite this repository's `docs/*.md`** (`Makefile:249-255`). User-facing text inside the build goes in `platforms/opencode/README.md`, copied into the build, while `docs/opencode.md` stays repository-side.
- **Gate-rule counts are unaffected by a build outside `plugins/`.** The lint counts only `CLAUDE.md` and `plugins/` (`Makefile:225-239`), so `platforms/opencode/` adds no copy of the sentence unless one is put in source.

## Open Questions / Risks
- **Edition check on OpenCode (choice).** The brief says the plugin runs the edition check at session start. In code, the check only detects two Maister editions enabled in Claude Code's settings, and returns null elsewhere. Should OpenCode get a real check, for example two Maister plugins in OpenCode's configuration, or a documented no-op? A real check changes what a person can be told, so this is a product choice.
- **2.x install line on OpenCode (choice).** There never was a 2.x OpenCode build, but the brief asks for the 2.x refusal "with its install line spelled for OpenCode" (`resume-check.mjs:110-116`, falling back to Claude at `:146`). What should the OpenCode line say: point to Claude Code or Copilot 2.x, or just refuse?
- **Plugin entry as `.ts` or `.js/.mjs` (choice, technical only; it does not change what the product does).** A `.ts` entry needs `*.ts text eol=lf` in `.gitattributes`. A `.js/.mjs` entry keeps it inside the existing LF rule and the zero-dependency rule.
- **How scripts find the plugin root on OpenCode (choice, technical only; it does not change what the product does).** The options: bake the build's absolute path into the build, set `MAISTER_PLUGIN_ROOT` from the plugin's shell-environment hook, or rely on `import.meta.url` plus the reminder text. Copilot rewrites `CLAUDE_PLUGIN_ROOT` → `MAISTER_PLUGIN_ROOT` and leaves it optional (`build.sh:360`, `platforms/copilot-cli/README.md:54`).
- **Model availability check (choice, technical only; it does not change what the product does).** The brief wants a set model checked against the models OpenCode lists. Nothing in the repository lists OpenCode models yet, so the source (CLI or configuration read) needs runtime verification.
- **Risk: the question hand-over and the outcome record.** They need a hook that replaces the question tool's arguments before it runs and reads its result after. Against 2.3.2 only `permission.hook("evaluate")` and the question tool's shape were verified, not V2's before/after tool hooks or whether arguments can be changed. The earlier attempt (`feature/opencode_converters_v3`, VALIDATION-REPORT.md) never verified question, compaction, nested delegation or model dispatch at runtime either.
- **Risk: shared engine code.** About 37 edits across `state`, `subagents`, `graph`, `node-brief`, `gate-brief`, `checkpoint`, `runner`, `brief`, `run-context`, `resume-check`, `items`, `reference` and `workflow.mjs` run on Claude Code and Copilot too. `interface.json` will change (additively), and CI fails on any drift left uncommitted.
- **Risk: silent defaults.** Every `?? X.claude` fallback and every binary `=== 'copilot'` branch passes on an `opencode` run without failing, so a missed site shows up only as wrong behaviour: nested delegation, previews, the Claude install line, a Claude actor label (`brief.mjs:128-129`).
- **Risk: Windows CI builds without make** (`.github/workflows/test.yml:102-142`). The OpenCode build and its test variant need their own steps there.
- **Risk: Copilot output must stay byte-identical.** `build.sh --baseline/--require-baseline` gives a direct check. Use it before and after.

---

## Summary

Maister has a well-factored, but two-valued, notion of host. One marker (`SHIPPED_HOST`), one host list (`HOSTS`) and a set of host-keyed maps decide behaviour, while about ten binary `copilot` branches send any other host down the Claude path. The Copilot variant shows every seam a generated host touches: build rewrites, hook shapes, Makefile validate and test, the test helper, CI and docs. OpenCode needs the same seams, with three differences: a Node build, `maister-` names in place of the `maister:` namespace, and one in-process plugin in place of exec-form hooks.

---

## Files Identified

### Primary Files

**platforms/copilot-cli/build.sh** (548 lines)
- Copilot generator: output guards (42-79), baseline (81-104), CRLF strip (115-122), drops Claude-only files (136-138), namespace rewrite (155-193), `CLAUDE.md` → instructions file (218-235), tool renames (237-242), plan-mode line rewrites (244-267), `Explore` → `explore` (269-289), install lines (291-302), `HOOK_SHAPE` (304-325), `SHIPPED_HOST` (327-337), `--host` and `reasoning_effort` (339-347), plugin root (349-361), tool allowlists (363-413), haiku model list (415-435), TASK/DIR rules (437-458), picker render (460-486), host-passage render (488-511), lib asserts (527-534), interface regeneration (536-546).
- The template for the OpenCode build. Its bash-only parts are not portable.

**plugins/maister/lib/host.mjs** (7 lines)
- `SHIPPED_HOST = 'claude'`, the single host marker.

**plugins/maister/skills/workflow-engine/scripts/lib/graph.mjs** (4029 lines)
- `HOSTS` (133), source marker stripping (940-959), `projectRoot()` / `claudeConfigDir()` reading `CLAUDE_PROJECT_DIR` / `CLAUDE_CONFIG_DIR` (1062-1071), hard-coded tune `provider` list (3989).

**plugins/maister/skills/workflow-engine/scripts/lib/subagents.mjs** (992 lines)
- Tiers per host (161-184), `CELL_KEYS` (196), cell validation (372-385), Copilot multipliers (121, 398), the Copilot OMIT→SESSION rule for built-in agents (742), pinned models skipped on Copilot (789), missing cell → OMIT (879-881), `shippedHost()` (941-944), precedence doc (32-54).

**plugins/maister/skills/workflow-engine/scripts/lib/state.mjs** (7728 lines)
- `seedDelegation` / `hostDepth` / `COPILOT_REASON` / `frozenOnCopilot` (4005-4045), Copilot-only prior read (1665), actor id (5111), 5238.

**plugins/maister/skills/workflow-engine/scripts/lib/node-brief.mjs** (1481 lines)
- `ASK_FORM` (597), `FOLDED_QUESTION` (604), `QUESTION_LINE[host] ?? claude` (625), gate-brief picker choice (646-648), record/ask per host (663-667), `runHost === 'copilot'` (1066).

**plugins/maister/skills/workflow-engine/scripts/lib/checkpoint.mjs** (1319 lines)
- `richPicker` (1039-1054), `plainPicker` / `formOf` (1064-1118), `callOf` / `answerLines` (1128-1143), revise-note multi-select (1180). This is where a previewless rich call for OpenCode would be produced.

**plugins/maister/skills/workflow-engine/scripts/lib/gate-brief.mjs** (3827 lines)
- Picker default `'rich'` (255), `picker === 'plain'` branches (554, 890), `pickerWith` (919-922).

**plugins/maister/skills/workflow-engine/scripts/workflow.mjs** (2428 lines)
- `--host` read at the freeze (316), usage text (477, 495), `--host` refusals (971, 2140), `CLAUDE_PROJECT_DIR` (715, 1076).

**plugins/maister/hooks/block-destructive-commands.mjs** (72 lines)
- `HOOK_SHAPE` (31), `WHITELIST`, `OWN_PREFIX = 'maister:'` (41), `DESTRUCTIVE` regex, deny JSON, fail-closed exit 2. Source of the guard's `judge` logic.

**plugins/maister/hooks/hand-over-question.mjs** (134 lines) and **record-question-outcome.mjs** (256 lines)
- Copilot-only `ask_user` hooks: replace a fresh `.ask.json` call (10-minute freshness, renamed to `.ask.used.json`, signature match) and record person/host/none into `.ask.result.json`. To be re-mapped to OpenCode's question tool.

**plugins/maister/hooks/skill-invocation-reminder.mjs** (38 lines), **post-compact-reminder.mjs** (82 lines), **edition-check.mjs** (48 lines)
- Session-start text, the compaction reminder that clears `.maister/display/sessions/<id>.conventions`, and the Claude-only edition check.

**Makefile** (314 lines)
- `VARIANT ?= dist/copilot` (10), build (14-16), validate (49-311; Copilot-specific greps 53-212 and 241-275), lints taking `--variant=` (110-120), test (278-288), clean (310-311).

**tests/helpers.mjs** (633 lines)
- `bashPath` (70-77), `variantRoot` (93-112, requires `.claude-plugin/plugin.json`), `isolated()` (176-197, Claude environment variables).

**plugins/maister/skills/init/SKILL.md** (341 lines)
- Writes the `subagents` block with Claude and Copilot tiers (150-201; kept in step with `subagents.mjs:156-157`). Needs an OpenCode block that is commented out and provider-neutral.

### Related Files

**plugins/maister/skills/workflow-engine/scripts/lib/ask-record.mjs** (116 lines) — `QUESTION_LINE` per host (35-38), 74, 83, 111.
**plugins/maister/skills/workflow-engine/scripts/lib/runner.mjs** (1030 lines) — Copilot → inline (428-430), `PROCESS_ENV = 'CLAUDE_PID'` (975).
**plugins/maister/skills/workflow-engine/scripts/lib/brief.mjs** (144 lines) — binary host label (128-129).
**plugins/maister/skills/workflow-engine/scripts/lib/run-context.mjs** (372 lines) — `SHIPPED_HOST !== 'copilot' && importsIndex` (329).
**plugins/maister/skills/workflow-engine/scripts/lib/resume-check.mjs** (478 lines) — `INSTALL_2X` (110-116), fallbacks (146, 160).
**plugins/maister/skills/workflow-engine/scripts/lib/items.mjs** (518 lines) — `HOST_LABELS = { copilot: 'Copilot' }` (64).
**plugins/maister/skills/workflow-engine/scripts/lib/reference.mjs** (223 lines) — `ROOT_PREFIX` accepts `${CLAUDE_PLUGIN_ROOT}` (49).
**plugins/maister/skills/workflow-engine/scripts/lib/area-brief.mjs** (325 lines), **question-set.mjs** (607 lines) — plain-picker paths (127-133; 434).
**plugins/maister/skills/workflow-engine/scripts/lib/dispatch-model.mjs**, **scratch-dir.mjs** — host and `CLAUDE_PROJECT_DIR` reads.
**plugins/maister/lib/editions.mjs** (269 lines) — Claude-only edition detection (84, 90).
**plugins/maister/lib/run-dirs.mjs** (116 lines) — pure `runPlace` / `projectRootOf` / `runFolders`, which the question hooks duplicate. Reusable by the plugin.
**plugins/maister/lib/state-scan.mjs**, **stdin.mjs** — pure scan (reusable); stdin reader (exec hooks only).
**plugins/maister/hooks/hooks.json** (48 lines), **platforms/copilot-cli/hooks.json** (67 lines) — registrations per host. OpenCode has none: one plugin replaces them.
**plugins/maister/hooks/display.mjs** (810 lines) — Claude Code panel module, not shipped to OpenCode (the dashboard stands in).
**plugins/maister/.claude-plugin/plugin.json** — name `maister`, 3.1.0, "for Claude Code"; the source of the build's version.
**plugins/maister/skills/workflow-engine/references/** (grammar.md 275 user-scope homes, writing-state.md, gates.md, in-node-questions.md, verbs.md) and **workflows/*.md** (development 11, migration 6, performance 10, product-design 10, research 18 markers).
**Skills** — 170 "copilot" occurrences and 137 picker/host markers across 21 `SKILL.md`/reference files (init, standards-update, update-branch, standards-discover, quick-design, product-design, codebase-analyzer, run, mockup-studio, implementation-plan-executor, implementation-verifier).
**Agents** — 29 under `plugins/maister/agents/`. `implementation-runner.md` (`--host=claude` at 111, 266) and `verification-runner.md` (119, 218) carry markers. Every agent carries the containment, scratch and search sentences.
**Commands** — 5 flat files; `reviews-code-risk.md:19`, `reviews-simplicity.md:19`, `reviews-spec-audit.md:29` hold `--host=claude`.
**platforms/copilot-cli/README.md** — the model for `platforms/opencode/README.md`.
**tools/interface.mjs** — host-free and reusable with `--root/--baseline/--check`. **tools/publish-dist.sh** — Copilot-only, out of scope. **tools/engine-turns.mjs** — `--host=claude|copilot` contributor tool.
**tests/engine/copilot-build.test.mjs** (317 lines) — model for an OpenCode build test (pins `SHIPPED_HOST` in variant and source, 60-61). Other host-touching tests: copilot-autopilot, dispatch-model, hooks, host-markers, marketplace-lint, node-brief, ask-form, resolution, skill-statements, subagents-config, reference, delegation, delegates, engine-turns, verification-runner, interface-file, editions.
**tests/*-lint.mjs** with `--variant=` — frontmatter, browser-tool, dispatch-command, plugin-path, person-text. These accept any directory. `tests/marketplace-lint.mjs` covers the Claude and Copilot channels only.
**.github/workflows/test.yml** (226 lines) — Linux build/validate/test (29-49), Windows job without make (102-142), Copilot publish and install smoke (151-226, unchanged). **release.yml** — Copilot inputs (28, 93, 110).
**.gitattributes** (13 lines), **.gitignore** (dist/ at 16), **package.json** (Node >= 20).
**docs/copilot.md** (449 lines) — section template for `docs/opencode.md`. Also README.md, docs/README.md, CONTRIBUTING.md, CLAUDE.md, `.claude/rules/plugin-authoring.md` (needs an OpenCode section), configuration.md, troubleshooting.md, getting-started.md, commands.md, CHANGELOG.md.

---

## Current Functionality

How a host is chosen and what changes per host:

### Key Components/Functions

- **`SHIPPED_HOST`** (`lib/host.mjs`): the build-time host marker that every script reads.
- **`HOSTS`** (`graph.mjs:133`): the accepted values of `--host` at the freeze and in `dispatch-model`.
- **Host-keyed maps**: `ASK_FORM`, `FOLDED_QUESTION`, `QUESTION_LINE` (node-brief, ask-record), `INSTALL_2X` (resume-check), `HOST_LABELS` (items), per-host tier cells (subagents), `HOOK_SHAPE` (hooks).
- **Binary Copilot branches**: `seedDelegation`, `hostDepth`, `frozenOnCopilot`, `subagents:742/789`, `run-context:329`, `state:1665`, `gate-brief:554/890`, `node-brief:646/1066`, `brief:129`, `runner:428`.
- **Pickers**: the rich profile (`AskUserQuestion` call with previews, `--ask --picker=rich`) and the plain profile (message plus a `requestedSchema` form, `--ask`). Source marks picker passages `<!-- rich-picker -->` / `<!-- plain-picker … -->` and host passages `<!-- claude-code -->` / `<!-- copilot … -->`. The engine strips them when reading source (`graph.mjs:940-959`), and the build renders them.
- **Guard** (`block-destructive-commands.mjs`): Bash PreToolUse, subagent only, whitelist `test-suite-runner`, prefix `maister:`.
- **Question hand-over and outcome record** (Copilot only): replace the retyped question with the engine's printed call while it is fresh, and record who answered beside the run's state for the state writer to check.
- **Reminders**: the session-start rules text, and after compaction the same rules plus clearing the conventions marker.

### Data Flow

Build time: source → `build.sh` rewrites → `dist/copilot/` with `SHIPPED_HOST='copilot'`, its own `hooks.json` and a regenerated `interface.json`. Run time: a skill runs `workflow.mjs freeze --host=<host>` → state records the host and the delegation mode → gate and checkpoint briefs print the host's question form → the session asks with the host's tool → hooks hand over or record the call → the state writer records the answer, refusing one no person gave on Copilot. For OpenCode, the in-process plugin replaces the hook layer, and every map and branch above needs an `opencode` decision.

---

## Dependencies

### Imports (What This Depends On)

- Node.js >= 20 standard library only (zero dependencies). No bash or jq in hooks.
- Copilot build: bash, GNU/BSD sed, awk, find. The OpenCode build must avoid all of them.
- OpenCode V2 (2.3.2): the plugin may use `@opencode/plugin` and `effect`, which OpenCode supplies. It provides `permission.hook("evaluate")` (sessionID, agent, action, resources; refuse with `effect="deny"` and a message) and the question tool `{questions:[{question, header, options:[{label, description}], multiple}]}`, with a free-form answer always added and no previews.

### Consumers (What Depends On This)

- **Every engine verb** reads `HOSTS` / `SHIPPED_HOST` through `subagents`, `graph`, `state`, `node-brief`.
- **Skills and agents** call `workflow.mjs … --host=claude` and `dispatch-model --host=…`. The build rewrites these.
- **Makefile validate / test**, **CI** (Linux and Windows) and **tests/helpers.mjs** consume the generated variant.
- **interface.json** (`tools/interface.mjs`) reflects hooks, gate-request keys and candidate-store shapes.

**Consumer Count**: roughly 15 engine modules, 21 skill files, 2 runner agents, 3 commands, about 18 test files, 2 CI workflows
**Impact Scope**: High. The host seams are shared by all three hosts, and the engine verbs run under every workflow.

---

## Test Coverage

### Test Files

- **tests/engine/copilot-build.test.mjs**: build output, marker rendering, `SHIPPED_HOST` in variant and source.
- **tests/engine/copilot-autopilot.test.mjs**: engine verbs against the Copilot variant (tests named "autopilot (variant): …").
- **tests/engine/dispatch-model.test.mjs**, **subagents-config.test.mjs**, **resolution.test.mjs**: model resolution per host; they pin the `--host` refusal text.
- **tests/engine/delegation.test.mjs**, **delegates.test.mjs**: delegation seeding per host.
- **tests/engine/hooks.test.mjs**: guard, reminders, hand-over, outcome record as subprocesses.
- **tests/engine/node-brief.test.mjs**, **ask-form.test.mjs**, **host-markers.test.mjs**, **skill-statements.test.mjs**, **reference.test.mjs**, **interface-file.test.mjs**, **editions.test.mjs**, **marketplace-lint.test.mjs**.
- **tests/shell-smoke.mjs**: source plugin hooks under several shells.

### Coverage Assessment

- **Test count**: about 18 host-aware engine test files (`node --test tests/engine/*.test.mjs` picks up new files automatically).
- **Gaps**: no OpenCode variant, no test of an in-process plugin, nothing exercising the question tool's previewless shape or `multiple`, and no model-availability check. `variantRoot` assumes a Claude manifest. Runtime OpenCode behaviour (hook firing, compaction, question cancellation in `opencode run`) cannot be covered by the suite and needs a manual scratch-project check.

---

## Coding Patterns

### Naming Conventions

- **Host ids**: lowercase `claude`, `copilot` → add `opencode`; display label `OpenCode`.
- **Plugin names**: `/maister:<name>` where a user types it, `maister:<agent>`, `maister:<skill>` for the Skill tool. The OpenCode build rewrites all of them to `maister-<name>`.
- **Files**: `platforms/<host>/` for generator and host-only files; `tests/engine/<topic>.test.mjs`; `tests/<name>-lint.mjs`.

### Architecture Patterns

- **Style**: functional ES modules, pure functions with thin CLI or stdin entry points, one map per concern keyed by host.
- **Build**: a single source tree, generated variants never committed, stop-on-missing survival greps, a baseline diff for unchanged output.
- **Source rules**: no `tools:` in source agents, three byte-identical sentences per agent, flat commands, one marker per line (closed), one-line `HOOK_SHAPE` / `SHIPPED_HOST`, `haiku` the only model alias in agents.
- **State**: every write through `workflow.mjs`; host frozen into the run's state.

---

## Complexity Assessment

| Factor | Value | Level |
|--------|-------|-------|
| File Size | build template 548 lines; engine modules up to 7728 lines | High |
| Dependencies | Node stdlib only; OpenCode-supplied `@opencode/plugin`, `effect` | Low |
| Consumers | ~15 engine modules, 21 skill files, ~18 test files, 2 CI files | High |
| Test Coverage | strong for Claude/Copilot engine verbs; none for OpenCode | Medium |

### Overall: Complex

A new generator, a new in-process plugin, about 37 engine edit points across shared code, model configuration with a new cell format, Makefile, test and CI wiring, and four documentation targets. All of it must leave the Copilot output byte-identical and Claude behaviour unchanged.

---

## Key Findings

### Strengths
- Host behaviour is already centralised in one marker, one list and named maps, so adding `opencode` is mostly additive.
- The Copilot variant proves out every seam: build, validate, test, helper and docs.
- The checkpoint call already matches OpenCode's question tool except for previews and the multi-select key.
- The `--variant=` lints, `tools/interface.mjs` and the `--baseline` mechanism are reusable as they are.
- The pure helpers in `lib/run-dirs.mjs` and `state-scan.mjs` can be imported straight into the OpenCode plugin.

### Concerns
- Binary `copilot` checks and `?? claude` fallbacks hand a new host Claude's behaviour without any error.
- Hooks export nothing, so reusing them in process means refactoring shared hook code that Claude Code and Copilot also run.
- The bash-only build cannot be shared; two generators will carry parallel rewrite rules (the brief defers a shared transform).
- The edition check and the 2.x install line have no natural OpenCode meaning.
- The prior-art branch kept the engine's host as `claude` and verified nothing at runtime. Borrow from it, but do not build on it.

### Opportunities
- Replace binary branches with explicit per-host tables (`delegation`, `picker`, `label`), so a fourth host fails loudly.
- Derive `graph.mjs:3989` and the `--host` refusal text from `HOSTS`.
- Borrow the guard regexes and plugin hook use from `feature/opencode_converters_v3`. Its PowerShell `Remove-Item` and `rmdir /s /q` coverage is a candidate addition, but adding it changes the guard for every host and needs agreement.

---

## Impact Assessment

- **Primary changes**: new `platforms/opencode/` (Node build script, plugin entry, README); `lib/host.mjs` consumers; `graph.mjs`, `subagents.mjs`, `state.mjs`, `node-brief.mjs`, `checkpoint.mjs`, `gate-brief.mjs`, `ask-record.mjs`, `runner.mjs`, `brief.mjs`, `run-context.mjs`, `resume-check.mjs`, `items.mjs`, `reference.mjs`, `workflow.mjs`; hooks refactored into exported pure logic plus entry wrappers; `Makefile`; `tests/helpers.mjs`.
- **Related changes**: `init/SKILL.md` subagents block; source marker passages where OpenCode needs its own text; `.gitattributes` (if `.ts`); `.github/workflows/test.yml` (Linux and Windows steps); `docs/opencode.md`, README.md, docs/README.md, CONTRIBUTING.md, CLAUDE.md, `.claude/rules/plugin-authoring.md`; `plugins/maister/interface.json` regenerated.
- **Test updates**: new `opencode-build` and variant engine tests; model-choice tests (unset → session, tier < agent < step precedence, unlisted model → one warning); plugin tests (guard, reminders, hand-over freshness, outcome record); updated pinned `--host` error text; a Copilot baseline equality check.

### Risk Level: Medium-High

Shared engine paths and hook code change for every host. Several OpenCode runtime behaviours (tool before/after hooks, compaction event, cancelled questions in `opencode run`, model listing) are unverified. And missed host branches fail silently.

---

## Recommendations

This creates a new capability by modifying existing code:

1. **Engine first, behind explicit tables.** Add `opencode` to `HOSTS`. Replace each binary `copilot` check with a per-host decision: inline delegation with depth 1 and an OpenCode reason; a previewless rich picker with `multiple`; label `OpenCode`; an OpenCode `QUESTION_LINE`; an `INSTALL_2X` entry; an `opencode` cell in `CELL_KEYS` validated as `provider/model[#variant]`, unset meaning session. Derive `graph.mjs:3989` and the refusal text from `HOSTS`. Generalise `frozenOnCopilot` to "frozen inline". Make `projectRoot()`, `claudeConfigDir()` and `ROOT_PREFIX` not depend on `CLAUDE_*` under OpenCode. Cover each in `tests/engine/`, and run `make build` to commit the `interface.json` change.
2. **Refactor hooks into pure modules.** Export `judge(agent, command, ownPrefix)`, the reminder text, conventions-marker removal, `signature` / selection, and `noteOf` / `answersOf` / `typedOf`. Keep stdin wrappers byte-compatible for Claude Code and Copilot, as `tests/engine/hooks.test.mjs` and `make smoke` must show.
3. **Write `platforms/opencode/build.mjs` in Node.** Port the host-neutral steps of `build.sh`: guards, baseline, CRLF strip, survival greps, marker renderers, lib asserts, interface regeneration. Add the OpenCode-only steps: `maister-` naming, generated `/maister-<skill>` commands for user-startable skills, machinery skills hidden, `CLAUDE.md` → `AGENTS.md`, tool and agent-type renames (`Explore` → `explore`), `SHIPPED_HOST = 'opencode'`, `--host=opencode`, no model lines, plugin-root handling. Leave `build.sh` untouched, and compare Copilot output against a baseline.
4. **One plugin entry** that imports the pure modules: rules on session context and after compaction, guard on `permission.hook("evaluate")`, question hand-over and outcome record on the question tool. Verify V2's argument replacement against 2.3.2 before relying on it, and fail open where the hook cannot act.
5. **Wiring.** `OPENCODE_VARIANT ?= dist/opencode`, a build target, an OpenCode validate block (its own greps, the `--variant=` lints, the three agent sentences, no `CLAUDE_*`, no model names, no unprefixed names), a test target building a scratch OpenCode copy, `clean`, a generalized `variantRoot`, and CI steps in the Linux and Windows jobs only (no publish).
6. **Docs last**, from the build's actual change list: `docs/opencode.md` following `docs/copilot.md`'s sections, the README block and comparison column, a docs index row, the shipped README, CONTRIBUTING, CLAUDE.md and the authoring rules.

---

## Next Steps

Hand this report to the gap analysis. It should settle the two choice questions (the edition check on OpenCode and the 2.x install line), confirm the technical choices (plugin entry file type, plugin-root delivery, model listing source), and turn the 37-point engine edit list into specification requirements with the test each one needs.
