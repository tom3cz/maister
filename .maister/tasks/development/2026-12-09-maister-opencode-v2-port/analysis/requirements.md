# Requirements: Maister on OpenCode V2

## TL;DR
- Build OpenCode V2 as Maister's third generated host, exactly as the approved brief (`analysis/design-context/brief.md`) specifies, with the thirteen scope answers of this run folded in.
- Six user stories, all confirmed at the product design's problem checkpoint; nothing is asked again.
- Five OpenCode behaviours the work relies on were checked against the installed OpenCode 2.3.2 binary during this phase; one changes how internal skills are shown (kept listed, marked internal).

## Key Decisions
- Plugin registration of skills, agents and commands is used — OpenCode 2.3.2 exposes `ctx.skill.transform` (`add` of `{id, name, description, autoinvoke, path, content}`), `ctx.agent.transform` and `ctx.command.transform` (`add` of `{…, execute}`) to plugins.
- Per-agent models and hidden per-step agent copies are possible — OpenCode 2.3.2's agent record carries `model`, `hidden`, `mode`, `system`, `description`, `steps` and `permissions`.
- The question hand-over runs in `tool` `execute.before`, which receives `{tool, sessionID, agent, messageID, id, input}` — OpenCode 2.3.2's tool executor; whether a changed `input` reaches the tool is checked at runtime in verification.
- The six internal skills stay listed to the model, each described as internal — OpenCode hides a skill with `autoinvoke: false`, and its docs say the skill tool loads only skills advertised or named by the person, so a hidden internal skill could not be loaded by another skill; your answer was "whatever works better".
- Removal uses the install script's remove mode when `opencode plugin remove` (which takes a configured package specifier) does not remove the local entry — your answer (remove-fallback).

## Initial description
Przekonwertuj maister plugin przeznaczony dla claude code na działający w pełni w OpenCode. Upewnij się że wszystki skrypty zostały dostosowane. Chcę równiez dostać jasną instrukcję co zostało zmienione i jak tego używać.

## User stories
All six come from the approved product brief and were confirmed at the product design's problem checkpoint; each is settled by that brief and not asked again.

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

## Questions and answers
- No technical question was open: every approach is settled by the brief, this run's clarifications and scope decisions, or the checks above. Part A asked nothing.
- No story or assumption is a choice: each is settled by the approved brief or an answer of this run.

## Functional requirements
The approved brief's sixteen steps (`analysis/design-context/brief.md`, "What changes, per step"), with these changes from this run:
- **Step 2 (install):** the install script removes a previous OpenCode Maister before installing, and has a remove mode; it never touches Claude Code's `~/.claude/skills/maister`.
- **Step 3 (names):** the six `user-invocable: false` skills get no command and stay listed to the model, described as internal.
- **Step 7 (models):** session's model by default; `opencode` model cells per tier, per agent and per workflow step in `provider/model[#variant]` form; per-step models through hidden agent copies the plugin registers; tiers follow Claude Code's table (reviews and spec audit on deep, implementer up to deep); effort is never sent; a set model not in `opencode models` falls back to the session's with one warning.
- **Step 9 (guard):** also refuses PowerShell and cmd forms of the data-loss commands (`Remove-Item … -Recurse … -Force`, `rmdir /s /q`, `rd /s /q`, `del /s /q` …), on OpenCode only; Claude Code and Copilot unchanged; matches `maister-` agent names.
- **Step 11 (edition check):** none on OpenCode.
- **Quick-plan and quick-bugfix:** draft without editing, then ask approval with the question tool, as on Copilot.
- **Hook logic:** exported as pure functions the existing hook scripts and the plugin import.
- **Wording:** OpenCode-specific wording lives in the OpenCode build's rewrites and the engine's output; source markdown untouched.
- **Session id:** the plugin sets a Maister session id in every shell the session starts; the engine reads it where it reads `CLAUDE_CODE_SESSION_ID`.
- **Plugin root:** the build writes its own absolute path wherever the source names the plugin root.
- **2.x refusal on OpenCode:** points to finishing on Claude Code or Copilot with Maister 2.x.

## Similar features found
- The Copilot CLI build (`platforms/copilot-cli/build.sh`, `hooks.json`, `README.md`) and its tests (`tests/engine/copilot-build.test.mjs`, `copilot-autopilot.test.mjs`), Makefile and CI wiring.
- `docs/copilot.md` as the model for `docs/opencode.md`.

## Reuse opportunities
- Host-neutral build steps of `build.sh` (output guards, baseline, CRLF strip, survival checks, picker and host-passage renderers, lib asserts, `tools/interface.mjs` regeneration), ported to Node.
- `checkpoint.mjs` `callOf` (already OpenCode's question shape minus previews and `multiSelect`).
- `lib/run-dirs.mjs`, `lib/state-scan.mjs` (pure, host-free).
- `tests/helpers.mjs` variant helpers.

## Assumptions
- **Stated assumption:** the engine's existing Copilot inline-delegation path (`state.mjs` seedDelegation, `runner.mjs`) is reused for OpenCode by giving `opencode` the same inline answer — settled by the scope answer "inline delegation as on Copilot".
- **Stated assumption:** the Copilot test variant mechanism (`MAISTER_TEST_VARIANT`, `variantRoot`) is generalized or duplicated for an OpenCode variant — settled by brief step 15.
- No visual assets: the change has no user interface.

## Scope boundaries
In: everything in the brief's sixteen steps as changed above; the Linux and Windows CI jobs build, validate and test the OpenCode version.
Out: CI publishing or any release channel; a run panel inside OpenCode; OpenCode V1; a Polish guide; nested subagents; special handling of Claude Code's own Maister copy; any change to Claude Code or Copilot behaviour.

## Technical considerations
- About 37 shared engine sites; 17 binary or Claude-default branches must each gain an explicit `opencode` entry (codebase and gap analyses).
- Pinned `--host` refusal text in `dispatch-model.test.mjs:689` and `delegation.test.mjs:102` changes with the host list.
- `interface.json` changes additively and must be regenerated and committed.
- The build must strip CR from markdown on this Windows checkout before anchored rewrites.

## Open Questions / Risks
- Whether a changed `input` in `execute.before` reaches the question tool is not yet shown at runtime → verification exercises it against the installed OpenCode; if it does not, the hand-over falls back to the session's own question and the answer record still runs.
