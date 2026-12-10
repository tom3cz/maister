# Scope: Maister on OpenCode V2

## TL;DR
- Add OpenCode V2 as Maister's third host: a version generated from the same plugin source by a build step, like the Copilot one, with Claude Code and Copilot unchanged.
- It is built and installed from your local checkout only; no CI publishing or release channel.
- "Fully working" means every command and workflow runs end to end in OpenCode, every script adapted (hooks, engine host maps, environment variables), with the browser dashboard standing in for Claude Code's in-app run panel.
- The instructions are English repository docs: a `docs/opencode.md` guide, README lines, and the build's own README — what changed and how to install and use it.
- Recommended outcome: a brief with a specification for the development workflow — there is nothing on screen to sketch; the design is behaviour, rules and wording.

## Key Decisions
- Target is OpenCode V2 — you said so during exploration ("I mean opencode v2").
- Claude Code and Copilot stay; OpenCode is a third generated version — your answer.
- Built and installed from your own checkout only — your answer.
- Instructions in English, in the repository docs only — your answer.
- Every workflow works end to end; the browser dashboard replaces the in-app panel — your answer.

## The problem
Maister runs only in Claude Code and GitHub Copilot CLI. You want it to run fully in OpenCode V2, with every script adapted, and a clear account of what changed and how to use it.

## Who it is for
You, running OpenCode V2 on your own machine (Windows, Node.js 20+), installing Maister from your checkout of this repository.

## What exists today
- One source, `plugins/maister/` — 22 skills, 29 agents, 5 commands, 103 Node scripts (65 of them the workflow engine) — written for Claude Code.
- A second host already generated from it: `platforms/copilot-cli/build.sh` (548 lines) rewrites tool names, agent and skill references, models, hooks and host markers into `dist/copilot/`, checked by `make validate` and by Copilot-specific tests. It is the pattern a third host follows.
- Host seams the port must cover: the manifest; four hooks plus two Copilot-only question hooks, each with a `HOOK_SHAPE` output switch; `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PROJECT_DIR` and `CLAUDE_CONFIG_DIR` read by hooks and the engine; tool names in prose (`AskUserQuestion` ≈ 42, the `Explore` agent type ≈ 45, Task/Skill tool ≈ 75); per-host maps in the engine (`SHIPPED_HOST`, `HOSTS`, `HOST_LABELS`, the question form, the model tiers, the 2.x install line).
- OpenCode V2 offers a counterpart for most of it: skills in `<dir>/SKILL.md` with bundled files; agents in `.opencode/agents/*.md` (mode, `provider/model#variant`, permissions); commands in `.opencode/commands/`, namespaced by folder; the `question`, `subagent`, `shell` and `skill` tools; plugins (`Plugin.define`) with a per-call `context` hook, persistent session instructions, a `compaction` hook, a permission `evaluate` hook that can deny, and tool `execute.before`/`after` hooks; `AGENTS.md` rules; `opencode plugin add` for a local or git package. It has no SessionStart hook as such, no in-app module like Claude Code's display module, subagents that always run in the background, and one level of subagents unless `experimental.subagent_depth` raises it.

## The decisions (for the brainstorm)
1. **How the OpenCode version is produced** — a third build script beside Copilot's, or a shared transform both builds use; what it rewrites (tool names, agent invocations, command names, models, environment variables, host passages).
2. **How it is packaged and installed from your checkout** — one OpenCode plugin package that registers skills, agents, commands and hooks; plain files copied into `~/.config/opencode/` or a project's `.opencode/` with a thin plugin for hooks; or config paths pointing at the build.
3. **How each hook's job is done in OpenCode** — the start and after-compaction reminders, the edition check, the destructive-command guard for subagents, and the question hand-over and outcome record.
4. **How delegation works with OpenCode's subagents** — run nested work inline as the Copilot version does, or raise the nesting depth; and how a workflow waits for background subagents.
5. **How questions, models and commands read in OpenCode** — the `question` tool in place of the picker, the model each agent tier uses across OpenCode's providers, and what the commands are called (`/maister/work` or another spelling).

## What there is to draw
Nothing a person sees as a screen: the design covers **behaviour, rules and wording** — what each command and workflow does in OpenCode, what is refused (the guard's message), how checkpoints are asked, what the install and usage steps say. File formats and script internals are left to development's specification.

## Recommended outcome
A brief with a specification, for the development workflow — the task is large (every script, three host seams, a build step, tests, docs), implies five decisions and names no screen.

## What you get
A design brief and a specification for the OpenCode V2 version: the build, the install from your checkout, each hook's counterpart, delegation, questions and models, the tests that hold it, and the English guide's contents.

## What you are still asked
One question for each decision area the brainstorm sets out, then the direction checkpoint and the brief checkpoint.

## Left out
- Publishing the OpenCode build from CI, a dist branch or a release channel.
- A run panel inside OpenCode's interface.
- OpenCode V1.
- A Polish version of the instructions.

## Open Questions / Risks
- The `question` tool's exact parameters are not on OpenCode's docs page, so how checkpoints look in OpenCode is unproven until a run tries it → the specification reads the tool's schema from an installed OpenCode, or the build's first test run settles it.
- OpenCode subagents always run in the background and nest one level by default, so a workflow step that waits on a subagent, or one that dispatches its own, may behave differently from Claude Code → the delegation decision area settles which way it goes.
- With no SessionStart hook, the reminders that make sessions invoke workflows and ask at checkpoints must ride on another hook; a session could start without them → the hooks decision area settles which.
