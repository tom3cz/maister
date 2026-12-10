# Personas

## TL;DR
- Two people use the OpenCode version: a developer who works in OpenCode and wants Maister's workflows there, and the maintainer who keeps three hosts building from one source.
- Drawn from the README's description of Maister's users and from your answers at the scope.

## Maja — a developer who works in OpenCode
- **Role.** Writes and ships features daily; chose OpenCode V2 for its model choice; already uses Maister in Claude Code on another machine.
- **Today.** Switches to Claude Code whenever she wants a Maister workflow, or works without one in OpenCode.
- **Wants.** `/…` commands that start the same workflows in OpenCode, checkpoints asked in OpenCode's own question prompt, the dashboard in her browser, and one page saying what is different.
- **Would stop if.** A workflow hangs waiting for a subagent, a checkpoint is skipped, or installing means copying dozens of files by hand.

## Piotr — the maintainer of the plugin
- **Role.** Maintains Maister's source and its builds for each host.
- **Today.** Writes every change once in `plugins/maister/`; the Copilot build follows from `make build`, and `make validate` and `make test` catch a broken variant.
- **Wants.** OpenCode to be one more generated variant: the same source, the same make targets, lints and tests that fail when OpenCode would break, and no hand-kept copy.
- **Would stop if.** Source prose has to be written three ways, or a change for OpenCode breaks the Claude Code or Copilot build.
