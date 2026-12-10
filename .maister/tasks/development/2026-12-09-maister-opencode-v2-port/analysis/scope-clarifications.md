# Scope clarifications

## TL;DR
- Scope is the approved brief, with eleven decisions settled at the gap analysis; nothing widened beyond the task.
- Claude Code's own Maister copy gets no special handling: the work targets a working OpenCode plugin, and the install removes only an earlier OpenCode Maister.
- Models keep all three levels on OpenCode (tier, agent, step — the last through hidden agent copies), tiers follow Claude Code's table, and the guard refuses the PowerShell and cmd forms too, so it works on Windows and Linux.
- Planning commands draft without editing and ask approval; the install script has a remove mode; shared hook logic becomes exported functions; OpenCode wording lives in the build and the engine output; the plugin sets a session id; the build writes its own absolute path.

## Key Decisions
- Claude Code's Maister in ~/.claude/skills — no special handling; focus on a working OpenCode plugin; the install removes only a previous OpenCode Maister, never Claude Code's — your answer (scope-claude-copy).
- Models per step — kept: for each model a step sets, the plugin registers a hidden copy of that agent on that model and the step dispatches it — your answer (models-per-step).
- Tier table — as on Claude Code: reviews and spec audit on deep, implementer up to deep — your answer (opencode-tier-table).
- Internal skills — whatever works most reliably: hidden only if OpenCode still loads a hidden skill by name, otherwise listed and described as internal — your answer (machinery-skills-hidden).
- Guard — works on both Windows and Linux: on OpenCode it also refuses the PowerShell and cmd forms of the same data-loss commands — your answer (guard-windows-shell).
- Quick-plan and quick-bugfix — draft without editing, then ask approval with the question tool, as on Copilot — your answer (plan-without-plan-mode).
- Removal — the install script also has a remove mode, named in the guide when OpenCode's own removal does not work — your answer (remove-fallback).
- Hook logic — moved into exported functions the existing hook scripts and the OpenCode plugin both import (technical) — your answer (hook-logic-sharing).
- OpenCode wording — in the OpenCode build's rewrites and the engine's printed output; source markdown untouched (technical) — your answer (opencode-prose-place).
- Session id — the plugin sets a Maister session id for every shell the session starts (technical) — your answer (session-id-source).
- Script path — the build writes its own absolute path wherever the source names the plugin root (technical) — your answer (script-path-in-prose).
- Settled without asking (from the brief, the clarifications and the code): the six `user-invocable: false` skills get no command; the plugin registers skills, agents and commands itself; effort is not sent on OpenCode (a reasoning level is the model's `#variant`); Copilot's markdown output stays byte-identical; tool renames AskUserQuestion→question, Task→subagent, Bash→shell, WebSearch/WebFetch→websearch/webfetch, Explore→explore; the engine records the printed question and who answered on OpenCode too; a step waits for each background subagent's completion; the OpenCode build is built, validated and tested in the Linux and Windows CI jobs, never published.

## Scope expanded
No: every decision keeps to the brief or narrows how it is met.

## Open Questions / Risks
- Five OpenCode 2.3.2 behaviours the plan relies on are not yet proven: registering skills, agents and commands from a plugin; loading a hidden skill by name; a model set per agent at registration; replacing the question tool's input before it runs; removing a local plugin entry → the specification verifies each against the installed OpenCode, or plans a first spike that does.
