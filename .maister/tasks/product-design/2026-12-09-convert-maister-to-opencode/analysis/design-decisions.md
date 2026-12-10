# Design decisions: Maister on OpenCode V2

## TL;DR
- A third build script, `platforms/opencode/`, generates the OpenCode V2 version from `plugins/maister/` into an ignored `dist/opencode/`; Copilot's build is untouched.
- You install it once as one OpenCode plugin package from your checkout's build; updating is pull, rebuild, restart; removing is OpenCode's plugin removal.
- That plugin does every hook job: the reminders and edition warning as persistent session instructions, set again after compaction; the destructive-command guard as a permission hook for Maister's subagents; the question hand-over and the record of who answered around the question tool.
- The session dispatches every agent itself and waits for each, as on Copilot, within OpenCode's default single subagent level.
- Every skill, agent and command carries one `maister-` prefix (`maister-development` the skill, `/maister-development` the command, `maister-spec-auditor` the agent); checkpoints are asked with OpenCode's question tool; every agent runs on your session's model, and the OpenCode version names no model anywhere, so a Qwen-only setup works.

## Key Decisions
- Build: a third build script beside Copilot's — your answer.
- Install: one OpenCode plugin package, added once — your answer.
- Hooks: one OpenCode plugin does every hook job — your answer.
- Delegation: the session dispatches everything itself, as on Copilot — your answer.
- Vocabulary: one `maister-` prefix on every skill, agent and command, and the session's model for every agent with no model named anywhere — your answer at the second pass, after your note at the direction checkpoint.

## The chosen direction

The OpenCode version is one more generated variant, built and installed from your checkout:

```
plugins/maister/  (the one source)
   ├── platforms/copilot-cli/build.sh  →  dist/copilot/    (unchanged)
   └── platforms/opencode/ build       →  dist/opencode/   (new, ignored by git)
                                              │
                    opencode plugin add <checkout>/dist/opencode   (once)
                                              │
        OpenCode session: /maister-<name> commands · maister-<name> skills and subagents
        one plugin: session instructions (set again after compaction),
                    permission guard for subagents, question hand-over + outcome record
        runs: inline delegation · question tool at every checkpoint ·
              session's model for every agent · browser dashboard
```

- **What you do.** Run the build in your checkout, add the build folder to OpenCode once, and start any workflow with `/maister-<name>` — `/maister-development`, `/maister-work`, and the rest. After a pull you rebuild and restart OpenCode; to remove Maister you remove the plugin.
- **What a run does.** It freezes under `.maister/tasks/`, prints its banner and dashboard link, dispatches each agent from the main session as an OpenCode subagent and waits for its completion message (and for every message of a parallel wave) before going on, asks each checkpoint with OpenCode's question tool — options with a label and description, the recommended first, More details for the full write-up, a free-form answer always possible — and ends with its wrap-up.
- **What is refused.** A Maister subagent's data-loss shell command (`git reset --hard`, `git clean`, `git push --force`, `rm -rf`, `git stash` beyond `list`/`show`, `git checkout .`) is denied with the guard's message; the test-suite runner and the main session are not blocked.
- **What the session knows.** Every session carries Maister's rules — invoke a Maister command through its skill first, ask at every checkpoint — and gets them again after compaction, when the conventions marker is cleared so the next step prints the conventions whole.
- **Names.** OpenCode gives a plugin's skills and agents no namespace, so every skill, agent and command the build writes carries the `maister-` prefix, as Claude Code and Copilot show them under `maister:`. A command and its skill share one name (`/maister-research` loads `maister-research`), and no Maister name can shadow, or be shadowed by, a skill or agent of yours or OpenCode's own `/init`.
- **Models.** Every agent runs on your session's model, on whatever provider you use — a Qwen-only setup included. The OpenCode version names no model anywhere: every OpenCode entry of the model-tier table hands the choice to the session, so no agent call carries a model; the build drops each agent's `model:` line; `init` writes no Claude model names for OpenCode; and a lint fails an OpenCode build that names one. The guide shows how to give the light tier a cheaper model of your own provider in `.maister/config.yml`.
- **Checked at the second pass.** Model names live only in the tier table in `skills/workflow-engine/scripts/lib/subagents.mjs` (Claude and Copilot cells), the values `init` copies into a new `config.yml`, and `agents/project-analyzer.md`'s `model: haiku`. Names that would clash without a prefix: the skills `init`, `run`, `research`, `development`, and generic agent names such as `spec-auditor` and `gap-analyzer`.

## Trade-offs accepted
- The implementation and verification loops run in the main session, so its context fills faster on long runs than on Claude Code.
- Light agents run on your session's model by default, which costs more than Claude Code's cheaper tier until you set one.
- Checkpoints in OpenCode show no option previews; the full write-up is behind More details.
- Rewrite rules both builds share are kept in two scripts.
- The plugin package relies on OpenCode registering skills, agents and commands from a plugin, which its docs describe only in outline.

## Alternatives considered
See `analysis/alternatives.md` for each in full: a shared transform or deriving from the Copilot build (build); copying files into the global folder or pointing the global config at the build (install); reminders in a rules file or injected into every model call (hooks); a raised nesting depth, always or on opt-in (delegation); Anthropic tier models or flat commands with build-time models (vocabulary). At the second pass, two naming options beside the one chosen: the prefix on skills and agents only, with commands kept as `/maister/<name>`, and no prefix at all.

## Open Questions / Risks
- Checkpoints could look wrong if the question tool's parameters differ from what the docs outline → the specification states the tool's schema, read from an installed OpenCode V2.
- The plugin might need OpenCode's `@opencode/plugin` package, against the rule that hooks have no dependencies → the specification settles it.
- The guard could miss a subagent if OpenCode reports agent names in another form → the specification checks the permission hook's agent field against the generated, prefixed agent IDs.
- Research steps use web search; whether OpenCode's web search tool works with a Qwen-only provider is not on its docs pages → the specification states what a research step does when web search is unavailable.
