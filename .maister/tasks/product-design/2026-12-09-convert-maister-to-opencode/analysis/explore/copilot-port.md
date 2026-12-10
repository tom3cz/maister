# Explore: the existing second-host port (Copilot CLI) — the precedent

**build.sh** (`platforms/copilot-cli/build.sh`, 548 lines; `--out DIR`, `--baseline`, `--require-baseline`):
- Copies `plugins/maister` to the output, CRLF `.md` → LF; deletes `display.mjs`, `post-compact-reminder.mjs`, `edition-check.mjs`, `types/`, `tsconfig.json`; copies its own `hooks.json` in.
- Renames: plugin.json description "for Claude Code" → "for GitHub Copilot CLI"; drops `types`; `name: maister:` stripped in commands and skills; `maister:<agent>` → `<ns>:<agent>`, `maister:<skill>` → bare name, `/maister:` kept.
- Agent skill preloads rewritten to `<ns>:<skill>`; a missing skill stops the build.
- `CLAUDE.md` → `AGENTS.md` (dir paths) or `.github/copilot-instructions.md`.
- `AskUserQuestion` → `ask_user`; `WebFetch` → `web_fetch`; `WebSearch` → "web search"; plan-mode passages of quick-plan / quick-bugfix rewritten.
- `subagent_type Explore` → `agent_type explore`; `subagent_type` → `agent_type`.
- Install lines `/plugin …` → `copilot plugin …`.
- Hooks: `HOOK_SHAPE = 'claude'` → `'copilot'`; "the Skill tool"/"the Task tool" lowercased; permission-mode wording replaced.
- `lib/host.mjs`: `SHIPPED_HOST` `'claude'` → `'copilot'` (line 7); missing marker stops the build.
- `--host=claude` → `--host=copilot`; "`model` and `effort`" → "`model` and `reasoning_effort`".
- `CLAUDE_PLUGIN_ROOT` → `MAISTER_PLUGIN_ROOT` in skills and commands.
- Agents: a `tools:` allowlist injected without the agent tool; DIR_RULE and TASK_RULE paragraphs inserted.
- Models: agent `model: haiku` → a list of light Copilot models; any other alias stops the build.
- Picker: rich-picker blocks dropped, plain-picker blocks uncommented, `--picker=rich` → `--picker=plain`; `<!-- claude-code -->` / `<!-- copilot -->` host passages resolved.
- Copies `platforms/copilot-cli/README.md`; regenerates `interface.json` via `tools/interface.mjs`.

**Copilot-only files.** `platforms/copilot-cli/hooks.json` (SessionStart skill-invocation-reminder; PreToolUse on bash → block-destructive-commands; PreToolUse and PostToolUse/PostToolUseFailure on `ask_user` → `hand-over-question.mjs`, `record-question-outcome.mjs`); `platforms/copilot-cli/README.md`.

**Host branches in `.mjs`.** `lib/host.mjs` (`SHIPPED_HOST`); hooks with `HOOK_SHAPE` (block-destructive-commands, hand-over-question, record-question-outcome, skill-invocation-reminder); engine `scripts/lib/`: `ask-record.mjs`, `brief.mjs`, `graph.mjs` (`HOSTS`), `items.mjs` (`HOST_LABELS`), `node-brief.mjs` (`ASK_FORM`, `FOLDED_QUESTION`), `resume-check.mjs` (`INSTALL_2X`), `run-context.mjs`, `state.mjs`, `subagents.mjs` (tier maps per host), `workflow.mjs` (`--host` parsing). A third host needs a marker value in host.mjs, a build step, an entry in `HOSTS`, and entries in these per-host maps.

**Validation targeting Copilot.** `Makefile` `validate` builds into `VARIANT` and greps it (no colons in command names, no rich picker, no `/plugin`, no Explore type, `HOOK_SHAPE` copilot, `SHIPPED_HOST` copilot, no shell hooks, …). `make build` and `make test` build a scratch Copilot copy and run `tests/engine/*.test.mjs` with `MAISTER_TEST_VARIANT`. Copilot-specific tests: `tests/engine/copilot-build.test.mjs`, `tests/engine/copilot-autopilot.test.mjs`.
