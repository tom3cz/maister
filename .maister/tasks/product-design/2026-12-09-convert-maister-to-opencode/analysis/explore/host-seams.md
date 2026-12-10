# Explore: where the plugin depends on Claude Code

1. **Manifest** `plugins/maister/.claude-plugin/plugin.json`: name, version 3.1.0, description ("for Claude Code"), types, author, license, repository, homepage, keywords. `types/index.d.ts` augments the `claude-code` module (the hooks module's state). `interface.json` is host-neutral.
2. **Hooks** `plugins/maister/hooks/hooks.json`, all `command: node` with `${CLAUDE_PLUGIN_ROOT}` args:
   - `post-compact-reminder.mjs` — SessionStart, matcher `compact`; writes `hookSpecificOutput.additionalContext`.
   - `skill-invocation-reminder.mjs` — SessionStart; writes `additionalContext`.
   - `edition-check.mjs` — SessionStart; reads `CLAUDE_PROJECT_DIR`; writes `additionalContext`.
   - `block-destructive-commands.mjs` — PreToolUse on Bash; reads `tool_input.command`; writes `permissionDecision: deny`.
   - Copilot-only registrations: `hand-over-question.mjs` (PreToolUse on the question tool, `updatedInput`), `record-question-outcome.mjs` (PostToolUse/Failure).
   - `HOOK_SHAPE = 'claude'` in 4 hooks. `display.mjs` is a Claude Code hooks module (draws the run in the Claude Code UI).
3. **Environment variables.** `CLAUDE_PLUGIN_ROOT` (hooks.json; regex in `workflow-engine/scripts/lib/reference.mjs:49`); `CLAUDE_PROJECT_DIR` (edition-check, post-compact-reminder, engine `graph.mjs:1063`, `workflow.mjs:715`, `:1076`); `CLAUDE_CONFIG_DIR` (`graph.mjs:1069`). Ten portable `MAISTER_*` variables.
4. **Tool names in prose.** `AskUserQuestion` ≈ 42 in 20 files (skills 38, hooks 4); `Explore` agent type ≈ 45 in 16 files; "Task tool"/"Skill tool" ≈ 75 (commands 19, agents 10, skills the rest); `TodoWrite` 0.
5. **Frontmatter.** 29 agents: name, description, color; only `project-analyzer.md` sets `model: haiku`; none sets tools. 5 commands (reviews-code-risk, reviews-simplicity, reviews-spec-audit, reviews-spec, work): name, description.
6. **Counts.** 22 skills, 29 agents, 5 commands, 103 `.mjs` files: hooks 7, `lib/` 11, `skills/workflow-engine/scripts/` 65, `skills/mockup-studio/` 14, other skills 6.
7. **Requirements.** Node.js 20+. No jq, no shell hook; every hook is a zero-dependency Node script.
