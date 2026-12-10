# Specification: Maister on OpenCode V2

## TL;DR
- Maister gains a third generated host, OpenCode V2. A new Node build, `platforms/opencode/build.mjs`, writes it to `dist/opencode/`, and `build.sh` stays untouched.
- One in-process plugin entry (`plugin.mjs`, `Plugin.define` from `@opencode/plugin`) does every OpenCode job: it registers the `maister-` skills, agents, commands and hidden per-model agent copies, places the session rules, runs the guard, hands over questions, records who answered, and gives each shell a session id. A Node install script installs, updates and removes it.
- The engine handles the `opencode` host explicitly at about 30 host sites: inline delegation, a new `opencode` question profile (no previews, `multiple`, no Other), `provider/model[#variant]` model cells, and no `CLAUDE_*` reads. Claude Code and Copilot behaviour stays byte-identical.
- The first task group is a spike against the installed OpenCode 2.3.2. Its findings fix the exact hook names, the plugin-entry spelling and the question tool's result shape before anything builds on them.
- English documentation (`docs/opencode.md`, README, docs index, the build README, CONTRIBUTING, CLAUDE.md, authoring rules) lists what was converted and how to use it.

## Key Decisions
- Registered agents never carry a model; every model you set reaches an agent through a hidden copy `maister-<agent>--<model slug>` that the plugin registers — one mechanism covers tier, agent and step settings alike, since OpenCode's `subagent` tool takes no model per call and a tier's model depends on the plan tier and the run (decision models-per-step).
- The plugin registers a copy for every OpenCode model named in the sources `frozenSubagents` reads (the project's `.maister/config.yml`, every overlay and its profiles, the handed-in ladder) and in the frozen `subagents` blocks of unfinished runs. `dispatch-model --host=opencode` names the agent id to dispatch, never a model field — that way a run frozen before a configuration edit still finds its copies.
- A set model's availability is checked once per run, at the freeze, against `opencode models`. An unlisted model is warned about once by name and recorded, and `dispatch-model` then names the base agent (the session's model) — this settles brief step 7's "warned once" and clarification clarifications-model-list.
- The engine runs `opencode models` through the binary the plugin names in `MAISTER_OPENCODE_BIN` (OpenCode's own executable), with no shell, so Windows `.cmd` shims never need one. A run that cannot list models skips the check with one warning — this keeps the zero-shell rule.
- The OpenCode build writes into a sibling temporary folder and renames it into place only when every rewrite and survival check passed — this settles brief step 1, "never a half-converted tree".
- Host-marked source passages are resolved per passage from a table in the OpenCode build: question-shape passages keep the Claude Code side and concurrency or delegation passages keep the Copilot side. A passage missing from the table stops the build. Source markdown stays untouched (decision opencode-prose-place), and a new passage forces a decision.
- Hook scripts export their pure logic and run their stdin entry only when they are the process's main module. Each reminder text stays in its own hook file, so the gate-rule lint counts (8 full, 10 tail) do not change (decision hook-logic-sharing).
- OpenCode's checks live in a Node lint, `tests/opencode-lint.mjs --variant=<dir>`, which `make validate` and the Windows CI job (no `make` there) both run — this settles decision ci-scope.
- On OpenCode the guard judges only agents named `maister-…`, copies included. It adds the PowerShell and cmd data-loss forms there and nowhere else (decision guard-windows-shell, brief step 9).
- The OpenCode build keeps `.claude-plugin/plugin.json` (name `maister`, the source version, an OpenCode description). `graph.mjs` `pluginName`, `subagents.mjs` `shippedPluginName` and `tools/interface.mjs` therefore still read `maister` — the same reuse the Copilot build makes. The names the engine prints for a session to dispatch do not work unchanged: `node-brief.mjs` `dispatchName` prints `maister:<agent>` today, and on OpenCode it prints `maister-<agent>` or a hidden copy's id (see *Engine host sites*).

## Open Questions / Risks
- If OpenCode 2.3.2 cannot register skills, agents and commands from a plugin, installing in one step fails for you. Configuration folder entries were ruled out (registration-by-plugin), and the spike (first task group) proves registration first → if it fails, the implementation stops and asks you before building on another route.
- If a changed `input` in the question tool's `execute.before` does not reach the tool, you may be asked the session's retyped question rather than the engine's. The spike and verification exercise it → the hand-over then fails open, and the answer record still runs.
- The OpenCode question tool's result shape (selected labels per question, cancellation) is not yet observed, so the record of who answered could misread an answer. The spike records the shape → the pure `noteOf` for OpenCode reads it, and its tests pin it. If the spike cannot read an answer from `execute.after`, the plugin writes no note; with no note, `answerEvidence` returns null and nothing is refused, as the hand-over fails open.
- If you edit `.maister/config.yml` mid-session and then start a run, a step can name a hidden copy the plugin has not registered, and the subagent call fails until OpenCode restarts. Copies are registered at session start → the guide's troubleshooting names the restart.
- OpenCode also reads Claude Code's skill folder, so in a session your Claude Code Maister may appear beside the `maister-` one. The scope answer scope-claude-copy keeps this unhandled → nothing changes unless you ask for it later.
- About 30 edits land in engine code that Claude Code and Copilot share, so a slip would change their behaviour. Verification runs the full suite, `make smoke` and a Copilot build diff before and after (markdown byte-identical; `.mjs` and `interface.json` differ only by OpenCode additions).
- If your build folder sits under a path with a space (common in Windows user folders), a command the build wrote could fail in a shell that does not take single quotes as quoting, such as cmd. The build writes its absolute plugin root single-quoted wherever it runs as a command, as `skill-invocation-reminder.mjs:24` and `ask-record.mjs:59` already do → the build test that builds into a folder with a space and runs a rewritten command under bash, PowerShell and cmd shows whether it holds.

## Goal
Make Maister run fully on OpenCode V2 as a third generated host, built from the one source in `plugins/maister/`, with every host-aware script taught OpenCode and an English guide to what changed and how to use it, while Claude Code and Copilot stay unchanged.

## User Stories

### user-story-install (confirmed)
- **Actor:** you, in your Maister checkout.
- **Entry point:** one build command, then one install step.
- **Action:** build the OpenCode version and add it to OpenCode's global configuration; the install removes an earlier OpenCode Maister first.
- **State change:** OpenCode's global configuration gains one Maister plugin entry; nothing is written to any project.
- **Visible afterwards:** OpenCode, started in any project, lists `/maister-…` commands and skills, and Maister's agents are offered as subagents.

### user-story-run-workflow (confirmed)
- **Actor:** you, in an OpenCode session.
- **Entry point:** a `/maister-<name>` command with a task.
- **Action:** the workflow runs end to end.
- **State change:** the run is frozen under `.maister/tasks/`, its agents run as OpenCode subagents dispatched from the main session and waited for, every checkpoint is asked with the question tool and your answers are recorded with who answered.
- **Visible afterwards:** the start banner and dashboard link, every checkpoint, the wrap-up — as in Claude Code.

### user-story-guard (confirmed)
- **Actor:** a Maister subagent.
- **Entry point:** a shell call.
- **Action:** a data-loss command (POSIX, PowerShell or cmd form).
- **State change:** none; OpenCode refuses the call.
- **Visible afterwards:** the guard's message naming the command and why; the main session and `maister-test-suite-runner` are not blocked.

### user-story-reminders (confirmed)
- **Actor:** you, opening an OpenCode session or one that compacts.
- **Entry point:** session start, compaction.
- **Action:** the plugin places Maister's rules in the session's instructions and places them again after compaction, clearing the session's conventions marker.
- **State change:** the session's instructions; the marker keyed by the plugin-set Maister session id is removed after compaction.
- **Visible afterwards:** a resumed run still asks at each checkpoint, and the next step prints the conventions whole.

### user-story-update (confirmed)
- **Actor:** you, after pulling a Maister change.
- **Entry point:** the same build and install steps.
- **Action:** rebuild and reinstall; restart OpenCode.
- **State change:** the plugin entry points at the new build; removal is OpenCode's plugin removal or the install script's remove mode.
- **Visible afterwards:** the new version in OpenCode; nothing left behind after removal.

### user-story-guide (confirmed)
- **Actor:** you.
- **Entry point:** `docs/opencode.md`.
- **Action:** read what differs from Claude Code and how to build, install, update, remove, start each workflow and choose models.
- **State change:** none.
- **Visible afterwards:** the guide, the README's OpenCode block, and the build's own README.

## Assumptions
- Stated assumption: the engine's existing Copilot inline-delegation path (`state.mjs` seedDelegation, `runner.mjs`) is reused for OpenCode by giving `opencode` the same inline answer — settled by the scope answer "inline delegation as on Copilot".
- Stated assumption: the Copilot test variant mechanism (`MAISTER_TEST_VARIANT`, `variantRoot`) is generalized or duplicated for an OpenCode variant — settled by brief step 15.
- Confirmed: no visual assets; the change has no user interface.

## Core Requirements
| Id | Requirement | Serves | Settled in |
|---|---|---|---|
| 1 | `make build` builds the OpenCode version from `plugins/maister/` into an ignored `dist/opencode/` (or `OPENCODE_VARIANT`) with Node 20 and no bash, keeping the source version, writing its own `interface.json`, stopping on any construct it cannot rewrite, and leaving `build.sh` untouched. | user-story-install, user-story-update | The OpenCode build; Build rewrites; Make, tests and CI |
| 2 | One Node install script installs or updates Maister as one entry in OpenCode's global configuration (removing an earlier OpenCode Maister first, idempotent, never touching `~/.claude` or any project) and has a remove mode; the build's last line prints its absolute install command. | user-story-install, user-story-update | The install script; First spike against OpenCode 2.3.2 |
| 3 | Every skill, agent and command is registered as `maister-<name>`, with every reference rewritten to match. Each user-startable skill gets a generated `/maister-<skill>` command beside the five source commands. The six `user-invocable: false` skills get no command and stay listed, described as internal. The `maister-` prefix keeps every Maister name apart from OpenCode's own and yours; an id that collides anyway is left to OpenCode's resolution and the plugin logs it. | user-story-install, user-story-run-workflow, user-story-guide | Build rewrites; Registry and registration |
| 4 | A `/maister-<name>` command starts or resumes a workflow as on Claude Code. Hand-offs go through OpenCode's `skill` tool by the prefixed name, a 2.x task directory is refused with a line pointing to finishing it on Claude Code or Copilot with Maister 2.x, and instructions written for `CLAUDE.md` go to `AGENTS.md`. | user-story-run-workflow | Build rewrites; Engine host sites |
| 5 | Every OpenCode run freezes inline delegation. The main session dispatches every agent through the `subagent` tool and waits for each agent's (and each wave's) completion before reading output. `Explore` is OpenCode's `explore`, and no Maister agent can dispatch another. | user-story-run-workflow | Engine host sites; Build rewrites; Registry and registration |
| 6 | Every checkpoint and in-step question is asked with OpenCode's question tool in the new `opencode` profile: one to four questions, a header, two to four options with label and description, the recommended option first, `multiple` for multi-select, no previews and no Other. A dismissed question is asked again; in a non-interactive run the workflow stops at its first checkpoint. | user-story-run-workflow | The OpenCode question profile and records; Engine host sites |
| 7 | Every agent runs on the session's model unless `.maister/config.yml` sets an `opencode` cell (`provider/model[#variant]`) per tier, per agent or per step (precedence step over agent over tier). Tiers follow Claude Code's table, effort is never sent, an unlisted model falls back to the session's model with one warning, and `/maister-init` writes the OpenCode block commented out. | user-story-run-workflow | Models on OpenCode; Registry and registration |
| 8 | The plugin places Maister's rules in each session's instructions at start and again after compaction, removing the session's conventions marker; in a project without `.maister/` the rules still name the commands. | user-story-reminders | The plugin entry and its jobs; Hook logic as exported functions |
| 9 | On OpenCode the guard refuses, with the guard's message, the POSIX, PowerShell and cmd forms of the data-loss commands for every `maister-` subagent (hidden copies included) except `maister-test-suite-runner`. It lets the main session and non-Maister agents through and leaves unmatched commands to OpenCode's permissions; Claude Code and Copilot are unchanged. | user-story-guard | The plugin entry and its jobs; Hook logic as exported functions |
| 10 | The plugin puts the engine's printed question in place of the session's retyped one, once and only while fresh and matching, and after each question records who answered beside the run's state, so the state writer refuses an answer no person gave. | user-story-run-workflow | The plugin entry and its jobs; The OpenCode question profile and records |
| 11 | OpenCode runs no edition check: the edition-check hook is not shipped, and the install's removal of an earlier OpenCode Maister keeps two from loading together. | user-story-install, user-story-update | The OpenCode build; The install script |
| 12 | Every host-aware script learns its host from `SHIPPED_HOST`. Every host list, map and binary branch gains an explicit `opencode` entry, and a missing one fails loudly. Scripts find the plugin from their own location and the project from the session's working directory, never from a `CLAUDE_*` variable, on OpenCode. | user-story-run-workflow | Engine host sites |
| 13 | A run in OpenCode opens and updates its browser dashboard with its link in the start banner; no run panel ships, and `display.mjs` and `edition-check.mjs` are the hook scripts not carried over, and the guide's change list says why. | user-story-run-workflow, user-story-guide | The OpenCode build; Documentation |
| 14 | Research steps use OpenCode's `websearch` where available. When it is unavailable they say so in one line, gather from the project and fetchable pages, mark their findings as gathered without web search, and never fail the run. | user-story-run-workflow | Build rewrites |
| 15 | `make validate` builds the OpenCode version and fails on each construct brief step 15 lists. `make test` runs the engine suite against a scratch OpenCode build plus model-choice, plugin and install tests. | user-story-install, user-story-update | Make, tests and CI |
| 16 | `docs/opencode.md` (English) covers what Maister on OpenCode is, the differences, prerequisites, build, install, update, remove, each workflow, models (a worked Qwen plus Claude example), troubleshooting and a change list of every converted part. The README, `docs/README.md`, `platforms/opencode/README.md`, `CONTRIBUTING.md`, `CLAUDE.md` and `.claude/rules/plugin-authoring.md` are updated. | user-story-guide | Documentation |
| 17 | Quick-plan and quick-bugfix draft their plan without editing anything, then ask approval with the question tool, as on Copilot. | user-story-run-workflow | Build rewrites |
| 18 | The guard, reminder, hand-over and answer-record logic becomes exported pure functions. Both the existing hook scripts (unchanged in behaviour) and the OpenCode plugin import them. | user-story-guard, user-story-reminders, user-story-run-workflow | Hook logic as exported functions |
| 19 | OpenCode-specific wording lives only in the OpenCode build's rewrites, the plugin's texts and the engine's printed output, and every source markdown file is left untouched. | user-story-run-workflow | Build rewrites; The OpenCode question profile and records |
| 20 | The plugin sets a Maister session id (`MAISTER_SESSION_ID`) in every shell the session starts, and on OpenCode the engine reads it where it reads `CLAUDE_CODE_SESSION_ID` elsewhere. | user-story-reminders | The plugin entry and its jobs; Engine host sites |
| 21 | The build writes its own absolute path, with forward slashes, wherever the source's prose names the plugin-root variable, single-quoted wherever it runs as a command, so a build folder whose path holds a space works. | user-story-install, user-story-run-workflow | Build rewrites |
| 22 | The Linux and Windows CI jobs build, validate and test the OpenCode version, and nothing publishes it. | user-story-install, user-story-update | Make, tests and CI |
| 23 | Claude Code and Copilot behave exactly as before: Copilot's built markdown is byte-identical, and shared `.mjs` and `interface.json` differ only by OpenCode additions, with every existing test passing unchanged apart from the pinned `--host` refusal text. | all | Engine host sites; Make, tests and CI |

### Requirement 2
- Modes: `install` (the default) and `update`, which are the same idempotent operation, and `remove`. Running install twice leaves the configuration byte-identical.
- An earlier OpenCode Maister is any configured plugin entry that points into a folder holding `.claude-plugin/plugin.json` named `maister` with `lib/host.mjs` set to `opencode`. Every such entry is removed before the new one is added. An entry whose folder no longer exists is left in place, and its exact text is printed with the line to remove it by hand.
- The script never reads or writes `~/.claude` or any project. Removal leaves no Maister entry and changes nothing else in the file.

### Requirement 6
- The question tool's arguments are `{questions:[{question, header, options:[{label, description}], multiple}]}`. The recommended option comes first and its label ends in "(Recommended)".
- Where a preview would have carried detail, the question text and the option descriptions carry what the choice needs. More details writes the full context, then asks the same question again.
- A dismissed question records nothing and is asked again. If it is dismissed or cancelled again, which `opencode run` does to every question, the workflow stops and says it needs an interactive OpenCode session. It never takes a default.

### Requirement 7
- Model ids are `provider/model` with an optional `#variant` (the reasoning level). A cell holding a Claude alias, a Copilot id without a provider, or whitespace is refused with a message naming the expected form.
- With nothing set, every agent call dispatches the base `maister-<agent>`, which carries no model.
- The built-in `explore` agent always runs on OpenCode's own setting for it. A model set for `Explore` gets one note pointing to OpenCode's `agent.explore.model`.

### Requirement 9
- The POSIX forms are those the guard matches today. The PowerShell forms are `Remove-Item` and its aliases (`rm`, `ri`, `del`, `erase`, `rd`, `rmdir`) when the command carries both a recurse switch (`-Recurse` or any unambiguous prefix, `-r`) and a force switch (`-Force`, `-fo…`), in any order.
- The cmd forms are `rd` or `rmdir` with `/s`, and `del` or `erase` with `/s` together with `/q` or `/f`, case-insensitive, also inside `cmd /c` and `powershell -Command`.
- An agent's bare name is its id without the `maister-` prefix and without a `--<model slug>` suffix, so a hidden copy is judged as its base agent.

## Reusable Components

### Existing Code to Leverage
| What | Where | How it is used |
|---|---|---|
| Copilot generator steps that do not depend on the host | `platforms/copilot-cli/build.sh` (output guards 42-79, baseline 81-104, CRLF strip 115-122, dropped files 136-138, plan-mode rewrite 244-267, `Explore` rewrite 269-289, `SHIPPED_HOST` rewrite 327-337, picker and host-passage renderers 460-511, lib asserts 527-534, interface regeneration 536-546) | Ported to Node in `platforms/opencode/build.mjs` with the same rules and refusal style; `build.sh` itself is not edited |
| Interface generator | `tools/interface.mjs` (`--root`, `--baseline`, `--check`; tolerates a tree without `hooks/hooks.json`) | Called by the OpenCode build to write `dist/opencode/interface.json`, unchanged |
| Host marker | `plugins/maister/lib/host.mjs` | The OpenCode build rewrites its one line to `'opencode'`; only its comment changes in source |
| Host list | `skills/workflow-engine/scripts/lib/graph.mjs:133` `HOSTS` | Gains `opencode`; the per-host `delegates` validation (`graph.mjs:2556-2560`) picks it up with no further edit |
| Rich checkpoint call and answer lines | `lib/checkpoint.mjs:1128-1143` (`callOf`, `answerLines`) | The OpenCode call is `callOf` without previews and with `multiple`; `answerLines` maps labels to ids unchanged |
| Inline delegation | `lib/state.mjs:4008-4045` (`seedDelegation`, `hostDepth`, `COPILOT_REASON`), `lib/runner.mjs:428-430` | The same inline answer, with an OpenCode reason and depth 1 |
| Answer evidence and record | `lib/ask-record.mjs` (`recordAsk`, `retireNote`, `printedAsk`), `lib/state.mjs:1665`, `:5238` (`answerEvidence`) | Turned on for the `opencode` host; the `.ask.result.json` note keeps Copilot's shape, so the state writer's checks are reused |
| Model resolution | `lib/subagents.mjs` (`SHIPPED`, `resolveAgent`, `readConfigBlock`, `frozenSubagents`), `lib/dispatch-model.mjs` | One more cell key and host branch; the precedence code is reused as it stands |
| Run paths and state scan | `plugins/maister/lib/run-dirs.mjs` (`runPlace`, `projectRootOf`), `lib/state-scan.mjs`, engine `lib/state-read.mjs` (`parse`) | The plugin's hand-over, answer record and copy registration import them instead of duplicating them |
| Hook logic | `hooks/block-destructive-commands.mjs` (`DESTRUCTIVE`, whitelist), `hooks/hand-over-question.mjs` (freshness, used-once rename, newest run), `hooks/record-question-outcome.mjs` (`noteOf`, `typedOf`, run tying, atomic note write), `hooks/skill-invocation-reminder.mjs`, `hooks/post-compact-reminder.mjs` | Exported as pure functions and imported by `platforms/opencode/jobs.mjs` |
| Absolute path in `reference --at` | `lib/reference.mjs:159-170` (`locate` accepts an absolute path inside the plugin) | Needs no change for build-written absolute paths; an OpenCode variant test covers it |
| Variant-taking lints | `tests/frontmatter-lint.mjs`, `browser-tool-lint.mjs`, `dispatch-command-lint.mjs`, `plugin-path-lint.mjs`, `person-text-lint.mjs` (`--variant=`) | Run on `dist/opencode` as they are |
| Test helpers | `tests/helpers.mjs` (`variantRoot`, `verb`, `isolated`, `bashPath`) | `variantRoot` is generalized to an OpenCode variant |
| Template documents | `docs/copilot.md`, `platforms/copilot-cli/README.md`, `tests/engine/copilot-build.test.mjs`, `copilot-autopilot.test.mjs` | Section and test models for their OpenCode counterparts |

### New Components Required
| What | Why existing code cannot be reused |
|---|---|
| `platforms/opencode/build.mjs` | `build.sh` needs bash, `sed -i`, awk and find, and it writes the `maister:` namespace forms that the OpenCode build must turn into `maister-` names. The brief requires Node with no bash and leaves `build.sh` untouched. |
| `platforms/opencode/plugin.mjs` (entry) and `platforms/opencode/jobs.mjs` | No in-process plugin exists. The hooks are stdin/stdout scripts. `jobs.mjs` holds the event handlers as plain functions, testable without `@opencode/plugin`, and the entry only wires them to OpenCode's events. |
| `platforms/opencode/install.mjs` | `opencode plugin add` takes only npm or git specifiers (checked against 2.3.2), so a local build needs its own install, update and remove. |
| `platforms/opencode/passages.json` (host-passage table) and `platforms/opencode/init-subagents.yml` (init's OpenCode block) | OpenCode needs per-passage choices and its own init block without editing source markdown (decision opencode-prose-place). |
| `platforms/opencode/README.md` | Shipped inside the build. A shipped file may not cite this repository's `docs/`. |
| `plugins/maister/lib/host-env.mjs` | One table of the environment names each host reads (project dir, config dir, session id, subagent depth, process id). On OpenCode it answers the `MAISTER_` names or none, so no engine module reads a `CLAUDE_*` variable there. |
| `tests/opencode-lint.mjs` | The OpenCode validate checks must run on Windows CI without `make`. |
| Tests `tests/engine/opencode-*.test.mjs` | No test covers an OpenCode variant, an in-process plugin, the `opencode` profile, the install or OpenCode model choice. |
| `docs/opencode.md` | No OpenCode guide exists. |

## Technical Approach

### First spike against OpenCode 2.3.2
The first task group runs in a scratch project against the installed `opencode v2.3.2` with a throwaway plugin. It records each finding in `plugin.mjs`'s header comment, which later groups build on:
- whether `ctx.skill.transform`, `ctx.agent.transform` and `ctx.command.transform` registrations show up (`opencode debug agents`, the `/` menu), and whether a skill with `autoinvoke: true` and an "Internal to Maister" description loads by name from another skill;
- whether an agent registered with `model` (and a `#variant`, or the record's own variant field) runs on that model, and whether `hidden: true` keeps a copy out of the agent list while it stays dispatchable;
- whether `tool` `execute.before` on the question tool can replace its `input`, and what `execute.after` receives for an answer, a dismissal and an `opencode run` cancellation;
- the event or hook names for session instructions, compaction and the shell environment (`shell` `create.before` or its 2.3.2 equivalent);
- the plugin-entry spelling accepted in the global configuration's `plugin` list for a local file, whether `opencode plugin remove` removes it, and the configuration path `opencode debug paths` prints;
- whether `process.execPath` inside the plugin is the `opencode` executable that `models` runs on;
- whether a local `plugin.mjs` importing `@opencode/plugin` loads with no `node_modules` beside it;
- the input `permission.hook("evaluate")` receives for a subagent's shell call, with the agent id and the command field;
- the subagent tool's argument names.

If registration fails, the run stops and asks you. Any other negative finding takes the fallback named in Open Questions / Risks.

### The OpenCode build
`node platforms/opencode/build.mjs [--out DIR] [--baseline FILE] [--require-baseline]`, default `dist/opencode`:
- **Guards**, as in `build.sh`. It never replaces the source, a folder inside or holding it, or a non-empty folder that is not an OpenCode build. It refuses a source file that already holds its placeholder.
- **Staging.** It copies `plugins/maister/` into `<out>.building-<pid>` and works there. Only after every check passed does it rename `<out>` to `<out>.previous-<pid>`, rename the staging folder to `<out>`, then delete the previous folder. On a failure at the second rename it renames the previous folder back. A failure before the swap removes the staging folder and leaves the earlier build as it was.
- **Dropped:** `hooks/hooks.json`, `hooks/display.mjs`, `hooks/edition-check.mjs`, `types/`, `tsconfig.json` and the source `interface.json`. The kept hook scripts ship for their exported functions.
- **CR strip** on every `*.md` before the anchored rewrites.
- **Added:** `plugin.mjs`, `jobs.mjs`, `install.mjs` and `README.md` from `platforms/opencode/`, and `registry.json` (see *Registry and registration*).
- **Manifest:** `.claude-plugin/plugin.json` keeps name and version, with its description rewritten for OpenCode.
- **Asserts:** `lib/host.mjs` reads `'opencode'`. The plugin entry imports only `@opencode/plugin` and relative modules. No kept hook script starts a process.
- **Interface:** `tools/interface.mjs --root <staging>` writes the build's own `interface.json`, versioned against `--baseline` or the earlier build's.
- **Last line printed:** `Install: node <absolute out>/install.mjs` (forward slashes, the path single-quoted as *Build rewrites*, Plugin root, says).

### Build rewrites
The build applies these to every shipped `*.md` and to the text of `hooks/skill-invocation-reminder.mjs` and `hooks/post-compact-reminder.mjs`. Each rule is anchored, and a construct one of them should have removed that survives stops the build with the file, line and construct:
- **Names.** Frontmatter `name:` of skills, agents and commands becomes `maister-<name>`. Every `/maister:<name>`, `maister:<agent>` and `maister:<skill>` becomes `maister-<name>`. A `maister:` form naming nothing the build ships stops it.
- **Tools.** `AskUserQuestion` becomes the `question` tool. Skill tool becomes `skill` tool. Task tool becomes `subagent` tool, with `subagent_type` becoming the agent the call names. The Bash tool becomes `shell`, anchored to the tool name ("Bash tool", "via Bash", "`Bash`"); "Git Bash" (`workflow-engine/SKILL.md:144`) is left alone. `WebSearch`/`WebFetch` become `websearch`/`webfetch`. The `Explore` agent type becomes `explore`, and `general-purpose` becomes `general` (decision tool-renames).
- **Waiting.** Each `run_in_background` instruction and the delegation rule say to wait for the agent's completion message, every agent of a wave included, before reading its output (decision wait-for-subagents).
- **Plan mode.** The `EnterPlanMode`/`ExitPlanMode` lines in `quick-plan/SKILL.md` and `quick-bugfix/SKILL.md` become: draft the plan without editing anything, then ask approval with the question tool before implementing. This ports `build.sh` lines 244-267.
- **Instructions file.** `CLAUDE.md` becomes `AGENTS.md`, and `.claude/CLAUDE.md` becomes `AGENTS.md`.
- **Plugin root.** `${CLAUDE_PLUGIN_ROOT}` and `$CLAUDE_PLUGIN_ROOT` become the build's absolute path with forward slashes. Wherever that path runs as a command, the build writes it single-quoted, as the engine's briefs already do (`skill-invocation-reminder.mjs:24`, `ask-record.mjs:59`); a build folder with spaces is accepted. `<plugin root>` placeholders stay, resolved by the session rules' plugin-root line as on the other hosts. Any other `CLAUDE_*` name in markdown stops the build.
- **Host variables in references.** Three reference lines get anchored rewrites to the OpenCode facts *Engine host sites* settles: `workflow-engine/references/gates.md:586` names `MAISTER_SESSION_ID`, the id the plugin sets, in place of `CLAUDE_CODE_SESSION_ID`; `references/grammar.md:275` drops "(or under `CLAUDE_CONFIG_DIR`)" and adds OpenCode's configuration folder as a user home; `references/writing-state.md:209-212` says that on `opencode` the mode is always `inline` at depth 1. A `CLAUDE_*` name in markdown that survives these rewrites still stops the build.
- **Reminder text.** In `skill-invocation-reminder.mjs`'s delegation rule, "on the model and effort the engine prints for it" becomes "dispatching the agent id the engine prints". Its gate rule's Claude Code permission-mode list "(auto / acceptEdits / bypassPermissions)" becomes OpenCode's wording for auto-approval (permissions set to `allow`).
- **Engine flags.** `--host=claude` becomes `--host=opencode`. `--picker=rich` becomes `--picker=opencode`. The dispatch phrase "give the call the model and effort it prints, leaving out a field printed as `omit`" (and its variants naming `` `model` and `effort` ``) becomes "dispatch the agent it names". Its survival check is "`` `model` and `effort` ``" or "leaving out a field printed as `omit`" in shipped markdown; other "model and effort" wording is left as is, since the session rules and the engine's printed lines say what to dispatch on OpenCode.
- **Install lines.** The only `/plugin` lines in source markdown, `workflow-engine/SKILL.md:252-254`, are the 2.x fallback this spec drops on OpenCode. An anchored rewrite makes them say that a terminal-driver run tells the user to install Node.js 20 or newer. No `/plugin` form may survive.
- **Agents.** Every `model:` line is dropped, so no agent carries a model.
- **Passages.** Picker passages keep the `<!-- rich-picker -->` side and drop the plain one. `platforms/opencode/passages.json` lists the eight picker passages too: each one's row says either "keep with rewrites" or "replace with the text in the row". Host passages are resolved by `platforms/opencode/passages.json` (file, ordinal, `claude-code` or `copilot`): question-shape passages keep `claude-code` and message-sharing and delegation passages keep `copilot`. A passage the table does not list, or a table row whose passage is gone, stops the build.
- **Previews.** Prose in kept rich passages that tells the session to pass previews is rewritten, by its `passages.json` row, to the descriptions-only rule of requirement 6. The survival check is that no shipped markdown holds the word `preview` outside a passage whose row allows it.
- **Init.** The fenced `subagents` block in `init/SKILL.md` (lines 152-200) is replaced whole by `platforms/opencode/init-subagents.yml` (see *Models on OpenCode*). A missing anchor stops the build.
- **Research.** `agents/information-gatherer.md` and `agents/research-planner.md` gain the no-web-search line of requirement 14 beside their web tools.

### Registry and registration
- **Commands.** The build generates `commands/<skill>.md` for each of the 16 skills without `user-invocable: false`: development, init, migration, mockup-studio, performance, product-design, quick-bugfix, quick-design, quick-dev, quick-plan, research, run, standards-discover, standards-update, update-branch, workflow-author. Each tells the session to load `maister-<skill>` with the `skill` tool and to pass the typed arguments as a block of their own, word for word (the person-text rule). A name that collides with a source command (work, reviews-code-risk, reviews-simplicity, reviews-spec, reviews-spec-audit) stops the build.
- **`registry.json`** lists every skill (`id`, `name`, `description`, `internal`, `path`), agent (`id`, `description`, `path`) and command (`id`, `description`, `path`). The six internal skills (workflow-engine, orchestrator-framework, implementation-plan-executor, implementation-verifier, docs-manager, codebase-analyzer) carry `internal: true` and a description opening "Internal to Maister — loaded by Maister's own skills, never started for a person's task" (decision machinery-skills-hidden, as requirements.md settled it).
- **At load**, the plugin reads `registry.json` and adds each record through the matching transform. Skills get `autoinvoke: true` and their file's body. Agents get `mode: subagent`, the body as `system`, the description, permissions that deny the `subagent` tool (no nesting, brief step 5), and no model. An agent whose frontmatter lists `skills:` (`docs-operator` preloads `docs-manager`) has each named skill's body appended to its `system` text; a preload naming no shipped skill stops the build.
- **Hidden copies.** The plugin reads the same sources `frozenSubagents` reads: the project's `.maister/config.yml` (`subagents.mjs` `readConfigBlock`), every overlay under `.maister/workflows/` and its profiles, and the handed-in ladder the session's environment names; and the frozen `orchestrator.options.subagents` of every run under `.maister/tasks/` that has not ended. It takes every OpenCode model they name through the new `opencodeModelsOf(block)`, and for each Maister agent and each such model it registers a copy `maister-<agent>--<slug>` with `hidden: true` and `model` set. The slug is the model lowercased, with each run of characters outside `a-z0-9` turned into `-`, and comes from `opencodeCopyId(agent, model)`.
- **Collisions.** An id that already exists from another source keeps OpenCode's own resolution, and the plugin writes one line naming it to OpenCode's log.

### The plugin entry and its jobs
`plugin.mjs` exports one `Plugin.define` from `@opencode/plugin` and maps each event to one function of `jobs.mjs`. Every job fails open except the guard:
- **Session instructions.** At session start the rules text from `skill-invocation-reminder.mjs`'s exported function goes in as rewritten by the build. It names `/maister-*` commands, the `skill`, `subagent` and `question` tools and the absolute plugin root. `jobs.mjs` appends one OpenCode paragraph of its own to it, holding the wait rule (wait for each agent's completion message, every agent of a wave included, before reading its output) and the dismissal rule (a dismissed or cancelled question is asked again once; dismissed or cancelled again, the workflow stops and says it needs an interactive OpenCode session).
- **Compaction.** After compaction the plugin places the rules and `post-compact-reminder.mjs`'s reminder again. Where `.maister/tasks` exists it removes `.maister/display/sessions/<session id>.conventions` through the exported function.
- **Guard.** On `permission.hook("evaluate")` for a shell action the plugin calls `judge({agent, command, host: 'opencode'})`. A refusal returns `effect: "deny"` with the guard's message (`Destructive command blocked for agent '<agent>': <first 80 characters>`). Only an evaluation the plugin recognises as a shell action by a `maister-` agent is judged; when such a call's command cannot be read it is denied, and every other evaluation passes untouched.
- **Shell environment.** For every shell the session starts the plugin sets `MAISTER_SESSION_ID` (the OpenCode session id, only when it matches `SESSION_ID`) and `MAISTER_OPENCODE_BIN` (`process.execPath`, when the spike shows it is OpenCode's executable).
- **Question hand-over** (`tool` `execute.before`, question tool, main session only). The plugin takes the newest `.ask.json` under the project root that is younger than 10 minutes and holds a call with the same number of questions and the same option labels per question as the input (trimmed, case-folded). It replaces the input with that one call, marks it used, and renames the record to `.ask.used.json` once each of its calls is used. A missing, stale or different record leaves the input as written.
- **Answer record** (`tool` `execute.after` and failure). The plugin ties the result to a run as `record-question-outcome.mjs` does and writes `.ask.result.json` atomically. The outcome is `person` with `answers` mapped to the record's question and option ids and `typed` for free-form answers, or `none` for a dismissal, cancellation, empty answer or failure. OpenCode has no "nobody there" result, so `host` is never written. If the spike cannot read an answer from `execute.after`, the plugin writes no note; with no note, `answerEvidence` returns null and nothing is refused.

### The install script
`node <out>/install.mjs [install|update|remove] [--config-dir=<dir>]`:
- **Configuration directory:** `--config-dir`, else the config path `opencode debug paths` prints, else `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`.
- **Configuration file:** `opencode.jsonc` if present, else `opencode.json`, created as `{ "plugin": [<entry>] }` when absent.
- **Edits are text-level** on the `plugin` array, so comments and formatting survive. The file is written through a temporary file and a rename. When the file's shape is not one the script can edit safely, it changes nothing and prints the exact entry to add by hand.
- **The entry** points at `<out>/plugin.mjs`, in the spelling the spike settles.
- **Output:** what it removed and added, then "restart OpenCode". `remove` also prints that `opencode plugin remove <entry>` is the alternative when it works on a local entry (decision remove-fallback).
- **Never touches** `~/.claude`, any project, or anything outside that one configuration file. It spawns only `opencode debug paths`, without a shell.

### Engine host sites
Each site gains an explicit `opencode` answer. Host-keyed maps lose their `?? claude` fallbacks for a lookup that throws on a host the table lacks, and a test walks `HOSTS` over every map.

| Site | Today | OpenCode |
|---|---|---|
| `lib/host.mjs:7` | `'claude'`, rewritten to `'copilot'` by its build | rewritten to `'opencode'` by the OpenCode build; the comment names both builds |
| `graph.mjs:133` `HOSTS` | claude, copilot | claude, copilot, opencode |
| `graph.mjs:3989` tune `provider` | hard-coded list | derived from `HOSTS` |
| `workflow.mjs:971`, `:2140` refusals, `:2137`, usage `:477`, `:495` | "claude or copilot" | derived from `HOSTS`: "claude, copilot or opencode"; the pinned text in `tests/engine/dispatch-model.test.mjs:689` and `delegation.test.mjs:102` is updated |
| `workflow.mjs:595` `PICKERS`, `:1574-1577`, usage `:486-487`, doc `:94-95`, `:122` | rich, plain | adds `opencode`; `--picker=opencode` is also allowed with `--ask --patch-file` (question sets), the other profiles unchanged. On a build whose `SHIPPED_HOST` is `opencode`, every form that takes `--picker` (`gate-brief --ask`, `--ask --note`, `--ask --patch-file` and `--json`; `area-brief --ask` and `--json`) defaults to `opencode`, so a prose call naming no picker (`gates.md:865`, `in-node-questions.md:225` and `:236`) gets the OpenCode call |
| `state.mjs:4008-4027` `seedDelegation`, `hostDepth`; `:4030` depth variable | nested unless copilot; variable read on any non-copilot host | `inline`, depth 1, source `opencode default`, reason `OPENCODE_REASON` (OpenCode runs subagents one level below the main session); the depth variable read on claude only |
| `state.mjs:4042` `frozenOnCopilot`; new `frozenHost(delegation)` | Copilot-only test | `frozenHost` returns copilot, opencode or claude from the source; `frozenOnCopilot` kept |
| `runner.mjs:428-430` | inline when frozen on Copilot | inline with the host's reason when frozen on Copilot or OpenCode |
| `brief.mjs:128-129` `runHost` | copilot or claude | `frozenHost` |
| `node-brief.mjs:597` `ASK_FORM`, `:604` `FOLDED_QUESTION`, `:593`, `:625-627` | claude, copilot | `opencode: '--ask --picker=opencode'`, folded true |
| `node-brief.mjs:646` `foldedQuestion` | plain picker and record on copilot | profile per host (rich, plain, opencode); record per host (copilot, opencode); OpenCode keeps `answerLines`, since its call carries no ids |
| `node-brief.mjs:945-949` `dispatchName` | `${shippedPluginName()}:<agent>` (`maister:spec-auditor`); the built-ins of `graph.mjs:140` `BUILT_IN_AGENTS` bare | `maister-<agent>`, or `opencodeCopyId(agent, model)` for a set and available model; `explore` and `general` for the built-ins |
| `node-brief.mjs:691-700` `modelText` (every `agent:` step, delegate, explainer writer and question reader) | `model …, effort …` | the `agent <id>` form `dispatch-model` prints, with no effort |
| `node-brief.mjs:237-238` `SCHEMES`, `:737`, `:935`; `state.mjs:6206` | "Task tool", "Skill tool" | each host's tool words: "subagent tool" and "skill tool" on OpenCode |
| `node-brief.mjs`, a `skill:` step's printed name | the bare skill name (`skill:codebase-analyzer`) | `maister-<skill>` |
| `state.mjs:6194` `assertDelegates` | compares the text after the last colon | compares names through `bareAgent`, built-ins case-folded, so a prefixed name, a copy id and `explore` each match their declared delegate |
| `mockup-studio/scripts/turn.mjs:413` | `/maister:mockup-studio` | the command as each host spells it: `/maister-mockup-studio` on OpenCode |
| `node-brief.mjs:1066` `askWithLine` | Copilot only | Copilot and OpenCode, each in its tool's words |
| `ask-record.mjs:35-38` `QUESTION_LINE`, `:75`, `:84`, `:111` | Copilot only | OpenCode line (pass the call whole; a dismissed question is asked again; cancelled twice, stop for an interactive session); recorded and retired on OpenCode |
| `state.mjs:1665`, `:5238` answer evidence | Copilot only | Copilot and OpenCode |
| `checkpoint.mjs:1128-1141` `callOf`, `:1180` revise note | rich call | new `questionCallOf` (no preview, `multiple`, no Other) |
| `gate-brief.mjs:255`, `:554`, `:890`, `:919-922` | rich, plain | third profile `opencode` |
| `area-brief.mjs:127-133`, `:142`; `decision-areas.mjs:664`; `question-set.mjs:~410-436` | rich, plain | `opencode` form: one question per set entry, `multiple` for `multi_select`, ids kept in the record |
| `subagents.mjs:161-184` `SHIPPED` | per-host tier maps for claude and copilot | adds `opencode` entries (reviewers and spec auditor `deep`, implementer ceiling `deep`, docs operator and standards scanner `inherit`) and no model cell |
| `subagents.mjs:196` `CELL_KEYS`, `:372-385` | claude, copilot, effort, premium | adds `opencode`, validated as `provider/model[#variant]` or `inherit` |
| `subagents.mjs:742`, `:789` | built-in on the session's model on Copilot; pins skipped on Copilot | built-in `explore` uses OpenCode's own setting; a pin applies only when `inherit` or `provider/model` |
| `subagents.mjs:831` `bareAgent` | strips `plugin:` | on OpenCode also strips `maister-` and a `--<slug>` suffix |
| `dispatch-model.mjs:100-110` | `model …, effort …` | on OpenCode: `<agent>: agent <id>, model <provider/model[#variant]\|session> — source: <level>`; no effort |
| `resume-check.mjs:110-116` `INSTALL_2X`, `:146`, `:160` | claude, copilot | the 2.x refusal on OpenCode names finishing on Claude Code or Copilot with Maister 2.x, with both install lines; the too-old-Node message on OpenCode offers no 2.x fallback |
| `items.mjs:64` `HOST_LABELS` | Copilot | `opencode: 'OpenCode'` |
| `run-context.mjs:329` | index dropped when `CLAUDE.md` imports it, except on Copilot | per-host table; OpenCode lists the index, as Copilot does |
| `display-files.mjs:90` | `CLAUDE_CODE_SESSION_ID` | through `host-env.mjs`: `MAISTER_SESSION_ID` on OpenCode |
| `graph.mjs:1062-1071` `projectRoot`, `claudeConfigDir`; `:1086` `userHomes` | `CLAUDE_PROJECT_DIR`, `CLAUDE_CONFIG_DIR` | through `host-env.mjs`: on OpenCode the working directory and the default `~/.claude`; `userHomes` adds OpenCode's configuration folder on OpenCode only |
| `workflow.mjs:715`, `:1076` | `CLAUDE_PROJECT_DIR \|\| cwd` | `projectRoot()` |
| `runner.mjs:975` | `CLAUDE_PID` | through `host-env.mjs`: none on OpenCode |
| `lib/editions.mjs:84`, `:90` | Claude Code only | unchanged (null on OpenCode) |
| `hooks/block-destructive-commands.mjs:41` | prefix `maister:` | the exported `judge` takes the host: `maister:` on Claude Code and Copilot, `maister-` plus copies and the Windows forms on OpenCode |

On Claude Code and Copilot every entry of `host-env.mjs` names exactly what is read today.

### The OpenCode question profile and records
- `gate-brief`, `area-brief` and the question-set `--ask` under `--picker=opencode` print the question tool's arguments as requirement 6 shapes them, below the OpenCode `question:` line, with the `answer` lines the rich profile prints.
- Under `--picker=opencode` a question set prints consecutive calls of at most four questions each, in set order.
- On OpenCode `.ask.json` is `{calls: [{call, ids, options}, …]}`: per call, the tool's arguments, the question ids in order and the option ids per question. The hand-over replaces the input with the one `call` it matches. The answer record maps that call's labels back through its own `ids` and `options` into Copilot's note shape (`outcome`, `at`, `questions`, `answers`, `typed`), so `answerEvidence` and the state writer's refusal are reused unchanged.
- On OpenCode, `recordAsk` writes `{call, ids, options}` (one entry of `calls` per call), and the verb prints `askText(call)` below the OpenCode `question:` line. Only on this host do the record and the printed text differ.

### Models on OpenCode
- **`init-subagents.yml`** writes the same `agents` and `workflows` structure without any model cell. Its tiers carry commented-out `opencode: <provider>/<model>[#<variant>]` lines, and its comments explain the session's model as the default, the three levels and the `#variant` reasoning level. No model name appears in it.
- **At the freeze on OpenCode**, the engine runs `<MAISTER_OPENCODE_BIN or opencode> models` with no shell (15-second limit) and compares every OpenCode model the frozen block names with the list. It records the unlisted ones as `orchestrator.options.models_unavailable`: seeded at the freeze, dropped from patches like `subagents`, and added to `interface.json` additively. It prints one `warning:` line per unlisted model.
- **`dispatch-model`** names the base agent for an unlisted model. Without `--state` it runs the same check on its own call. When the list cannot be read, it gives one warning and uses the models as set.
- **Test seam:** the environment variable `MAISTER_OPENCODE_MODELS`, read on the OpenCode host only, names a file holding the list, one model per line.

### Hook logic as exported functions
- Each hook script keeps its text and behaviour and exports its pure parts:
  - `block-destructive-commands.mjs`: `judge`;
  - `skill-invocation-reminder.mjs`: `sessionRules(pluginRoot)`;
  - `post-compact-reminder.mjs`: `compactReminder(pluginRoot)` and `forgetConventions(project, session)`;
  - `hand-over-question.mjs`: `signature`, `freshRecords` and `handOver`, with a call-shape parameter for OpenCode's questions;
  - `record-question-outcome.mjs`: `noteOf`, `typedOf`, `tiedRuns` and `writeNote`, with an OpenCode result reader.
- Each script runs its stdin entry only when its real path equals the real path of `process.argv[1]`, through a helper added to `lib/stdin.mjs`.
- `tests/engine/hooks.test.mjs` and `make smoke` stay unchanged and pass.

### Make, tests and CI
- **Makefile.**
  - `OPENCODE_VARIANT ?= dist/opencode`.
  - `build` runs `node platforms/opencode/build.mjs --out "$(OPENCODE_VARIANT)"` after Copilot's build, so its install line prints last.
  - `validate` builds it, then runs `node tests/opencode-lint.mjs --variant=…` and the five `--variant=` lints on it.
  - `test` builds a scratch OpenCode copy beside Copilot's and exports `MAISTER_TEST_OPENCODE_VARIANT`.
  - `clean` removes both builds.
- **`tests/opencode-lint.mjs`** fails on each of these:
  - a Claude-only tool name (`AskUserQuestion`, Task tool, `subagent_type`, `WebSearch`, `WebFetch`, `EnterPlanMode`, `ExitPlanMode`, Skill tool, Bash tool, `Explore` or `general-purpose` agent types);
  - a `maister:` form in shipped markdown, `registry.json` or the generated commands (shipped `.mjs` files keep `maister:` on purpose: `block-destructive-commands.mjs:41`, `run-context.mjs:146`), an unprefixed frontmatter name, or a `maister-<name>` or `/maister-<name>` naming nothing registered;
  - a `model:` line in an agent, or a model name in `registry.json` or init's block;
  - `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PROJECT_DIR` or `CLAUDE_CONFIG_DIR` in markdown, `plugin.mjs`, `jobs.mjs`, `install.mjs` or the README;
  - a `SHIPPED_HOST` other than `opencode`;
  - a `*.sh` file, `hooks.json`, `display.mjs`, `child_process` in a hook script, `plugin.mjs` or `jobs.mjs`, or an import other than `@opencode/plugin` and relative ones in `plugin.mjs`;
  - a picker or host marker, or `--picker=rich|plain`;
  - an agent without the containment, scratch-file and search-scope sentences, which the lint reads from the Makefile's `CONTAINMENT`, `SCRATCH` and `SEARCH` so one copy is kept;
  - a citation of this repository's `docs/`.
- **`tests/helpers.mjs`.** `variantRoot(kind = 'copilot')` keeps Copilot's behaviour. `variantRoot('opencode')` reads `MAISTER_TEST_OPENCODE_VARIANT`, checks for `registry.json`, or builds into a temp folder with `node platforms/opencode/build.mjs`.
- **CI (`.github/workflows/test.yml`).** The Linux job gets the OpenCode build through `make build`, `make validate` and `make test`. The Windows job adds one step that builds with `node platforms/opencode/build.mjs --out "$(cygpath -m "$RUNNER_TEMP")/opencode-variant/opencode"` and exports `MAISTER_TEST_OPENCODE_VARIANT`, plus one step that runs `node tests/opencode-lint.mjs` on it. The publish job and `release.yml` are untouched.

### Documentation
- **`docs/opencode.md`** follows `docs/copilot.md`'s sections:
  - what it is and how it differs from Claude Code: `/maister-<name>`, no in-app panel (the dashboard instead), agents dispatched from the main session and waited for, no option previews, every agent on the session's model;
  - requirements: OpenCode V2 and Node.js 20;
  - build, install, update and remove, with the remove-mode fallback;
  - first run and starting each workflow, with a list of every command;
  - answering questions, including dismissal and `opencode run`;
  - models: the session default, the three levels in `provider/model[#variant]` form, a worked example with the session on Qwen and the reviews and spec audit on a Claude model, and what an unavailable model does;
  - the guard and its Windows forms;
  - research without web search;
  - troubleshooting: a cancelled question, no web search, a guard refusal, a missing copy after a configuration edit;
  - a change list naming every converted part: build rewrites, registration, plugin jobs, engine host sites and dropped files.
- **`README.md`.** An OpenCode `<details>` install block beside Copilot's, an OpenCode column in "Claude Code and GitHub Copilot CLI" (retitled for three hosts), and a docs-list line.
- **`docs/README.md`.** A row for the guide.
- **`docs/configuration.md`.** The `opencode` cell (`provider/model[#variant]` or `inherit`) beside the `claude` and `copilot` cells (lines 218-248), linking to `docs/opencode.md` § models.
- **`platforms/opencode/README.md`.** Shipped inside the build: install, update, remove, the first command, and where the documentation lives. It cites no repository `docs/` path.
- **`CONTRIBUTING.md`.** The OpenCode build, its lint and its tests in the change loop.
- **`CLAUDE.md`.** The layout (`platforms/opencode/`, `dist/opencode/`), the commands table (build, validate and test cover both builds), and a non-obvious-behaviour entry for the OpenCode build's rewrites and plugin. The gate-rule sentence stays untouched.
- **`.claude/rules/plugin-authoring.md`.** An "OpenCode build compatibility" section: the rewrites, `passages.json` for every new host passage, the lint, and source that reads correctly after the renames.

## Implementation Guidance

### Testing Approach
- 2-8 focused tests per implementation step group; test verification runs only the new tests, not the entire suite.
- **Spike group:** records findings and needs no automated tests.
- **Engine host sites:** a table test walks `HOSTS` over every host-keyed map. It is joined by tests on an OpenCode-host freeze (inline, depth 1, reason), `runHost`, the `opencode` profile call (no preview, `multiple`, no Other), the `.ask.json` record and its evidence, the 2.x and too-old-Node lines, the label, and the session id read from `MAISTER_SESSION_ID` with `CLAUDE_*` ignored. One test each covers the dispatch rows: `dispatchName` (prefixed name, copy id, `explore` and `general`), `modelText` (the `agent <id>` form, no effort), the tool words, a `skill:` step's printed name, `assertDelegates` (a prefixed name, a copy id and `explore` accepted) and `turn.mjs`'s command spelling. One test shows every `--picker`-taking form defaulting to `opencode` on an OpenCode build.
- **Models:**
  - nothing set gives the base agent and no model;
  - tier, agent and step settings take effect in that precedence, naming copies;
  - an unlisted model gives one warning at the freeze and the base agent;
  - effort is never printed;
  - an invalid cell is refused;
  - `explore` stays on OpenCode's own setting.
- **Hook exports:** each pure function equals its script's behaviour. `hooks.test.mjs` and `make smoke` pass unchanged.
- **Build (`opencode-build.test.mjs`):**
  - names prefixed, with 16 plus 5 commands;
  - internal skills marked and given no command;
  - rewrites applied, the absolute root written, and no model lines;
  - the init block and `registry.json`;
  - a refused unknown construct leaving the earlier build intact;
  - refused unsafe output paths;
  - a build into a folder whose path holds a space, with a rewritten command run from it under bash, PowerShell and cmd;
  - CRLF input.
- **Plugin jobs (`opencode-plugin.test.mjs`):**
  - the guard on each POSIX, PowerShell and cmd form for a `maister-` subagent and its copy;
  - the guard allowing `maister-test-suite-runner`, its copy, the main session and non-Maister agents;
  - reminders at start and after compaction, with the marker removed;
  - shell environment values;
  - the hand-over acting only on a fresh matching record, once;
  - answer notes for a person's answer, a dismissal and a cancellation;
  - registration records with hidden copies, including a copy for a model named only in an overlay;
  - an agent's preloaded skill appended to its `system` text (`docs-operator` with `docs-manager`).
- **Install (`opencode-install.test.mjs`):**
  - installing twice changes nothing;
  - a previous Maister entry is replaced;
  - comments and other entries survive;
  - a fake `~/.claude/skills/maister` is untouched;
  - remove leaves no entry;
  - an entry whose folder no longer exists is left in place, with its text and the manual removal line printed;
  - an unsafe file shape stops with the manual line.
- **Before and after:** a one-off verification compares the Copilot build of the base commit with the new one (markdown byte-identical).
- **By hand:** runtime checks in a scratch project with OpenCode 2.3.2 — install; `/maister-development` end to end; every other `/maister-<workflow>` through its first checkpoint; each quick command and each review command started once; the guard, compaction and `opencode run`.

### Standards Compliance
The project has no `.maister/docs/` index; the applicable rules are this repository's `CLAUDE.md` hard rules and `.claude/rules/plugin-authoring.md`:
- the generated build is never committed;
- zero-dependency Node hooks with no bash or jq;
- `SKILL.md` names stay uppercase;
- no inventories kept by hand;
- the gate rule is kept byte-identical, with lint counts unchanged;
- the containment, scratch-file and search-scope sentences are kept in every agent;
- code reads `SHIPPED_HOST`, never the plugin's name;
- artifacts stay anchored to the task directory;
- `.gitattributes` forces LF on the new `.mjs` and `.json` files;
- an engine change arrives with a test under `tests/engine/`;
- `plugins/maister/interface.json` is regenerated and committed with the change.

## Out of Scope
- Publishing the OpenCode build from CI, a dist branch, an npm package or any release channel.
- A run panel inside OpenCode, OpenCode V1, a Polish guide, nested subagents or a raised subagent depth.
- Special handling of Claude Code's own Maister copy in `~/.claude/skills/maister`.
- Any change to what a workflow does on Claude Code or Copilot; any edit to `platforms/copilot-cli/build.sh` or to source markdown for OpenCode's sake.
- An edition check on OpenCode.
- A shared rewrite transform for every host, and a lint listing the rewrite rules both builds carry (deferred by the brief).
- OpenCode transcripts in `tools/engine-turns.mjs`, the marketplace files and `tools/publish-dist.sh`.
- A version bump or changelog entry.

## Success Criteria
- After `make build` and the printed install command, OpenCode 2.3.2 started in any project lists every `/maister-…` command (21) and the skills, and offers Maister's agents as subagents. The configuration holds exactly one Maister entry, and nothing is written to the project.
- `/maister-development` with a task freezes a run with host `opencode` and inline delegation, prints its banner and dashboard link, dispatches and waits for its agents, asks every checkpoint with the question tool and records `person` answers. A dismissed question is asked again, and `opencode run` stops at the first checkpoint.
- Every built-in workflow and every command runs end to end in OpenCode, asking each checkpoint with OpenCode's question tool.
- A Maister subagent's `git reset --hard`, `rm -rf`, `Remove-Item -Recurse -Force` and `rmdir /s /q` are each refused with the guard's message, while `maister-test-suite-runner` and the main session pass.
- With no `opencode` cells every agent runs on the session's model. A tier, agent or step model takes effect in that precedence, and an unlisted model gives one warning and runs on the session's model.
- `make build`, `make validate` and `make test` pass with the OpenCode build covered, and the Linux and Windows CI jobs pass.
- The Copilot build's markdown is byte-identical to the base commit's. Every existing test passes, with only the pinned `--host` refusal text updated, and `make smoke` passes.
- Running the install twice changes nothing, and remove leaves no Maister entry behind.
- `docs/opencode.md`, the README, `docs/README.md`, `platforms/opencode/README.md`, `CONTRIBUTING.md`, `CLAUDE.md` and the authoring rules describe the OpenCode build and how to build, install, use, update and remove it.
