# Clarifications

## TL;DR
- The earlier OpenCode converter branches are ignored: the build follows only the approved design and the repository's own Copilot pattern.
- The OpenCode plugin runs no edition check; the install script instead removes any previous Maister version before installing the new one.
- Settled from the code and the approved design, not asked: the plugin entry is a zero-dependency `.mjs`; scripts find the plugin root from their own location; the 2.x refusal on OpenCode points to finishing on Claude Code or Copilot 2.x; the build is Node, not bash.

## Key Decisions
- Earlier OpenCode branches (`feature/opencode_converters`, `feature/opencode_converters_v3`) — ignored; neither borrowed from nor changed — your answer.
- Edition check on OpenCode — none; the install script removes a previous Maister version (an older build or another copy) and then installs the new one, so two never load together — your answer. This replaces the specification's step 11 and extends its step 2 (install).
- Plugin entry is a zero-dependency `.mjs` module importing only `@opencode/plugin` — settled by the plugin-authoring rule that hooks are zero-dependency Node `.mjs`, and by OpenCode 2.3.2 supplying `@opencode/plugin` itself (also avoids `.gitattributes` not forcing LF on `*.ts`).
- Scripts find the plugin root from their own module location (`import.meta.url`), never `CLAUDE_PLUGIN_ROOT` — settled by the existing hooks, which already fall back to it.
- A 2.x task directory resumed on OpenCode is refused with a line pointing to finishing it on Claude Code or Copilot with Maister 2.x — settled: no 2.x OpenCode build ever existed, so no other place can finish it.
- The OpenCode build script is Node, runnable without bash — settled by the approved specification (step 1: "runs with Node.js 20 and no bash").
- The list of models OpenCode offers (for the set-model check) comes from OpenCode's own `opencode models` command — settled by the installed OpenCode 2.3.2's CLI, which has that subcommand.

## Unsettled (the analysis's answer stands)
- None.

## Open Questions / Risks
- The question hand-over and the record of who answered need OpenCode hooks that run before and after the question tool and can replace its arguments; OpenCode's docs name `tool.execute.before`/`after` as able to edit input, but no runtime test has shown it → the specification states the hook use, and verification exercises it against the installed OpenCode.
