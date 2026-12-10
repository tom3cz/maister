# Gap Analysis: Maister on OpenCode V2

## TL;DR
- Nothing for OpenCode exists yet. There is no `platforms/opencode/`, no `opencode` host in the engine, no plugin entry, no install script and no guide. The other 15 steps of the brief are all missing. Step 11, the edition check, was replaced by an install-time clean-up.
- The work is additive for OpenCode but changes code that Claude Code and Copilot also run: about 37 engine edit points and the hook scripts. Risk is **high**.
- Four OpenCode facts weaken parts of the brief, and none of them has been tried at runtime:
  - OpenCode also reads Claude Code's skill folder, and Claude Code's Maister is installed there on this machine.
  - OpenCode's subagent tool takes no model per call.
  - Hiding machinery skills may also stop other skills from loading them.
  - The guard's list has no PowerShell forms.
- Recommendation:
  - Hide Claude Code's copy from OpenCode rather than touch it.
  - Keep per-step models by giving each set model its own hidden copy of the agent.
  - Use Claude Code's rung assignment.
  - Add Windows shell forms to the guard on OpenCode only.

## Key Decisions
- The task has no reproducible defect, modifies existing code, creates new entities (build, plugin, install script, guide), has light data operations (config entries, run records) and is not UI-heavy. All of this was detected from the brief and the codebase analysis.
- Machinery skills on OpenCode are the six the source marks `user-invocable: false`: workflow-engine, orchestrator-framework, implementation-plan-executor, implementation-verifier, docs-manager and codebase-analyzer. The source frontmatter settles this. The brief's list of five leaves out codebase-analyzer, which Claude Code does not offer to a person either.
- The plugin registers Maister's skills, agents and commands itself. They are not added as skill, agent or command folders in OpenCode's configuration. Brief step 2 settles this: removing the plugin must leave nothing behind, and a configuration folder entry would stay.
- On OpenCode the `effort` setting is not sent. A reasoning level is written as the model's `#variant`. Brief step 7 settles this, and OpenCode's agent format has no effort field.
- The Node-too-old message on OpenCode offers no 2.x fallback install. No 2.x OpenCode build ever existed, the same fact that settles the 2.x refusal line (clarification `clarifications-2x-line`).
- Brief step 15 says "Copilot output unchanged". That is read as: Copilot's markdown is byte-identical, and the shared `.mjs`/`interface.json` files differ only by the OpenCode additions, with every Copilot test unchanged. Brief step 12 settles this: the one host marker and the host list ship in every build, so the shared scripts cannot stay byte-identical.
- Tool names are rewritten:
  - `AskUserQuestion` → `question`
  - the Task tool → `subagent`
  - Bash → `shell`
  - `WebSearch`/`WebFetch` → `websearch`/`webfetch`
  - `Explore` → `explore`

  Brief steps 5, 6, 14 and 15 settle these renames.
- On OpenCode the engine writes the printed question (`.ask.json`), and the state writer refuses an answer no person gave. Brief step 10 settles this. Today both are Copilot-only (`ask-record.mjs:84`, `state.mjs:1665`, `state.mjs:5238`).
- A step waits for each background subagent's completion before it reads that agent's output. Brief step 5 settles this. OpenCode runs every subagent in the background and posts a `<subagent>` message when it goes idle.
- The OpenCode build is built, validated and tested in both the Linux and Windows CI jobs, with no publishing. The brief's out-of-scope list and the planning risk carried from codebase analysis settle this.
- Decisions carried from earlier, all binding:
  - Clarifications [0]–[6].
  - The product design's build, one-plugin install, hooks in one plugin, inline delegation, `maister-` names, session model by default with per tier/agent/step overrides, English docs, and the three accepted behaviours (among them: a non-interactive run stops at its first checkpoint, and research goes on without web search).

## Open Questions / Risks
- If OpenCode cannot register skills, agents and commands from a plugin as the docs say, installing in one step fails. The docs name `ctx.skill/agent/command.transform`, but nothing has tried it. → The specification names the fallback, and an early implementation spike proves registration against OpenCode 2.3.2 before anything builds on it.
- If the question tool's input cannot be replaced before it runs, the hand-over and the record of who answered do not work, and a person could be asked a retyped question. → Verification exercises `tool.hook("execute.before"/"after")` against the installed OpenCode. The hook fails open.
- You have not yet chosen how OpenCode handles Claude Code's Maister copy in `~/.claude/skills/maister`. OpenCode reads that folder for compatibility, so a second, Claude-flavoured Maister would appear in every OpenCode session. → Critical decision `scope-claude-copy`.
- You have not yet chosen how a per-step model works when OpenCode's `subagent` tool takes only an agent id, a description and a prompt. → Important decision `models-per-step`.
- Editing OpenCode's global `opencode.json(c)` without a dependency risks losing the person's comments or formatting, if the install script writes that file itself. `opencode plugin add` documents only npm and git specs, not a local folder. → The specification picks the write path, and verification installs twice and removes once on a configuration with comments.
- A missed `=== 'copilot'` branch or `?? claude` fallback gives OpenCode Claude Code's behaviour with no error: nested delegation, previews, the Claude actor label. → The plan lists all 17 sites found below, and each host-keyed map gets a test for its `opencode` entry.

## Summary
- **Risk Level**: High
- **Estimated Effort**: High
- **Detected Characteristics**: modifies_existing_code, creates_new_entities, involves_data_operations (light)

## Task Characteristics
- Has reproducible defect: no
- Modifies existing code: yes (engine host seams, hooks, Makefile, tests, CI, init, docs)
- Creates new entities: yes (`platforms/opencode/` build, plugin entry, install script, build README, `docs/opencode.md`)
- Involves data operations: yes, light (OpenCode global plugin entry; OpenCode model cells in `.maister/config.yml`; run-state host, delegation and answer records)
- UI heavy: no (no screen; the dashboard is host-neutral and unchanged)

## Gaps Identified

### Missing Features
- **The OpenCode build.** There is no `platforms/opencode/` and only `platforms/copilot-cli/` exists. The build must be in Node (clarification [5]). `build.sh` is bash-only: `sed -i`, awk, find (`platforms/copilot-cli/build.sh:236-511`).
- **The plugin entry.** No in-process plugin exists. Today's hooks are stdin/stdout scripts that export nothing (`hooks/*.mjs`).
- **The install script.** Clarification [1] adds one (it removes any previous Maister, then installs). It does not exist. The brief's step 2 said only "print one install step".
- **The `opencode` host.** `HOSTS = ['claude', 'copilot']` (`graph.mjs:133`). The tune `provider` list (`graph.mjs:3989`) and the `--host` refusal text (`workflow.mjs:971`, `:2140`) are hard-coded copies, and `dispatch-model.test.mjs:689` and `delegation.test.mjs:102` pin that text.
- **An OpenCode model cell.** `CELL_KEYS = ['claude', 'copilot', 'effort', 'premium']` (`subagents.mjs:196`), and an unknown key drops the whole block. There is no `provider/model[#variant]` validation and no check against `opencode models`.
- **`init`'s OpenCode block.** `init/SKILL.md:150-201` writes Claude and Copilot model names.
- **Make, test and CI wiring.**
  - `Makefile` has only `VARIANT ?= dist/copilot`.
  - `tests/helpers.mjs:93-112` requires `.claude-plugin/plugin.json`.
  - `.github/workflows/test.yml:116-117` builds only Copilot on Windows.
- **Docs.** There is no `docs/opencode.md`. README, `docs/README.md`, CONTRIBUTING.md, CLAUDE.md and `.claude/rules/plugin-authoring.md` say nothing about OpenCode.

### Incomplete Features (exist for Claude/Copilot, binary or Claude-default for a third host)
Verified by search. Each site needs an explicit `opencode` decision:

| Site | Today | OpenCode needs |
|---|---|---|
| `state.mjs:4013-4023`, `:4035`, `runner.mjs:428-430` | nested unless `copilot` | inline, depth 1, its own reason; "frozen inline" in place of `frozenOnCopilot` |
| `state.mjs:4030` `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` | Claude env | not read on OpenCode |
| `node-brief.mjs:593`, `:625-627` (`?? ASK_FORM.claude`, `?? QUESTION_LINE.claude`) | Claude form | OpenCode question form and line |
| `node-brief.mjs:646`, `:1066` | `=== 'copilot'` | OpenCode branch |
| `checkpoint.mjs:1128-1141` `callOf` | `multiSelect`, `preview` | a call with no previews that uses `multiple` |
| `gate-brief.mjs:255`, `:554`, `:890` | rich/plain | a third rendering (previewless rich) |
| `ask-record.mjs:75`, `:84` | Copilot-only `.ask.json` | OpenCode too |
| `state.mjs:1665`, `:5238` | Copilot-only answer check | OpenCode too |
| `subagents.mjs:372`, `:742`, `:789` | Claude/Copilot keys | an `opencode` key; built-in `explore` on the session |
| `run-context.mjs:329` | `!== 'copilot'` | a decision about CLAUDE.md imports versus AGENTS.md |
| `resume-check.mjs:110-116`, `:146`, `:160` | `?? INSTALL_2X.claude` | an OpenCode line (settled: point to Claude Code/Copilot 2.x) |
| `items.mjs:64`, `brief.mjs:128-129` | Copilot label only | `OpenCode` label |
| `display-files.mjs:90` `CLAUDE_CODE_SESSION_ID` | Claude env | an OpenCode session id, or none (decision `session-id-source`) |
| `graph.mjs:1062-1071`, `workflow.mjs:715`, `:1076`, `scratch-dir.mjs`, `reference.mjs:49`, `runner.mjs:975` | `CLAUDE_PROJECT_DIR` / `CLAUDE_CONFIG_DIR` / `CLAUDE_PID` / `${CLAUDE_PLUGIN_ROOT}` | the session's working directory and the module's own location (clarification [3]) |
| `block-destructive-commands.mjs:41` `OWN_PREFIX = 'maister:'` | colon prefix | `maister-` on OpenCode |
| `lib/editions.mjs:84` | Claude-only | not shipped on OpenCode (clarification [1]) |

Prose that the build must rewrite. A count over the source: 44 `AskUserQuestion`, 9 `WebFetch`, 4 `WebSearch`, 2 `EnterPlanMode`, 5 `ExitPlanMode`. `CLAUDE_*` variables appear in 30 files, including all five workflow node-prose files and three review commands. There are 12 host-marked and 8 picker-marked passages.

### Behavioural Changes Needed
- None on Claude Code or Copilot (out of scope). On OpenCode, every behaviour is new and follows brief steps 1-16, as amended by clarification [1].

## User Journey Impact Assessment

| Dimension | Current | After | Assessment |
|---|---|---|---|
| Reachability | Maister cannot load in OpenCode | `/maister-<name>` commands, skills offered to the model, agents as subagents | ✅ when registration from a plugin works (risk 1) |
| Discoverability | 0/10 on OpenCode | 8/10: commands listed in OpenCode's `/` menu, guide beside `docs/copilot.md` | +8 |
| Flow integration | none | the same workflows; checkpoints in OpenCode's own question tool; the dashboard in a browser | ⚠️ a duplicate Claude-flavoured Maister appears unless `scope-claude-copy` is decided |
| Multi-persona | Maja (OpenCode user), Piotr (maintainer) | Maja: install, run, update and remove; Piotr: `make build/validate/test` cover the third build | ✅ |

Change type: **additive** for OpenCode, **refactor-based** for shared code (the hooks pulled out into pure functions, binary branches turned into per-host tables). Compatibility: **strict** for Claude Code and Copilot.

## Data Lifecycle Analysis

### Entity: the OpenCode plugin entry (global configuration)

| Operation | Backend | UI | Access | Status |
|---|---|---|---|---|
| CREATE | install script (clarification [1]); not written yet | the build's last printed line | one command | ❌ missing (new) |
| READ | OpenCode `plugin list` (verified in the 2.3.2 CLI) | CLI | `opencode plugin list` | ✅ |
| UPDATE | the build in place; pull, rebuild, restart | none needed | brief step 2 | ✅ by design |
| DELETE | `opencode plugin remove <package>` (verified), with "configured package specifier" | CLI | whether it removes a local-folder entry the install script wrote is **unknown** | ⚠️ |

**Completeness**: 75% (DELETE unverified for a local entry). **Orphaned operations**: none for certain; removal may be. **Missing touchpoints**: the guide's remove step (brief step 16).

### Entity: OpenCode model settings (`.maister/config.yml`)

| Operation | Backend | UI | Access | Status |
|---|---|---|---|---|
| CREATE | `init` writes it commented out (brief step 7); `init/SKILL.md` has no OpenCode block yet | config file | `/maister-init` | ❌ missing (new) |
| READ | `subagents.mjs`, which has no `opencode` cell; the model reaches agents only through registration (decision `models-per-step`) | — | at freeze/dispatch | ❌ missing |
| UPDATE / DELETE | hand-edit | config file | documented in the guide | ❌ guide missing |

**Completeness**: 0% today. All of it is in the brief's scope; no decision beyond `models-per-step` and `opencode-tier-table`.

### Entity: the question record (`.ask.json`, `.ask.result.json`)
- CREATE: the engine on Copilot only (`ask-record.mjs:84`). READ: the state writer on Copilot only (`state.mjs:1665`, `:5238`). For OpenCode, both need the host added (settled by brief step 10), plus the plugin's before/after hooks (risk 2).

## Issues Requiring Decisions

### Critical (Must Decide Before Proceeding)
1. **What happens to Claude Code's Maister copy (`scope-claude-copy`).** OpenCode also loads skills from Claude Code's skill folder, and Claude Code's Maister is installed there. Without action, every OpenCode session shows a second Maister alongside the `maister-` one. That copy is written for Claude Code: its colon names and its Claude question tool. The install's "remove any previous Maister" must not delete it, or Claude Code breaks.
   - Options: [A] Keep Claude Code's copy and have the OpenCode plugin hide every Maister skill OpenCode finds in Claude Code's folder. [B] Keep Claude Code's copy, have the install only warn about it, and let the person hide it themselves.
   - Recommendation: A. Claude Code keeps working, and OpenCode shows one Maister with no manual step. This meets brief step 3 (no Maister name shadowed).

### Important (Should Decide)
1. **Models per workflow step (`models-per-step`).** OpenCode sets a subagent's model per agent, not per call, so a per-tier or per-agent model can be applied when the plugin registers the agents. A model for one agent in one step cannot be applied that way.
   - Options: [A] Keep per-step models: for each model a step sets, the plugin registers a hidden copy of that agent on that model, and the step dispatches the copy. [B] Tier and agent only on OpenCode: a per-step setting is warned about once and the agent's own model applies.
   - Default: A. Rationale: brief step 7 promises all three levels, and the hidden copies are never shown to a person.
2. **Which agents follow which rung on OpenCode (`opencode-tier-table`).** This matters once you set a model for a rung. Claude Code puts the reviewers and the spec audit on the deep rung and lets the implementer go up to deep. Copilot keeps all of them on standard because of its per-request billing.
   - Options: [A] As on Claude Code: reviews and spec audit on deep, implementer up to deep. [B] As on Copilot: reviews and spec audit on standard, implementer capped at standard.
   - Default: A. Rationale: OpenCode bills by the provider you choose, not per request, and setting a deep model is how you say where you want the strongest one. This also matches the guide's worked example (reviews and spec audit on a Claude model).
3. **Internal skills hidden from the model (`machinery-skills-hidden`).** Brief step 3 hides the six internal skills from the model. OpenCode's hiding flag may also stop other Maister skills from loading them, which would stop every workflow.
   - Options: [A] Hide them only if a hidden skill still loads when another skill names it; otherwise list them with a description saying they are internal. [B] Always list them with that description.
   - Default: A. Rationale: it meets step 3 where OpenCode allows it, and never at the cost of a workflow.
4. **Guard on Windows shells (`guard-windows-shell`).** On Windows, OpenCode's shell may be PowerShell or cmd. The guard's list matches only the POSIX forms, so `Remove-Item -Recurse -Force` or `rmdir /s /q` from a Maister subagent would get through.
   - Options: [A] On OpenCode, the guard also refuses the PowerShell and cmd forms of the same data-loss commands. Claude Code and Copilot stay unchanged. [B] The same list as the other hosts.
   - Default: A. Rationale: you work on Windows, and A refuses everything the other hosts refuse and more, with no change to them.
5. **Planning without a plan mode (`plan-without-plan-mode`).** Quick-plan and quick-bugfix enter Claude Code's plan mode. OpenCode has no plan-mode tool, only a read-only `plan` agent that the person switches to.
   - Options: [A] As on Copilot: draft the plan without editing anything, then ask for approval with the question tool before implementing. [B] Tell the person to switch to OpenCode's plan agent first.
   - Default: A. Rationale: it keeps each command a single step, and Copilot already proves the wording.
6. **Removing Maister if OpenCode's removal cannot (`remove-fallback`).** `opencode plugin remove` documents a package specifier and may not remove a local-folder entry.
   - Options: [A] The install script also has a remove mode, and the guide names it only when OpenCode's removal does not work. [B] The guide says how to delete the entry from OpenCode's configuration by hand.
   - Default: A. Rationale: brief step 2 promises a single removal step that leaves nothing behind.

### Technical choices (`addressee: technical`)
7. **How the hook logic is shared (`hook-logic-sharing`).** [A] Move the guard, reminder, hand-over and outcome logic into exported functions that the Claude/Copilot hook scripts and the OpenCode plugin both import. [B] Copy the logic into the plugin. Default A: one source (the maintainer persona), with `hooks.test.mjs` and `make smoke` holding the hook scripts unchanged.
8. **Where OpenCode-only wording lives (`opencode-prose-place`).** [A] In the OpenCode build's rewrite rules and the engine's printed output, with source markdown left untouched. [B] In new marked passages in the source, which needs a `build.sh` edit. Default A: the brief leaves `build.sh` untouched and keeps Copilot's markdown identical.
9. **The session id OpenCode runs carry (`session-id-source`).** [A] The plugin sets a Maister session id for every shell the session starts, so the conventions marker and its clearing after compaction work. [B] No session id: every brief prints the conventions whole. Default A: brief step 8 clears the session's conventions marker, which needs one.
10. **How prose names the scripts' location (`script-path-in-prose`).** [A] The build writes its own absolute path wherever source says `${CLAUDE_PLUGIN_ROOT}`. [B] Prose keeps a placeholder that the session rules resolve. Default A: OpenCode reads the build in place, and the path survives a compaction without relying on the rules.

## Recommendations
- Before anything else, run a short spike against OpenCode 2.3.2:
  - registration through `skill/agent/command.transform`;
  - the hiding flag and loading a hidden skill by name;
  - a subagent's model when set at registration;
  - `tool.hook("execute.before")` replacing the question tool's input;
  - whether `plugin remove` removes a local entry.

  Five decisions above and two risks depend on these facts.
- Engine first, behind per-host tables. Every binary site in the table above becomes a lookup that fails loudly for an unknown host. Derive `graph.mjs:3989` and the `--host` text from `HOSTS`.
- Write `platforms/opencode/build.mjs` (with `install.mjs`, the plugin entry `.mjs` and `README.md`). Port the host-neutral steps of `build.sh`, and stop on any surviving Claude-only tool name, `maister:` form, `CLAUDE_*` variable or model name.
- Capture a Copilot baseline (`build.sh --baseline`) before the first engine edit, and compare after: markdown identical, `.mjs` differences limited to the OpenCode additions.
- Wire `OPENCODE_VARIANT`, validate, test and clean into the Makefile, and add the OpenCode build and test steps to both the Linux and the Windows CI jobs.
- Write the docs last, from the build's real change list.

## Risk Assessment
- **Complexity Risk**: High. A new generator, a new in-process plugin, an install script and about 37 shared engine edit points.
- **Integration Risk**: High. Plugin registration, model per agent, the hiding flag, before/after tool hooks and local-entry removal are documented but unverified on 2.3.2.
- **Regression Risk**: Medium. Claude and Copilot behaviour depends on the hooks refactor and the branch-to-table rewrite. The existing suite, `make smoke` and the Copilot baseline cover it.
