# Feature specification: Maister on OpenCode V2

## TL;DR
- Sixteen steps make Maister a third generated host: a build, a one-step install from your checkout, prefixed names, workflows started by command, inline delegation, checkpoints on OpenCode's question tool, the session's model by default with models you may set per tier, per agent or per step from any provider (Qwen and Claude mixed), one plugin for every hook job, every host-aware script taught OpenCode, the dashboard, research without web search, the checks, and an English guide.
- Verified against the installed OpenCode 2.3.2: the question tool takes questions with a header, options (label and description) and `multiple`, and always adds a free-form answer; a plugin's permission `evaluate` hook sees the agent, the action and its resources and refuses by setting `deny` with a message; OpenCode itself supplies `@opencode/plugin` and `effect` to plugins.
- Claude Code and Copilot behave exactly as today.

## Key Decisions
- The plugin imports `@opencode/plugin` and nothing else outside Node — OpenCode 2.3.2 supplies that module to every plugin and refuses any other from a plugin's `node_modules`, so no dependency is installed.
- Checkpoints use the engine's question shape without previews: `multiSelect` becomes `multiple`, previews are dropped, and no "Other" option is added — OpenCode 2.3.2's question tool definition.
- The guard reads the permission hook's `agent` and `action` — OpenCode 2.3.2's permission evaluate hook carries both.

## Goal
Anyone working in OpenCode V2 can install Maister from a checkout in one step and run every Maister command and workflow end to end, with every checkpoint asked of them, on whatever model their session uses, while the one plugin source keeps building the Claude Code and Copilot versions unchanged.

## User stories

### user-story-install (confirmed)
- **Action:** You run one build command in your checkout, then one install step; OpenCode, started in any project, lists Maister's `/maister-…` commands and skills, and Maister's agents are offered as subagents.
- **Afterwards:** Nothing is written to the project until a workflow runs.

### user-story-run-workflow (confirmed)
- **Action:** You type a Maister command with a task in OpenCode.
- **Afterwards:** The workflow freezes its run under `.maister/tasks/`, prints its start banner and dashboard link, dispatches its agents as OpenCode subagents, waits for them, and asks each checkpoint with OpenCode's question tool; your answers are recorded in the run's state and the run ends with its wrap-up, as in Claude Code.

### user-story-guard (confirmed)
- **Action:** A Maister subagent tries a data-loss command (`git reset --hard`, `rm -rf`, …).
- **Afterwards:** OpenCode refuses the call with the guard's message naming why; the main session and the test-suite runner are not blocked.

### user-story-reminders (confirmed)
- **Action:** You open an OpenCode session, or a long one compacts.
- **Afterwards:** The session carries Maister's rules (invoke a Maister command through its skill first, ask at every checkpoint), and a resumed run still asks you at each checkpoint.

### user-story-update (confirmed)
- **Action:** After pulling a Maister change, you rebuild and reinstall with the same two steps.
- **Afterwards:** OpenCode picks up the new version; removing it is one documented step.

### user-story-guide (confirmed)
- **Action:** You open `docs/opencode.md`.
- **Afterwards:** You find what differs from Claude Code (command names, no in-app panel, agents dispatched from the main session), the install, update and remove steps, and how to start each workflow.

## 1. Build the OpenCode version

**Serves** user-story-install, user-story-update

- `make build` builds the OpenCode version beside the Copilot one, from `plugins/maister/`, into `dist/opencode/`, which git ignores; a variable lets it build elsewhere, as Copilot's `VARIANT` does.
- Its build script lives in `platforms/opencode/` with the files only OpenCode needs (the plugin entry, its README); Copilot's `build.sh` is not edited.
- It runs with Node.js 20 and no bash, so it builds on Windows as on Linux and macOS.
- A source construct it cannot rewrite stops the build with a message naming the file and the construct, as Copilot's build does; it never writes a half-converted tree.
- It keeps the source's version number and writes its own `interface.json`.

## 2. Install, update and remove

**Serves** user-story-install, user-story-update

- The build's last line prints the one install step for your machine, with the build's absolute path.
- Installing adds Maister to OpenCode's global configuration once; nothing is copied into OpenCode's folders and nothing is written to any project.
- Updating is pull, rebuild, restart OpenCode: OpenCode reads the build in place.
- Removing is OpenCode's plugin removal for Maister; nothing else is left behind.
- Installing twice changes nothing.

## 3. Names of skills, agents and commands

**Serves** user-story-install, user-story-run-workflow, user-story-guide

- Every skill and agent the build writes is named `maister-<name>` — `maister-development`, `maister-spec-auditor` — and every reference to one in skills, agents, commands and scripts is rewritten to match, as Copilot's build rewrites `maister:<name>`.
- Every command is `/maister-<name>`: the five source commands (`/maister-work`, `/maister-reviews-spec`, …) and one generated for each skill a person can start (`/maister-development`, `/maister-init`, `/maister-quick-dev`, …), which loads the skill of the same name with the typed arguments, word for word.
- Skills that are machinery only (the workflow engine, the orchestrator framework, the plan executor, the verifier, the docs manager) get no command and are not offered to the model as skills to pick.
- No Maister name can shadow, or be shadowed by, a skill, agent or command of yours or OpenCode's own `/init`.

## 4. Starting and resuming a workflow

**Serves** user-story-run-workflow

- A `/maister-<name>` command starts the workflow as `/maister:<name>` does on Claude Code: the run's banner, its directory under `.maister/tasks/`, its dashboard link, then its first phase.
- Every hand-off between skills goes through OpenCode's `skill` tool by the prefixed name.
- A resume (`/maister-run <task directory>`, or a workflow command with a resume target) works as on Claude Code, and a 2.x task directory is refused with the same message, its install line spelled for OpenCode.
- Rules and instructions the source writes for `CLAUDE.md` are written for `AGENTS.md`.

## 5. Delegation and waiting for agents

**Serves** user-story-run-workflow

- Every OpenCode run records its delegation as inline: the main session dispatches every agent itself through OpenCode's `subagent` tool, within OpenCode's default single level, and no agent dispatches another.
- The implementation and verification loops run in the main session, as on Copilot.
- After dispatching, the session waits for each agent's completion before the step goes on; a parallel wave waits for every agent of the wave. A step never reads an agent's output before its completion.
- The `Explore` agent type is OpenCode's built-in `explore` agent.
- An agent that fails or returns nothing is handled as on the other hosts: the step's own retry, then a question to you.

## 6. Checkpoints and questions inside a step

**Serves** user-story-run-workflow

- Every checkpoint and every question inside a step is asked with OpenCode's question tool, in session; none is skipped under any OpenCode permission setting or auto-approval, and the gate-rule sentence stays as it is.
- The engine prints a question in the shape the tool takes: one to four questions, each with a header, the question, two to four options with a label and a description, the recommended option first ending in "(Recommended)", and `multiple` for a multi-select; no previews, and no "Other" option, since OpenCode always adds a free-form answer.
- Where a preview would have carried detail, the question and the option descriptions carry what the choice needs, and More details writes out the full context, then asks the same question again.
- A dismissed question is not an answer: the question is asked again, and nothing is recorded.
- In a non-interactive OpenCode run (`opencode run`), where questions are cancelled, a workflow stops at its first checkpoint and says it needs an interactive session; it never takes a default.

## 7. Models

**Serves** user-story-run-workflow

- **By default** every agent runs on your session's model, whatever provider it uses — a Qwen-only setup included.
- The OpenCode version names no model anywhere: no agent carries a model line, every agent call leaves the model to the session, and `init` writes no Claude or Copilot model name into a new project's configuration for OpenCode.
- **When you choose to**, `.maister/config.yml` sets models for OpenCode, in OpenCode's own spelling, `provider/model` with an optional `#variant` for the reasoning level (`qwen/qwen3-coder`, `anthropic/claude-opus-5-5#high`):
  - a model per tier — light, standard, deep — which every agent of that tier then runs on;
  - a model per agent, by its name, which wins over its tier;
  - a model per workflow step for an agent, as the configuration already allows on the other hosts.
  Providers may be mixed freely: the session on Qwen with the reviews and the spec audit on a Claude model, or the reverse. Anything you leave unset stays on the session's model.
- Before a run uses a model you set, it checks the model against the ones OpenCode lists for your configured providers; a model that is not there is warned about once, by name, and that agent runs on the session's model instead. Nothing in a run asks OpenCode for a model you did not set and the session did not choose.
- `/maister-init` writes the OpenCode model settings commented out, with the session's model in effect, so a new project starts provider-neutral and shows where a model goes.

## 8. Session reminders and compaction

**Serves** user-story-reminders

- When a session starts in OpenCode, the plugin places Maister's rules in that session's instructions: invoke a Maister command through its skill first; ask at every checkpoint; dispatch named agents rather than doing their work; the plugin's location for scripts.
- After a compaction the plugin places them again and clears the session's conventions marker, so the next step prints the conventions whole, as the after-compaction reminder does on Claude Code.
- In a project without `.maister/`, the rules still name the commands, and nothing else changes.

## 9. Destructive-command guard

**Serves** user-story-guard

- When a Maister subagent asks to run a shell command that loses data — `git reset --hard`, `git checkout .`, `git clean`, `git push --force`, `git stash` other than `list` and `show`, `rm -rf` — OpenCode refuses it with the guard's message, the same words as on Claude Code, naming the command and why.
- The test-suite runner (`maister-test-suite-runner`) is not blocked, and neither is the main session or any agent that is not Maister's.
- The guard decides from the agent's name and the shell command alone, before OpenCode would ask you; a command it does not match goes on to OpenCode's own permissions unchanged.

## 10. Question hand-over and the record of who answered

**Serves** user-story-run-workflow

- When the engine has printed a checkpoint's question, the question the session asks is that one, word for word: the plugin puts the engine's question in place of the session's retyped one, once and only while it is fresh, as the Copilot hand-over does; a stale or missing one leaves the session's question as it is.
- After each question, the plugin records who answered beside the run's state, as on Copilot, so the engine's state writer can refuse an answer no person gave.

## 11. Edition check

**Serves** user-story-reminders

- At a session's start the plugin runs the edition check and adds its message to the session's instructions when there is one, as on Claude Code.

## 12. Scripts that know their host

**Serves** user-story-run-workflow

- Every script learns its host from one marker, which the OpenCode build sets to `opencode`; the engine's host list, its host labels, its question form, its model table and its 2.x install line each gain an OpenCode entry.
- Scripts find the plugin through the build's own location and the project through the session's working directory, never through `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PROJECT_DIR` or `CLAUDE_CONFIG_DIR`; in the Claude Code and Copilot builds they read what they read today.
- Every hook script the source has is carried over or replaced by its plugin counterpart (steps 8–11); none is left unused without the guide saying why. The in-app panel module is the one not shipped: the dashboard stands in for it (step 13).

## 13. The dashboard

**Serves** user-story-run-workflow, user-story-guide

- A run in OpenCode opens and updates its browser dashboard as on the other hosts; its link is in the start banner.
- There is no run panel inside OpenCode.

## 14. Research without web search

**Serves** user-story-run-workflow

- Steps that search the web use OpenCode's web search where the session has it.
- When it is unavailable — a provider without it, or a refused permission — the step says so in one line, gathers from the project and any pages it can fetch, and marks its findings as gathered without web search; it never fails the run for it.

## 15. Checks that hold the OpenCode version

**Serves** user-story-install, user-story-update

- `make validate` builds the OpenCode version and fails when it holds: a Claude-only tool name; an unprefixed Maister skill, agent or command name; a model name the build itself writes (models you set in a project's configuration are yours and never checked by it); `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PROJECT_DIR` or `CLAUDE_CONFIG_DIR`; a host marker other than `opencode`; a hook needing bash or jq; an agent without the containment, scratch-file and search-scope sentences.
- `make test` builds a scratch OpenCode copy and runs the engine suite against it, as it does for Copilot, plus tests for model choice — with nothing set every agent call leaves the model to the session; a tier, an agent and a step setting each take effect in that order of precedence; a set model OpenCode does not list falls back to the session's model with one warning — and tests for the plugin: the guard refuses each data-loss command for a Maister subagent and allows it for the test-suite runner and the main session; the reminders are placed at start and after compaction; the hand-over replaces only a fresh question.
- Claude Code and Copilot results are unchanged: the Copilot build's output is the same before and after.

## 16. The guide

**Serves** user-story-guide

- `docs/opencode.md`, in English beside `docs/copilot.md`, says: what Maister on OpenCode is; what differs from Claude Code (`/maister-<name>` commands, no in-app panel, agents dispatched from the main session, no option previews, every agent on your session's model); prerequisites (OpenCode V2, Node.js 20); how to build, install, update and remove it; how to start each workflow; how to choose models — the session's model by default, a model per tier, per agent or per workflow step in `provider/model` form, with a worked example that keeps the session on Qwen and runs the reviews and the spec audit on a Claude model, and what happens when a set model is not available; troubleshooting (a question cancelled in a non-interactive run, web search unavailable, a guard refusal).
- The README gains an OpenCode install block beside the other hosts and an OpenCode column in its host comparison; `docs/README.md` gains a row; `platforms/opencode/README.md` ships inside the build; `CONTRIBUTING.md` and this repository's `CLAUDE.md` name the new build and its checks.
- The guide's change list names every part of the plugin the OpenCode version changes, so you can see what was converted and how.

## Out of scope
- Publishing the OpenCode build from CI, a dist branch, an npm package or a release channel.
- A run panel inside OpenCode's interface.
- OpenCode V1.
- A Polish version of the guide.
- Nested subagents or a raised subagent depth.
- Changes to what any workflow does on Claude Code or Copilot.
- File formats, function names and the plugin's internal structure, which the development workflow's specification settles.

## Open Questions / Risks
- The exact spelling of the one install step from a local build is not confirmed: OpenCode's `plugin add` names npm and Git specifiers, and its configuration takes a local folder → the development run confirms which form adds a local build, and the build prints that one.
- Skills, agents and commands registered from a plugin are described only in outline in OpenCode's docs; if a kind cannot be registered that way, the install would have to place it another way → the development run confirms each kind registers, before building on it.
