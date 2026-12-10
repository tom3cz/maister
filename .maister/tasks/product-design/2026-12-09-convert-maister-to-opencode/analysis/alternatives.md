# Alternatives: Maister on OpenCode V2

## TL;DR
- Build: a third build script beside Copilot's, which leaves the Copilot build untouched (recommended; a technical choice).
- Install: one OpenCode plugin package that you add once from your checkout's build. After that, updating is a rebuild and a restart (recommended).
- Hooks: one OpenCode plugin does every hook's job. It sets the reminders when a session starts and sets them again after compaction, refuses subagents' data-loss commands, and hands over the question each checkpoint asks (recommended).
- Delegation: the session dispatches every agent itself and waits for each one, as the Copilot version does. OpenCode's default of one subagent level is enough (recommended).
- Vocabulary: commands are spelled `/maister/<name>`, checkpoints are asked with OpenCode's question tool, and every agent runs on the model of your session (recommended).

## Key Decisions
- The generated build is written outside the repository's tracked files and never committed. Settled by CLAUDE.md's hard rule for generated builds and by the scope answer that it is built from your checkout.
- Maister installs into OpenCode's global configuration, never into a project's `.opencode/` folder. Settled by user-story-install: nothing is written to a project until a workflow runs.
- Maister's tool names in prose become OpenCode's names: `AskUserQuestion` becomes `question`, the Task tool becomes `subagent`, Bash becomes `shell`, the Skill tool becomes `skill`, and the `Explore` agent type becomes `explore`. Settled by OpenCode V2's tools and agents pages (explore/opencode-v2.md).
- `CLAUDE.md` in prose becomes `AGENTS.md`. Settled by OpenCode V2's rules page: `AGENTS.md` is the primary rules file.
- Scripts learn their host only from `SHIPPED_HOST` in `lib/host.mjs`. The OpenCode build sets it to `opencode`, and the engine's host list and per-host maps gain an `opencode` entry. Settled by the plugin-authoring rule "code that must know its host reads `SHIPPED_HOST`, never the plugin's name".
- The OpenCode build ships no `display.mjs`. Settled by the scope answer: the browser dashboard replaces the in-app run panel.
- Each user-invocable skill gets a generated OpenCode command, beside the five source commands: development, research, init, the quick and standards skills, and the rest. Settled by OpenCode V2's skills page: a skill is loaded only through the `skill` tool and is never a slash command, so a command is the only way to type `/…development`.
- No source agent gains a `tools:` list, and every gate-rule copy stays byte-identical. Settled by the plugin-authoring rules and `make validate`'s gate-rule lint. Anything OpenCode-specific is written by the build.

## Open Questions / Risks
- Checkpoints could look wrong in OpenCode, because its docs do not list the question tool's exact parameters. → The specification reads the tool's schema from an installed OpenCode V2 and maps the engine's plain question form onto it.
- The OpenCode plugin might need OpenCode's own `@opencode/plugin` package, which would break the rule that hooks have no dependencies. → The specification settles whether a plugin can export its definition without importing the package, or whether it resolves the package from OpenCode's own install.
- The guard could miss a subagent's command if OpenCode's permission hook reports agent names in a form other than the one the guard expects. → The specification checks the `agent` field the evaluate hook carries against the generated agent IDs, and a test runs a refused command.
- You have not yet chosen how the version is built, how it is installed, how each hook's job is done, how delegation works or how commands, questions and models read. Each is one question below.
- Other people cannot install the OpenCode version until a published channel exists. This follows from the scope and is deferred below.

## Problem Reframing

### Research question
Maister's skills, agents, commands, hooks and Node scripts are bound to Claude Code's tool names, lifecycle events and environment variables. How can one source also produce a version that runs every workflow end to end in OpenCode V2? It is installed from a local checkout, every script is adapted, Claude Code and Copilot stay unchanged, and an English guide explains it.

### How might we
- How might we make OpenCode one more generated variant, so that Piotr writes each change once and a broken OpenCode build fails `make validate` and `make test`?
- How might we let Maja install, update and remove Maister in OpenCode in one or two steps, without copying files by hand?
- How might we keep Maister's rules in front of every OpenCode session, after compaction too, when OpenCode has no session-start hook?
- How might we keep workflows from hanging when OpenCode's subagents always run in the background and nest only one level by default?
- How might we make checkpoints, commands and models feel native in OpenCode while asking every checkpoint the engine builds?

## Explored Alternatives

### Decision area 1: Build
**Question:** How is the OpenCode version produced from the one plugin source?
**Why it matters:** It sets how much Piotr maintains for each new convention, and whether the Copilot build is touched at all.
**Marked:** a technical choice. Every alternative builds the same OpenCode version for Maja. They differ in maintenance cost and in the risk to Copilot.

#### Alternative 1: A third build script beside Copilot's
`platforms/opencode/` gets its own build script, README and hook registration. The script copies `plugins/maister/` into `dist/opencode/` and applies OpenCode's rewrites: tool names, agent and skill references, commands, models, environment variables, host passages and the picker profile. `make build`, `make validate` and `make test` gain OpenCode steps beside the Copilot ones.
- **Pros:** Copilot's 548-line `build.sh` is not touched, so its output cannot change. It follows a precedent the repository already lints and tests (explore/copilot-port.md). Each build fails on its own, with its own messages.
- **Cons:** Rules both hosts share are written twice: `CLAUDE.md`, the `maister:` references, picker markers and host markers. When the source gains a convention, two scripts must learn it.
- **Key pro:** Copilot's build stays byte-for-byte as it is.
- **Key con:** Shared rewrite rules are kept in two scripts.
- **Best when:** Keeping Copilot unchanged outweighs the duplication, as it does in this scope.
- **Evidence:** explore/copilot-port.md (the build's steps, and the validation aimed at the variant); problem-statement.md constraint "Claude Code and Copilot unchanged".

#### Alternative 2: One shared transform with a rule table for each host
Move `build.sh`'s rewrites into one host-neutral transform driven by a table of rules for each host. Copilot and OpenCode then both build through it, with each host's rules in its own table.
- **Pros:** A new convention is taught once. Written in Node, it runs the same on Windows without bash. Adding a fourth host would cost a table.
- **Cons:** It rewrites Copilot's build, so "Copilot unchanged" must be proven by comparing `dist/copilot/` byte for byte before and after. It is the largest change of the three, made before any OpenCode work starts.
- **Key pro:** Each rewrite rule lives in one place.
- **Key con:** It rebuilds Copilot's build, which risks its output.
- **Best when:** More hosts are expected soon and a byte comparison of the Copilot output is cheap to add.
- **Evidence:** explore/copilot-port.md (the rewrites the two hosts share); personas.md, Piotr "would stop if a change for OpenCode breaks the Claude Code or Copilot build".

#### Alternative 3: Derive the OpenCode version from the Copilot build
The OpenCode build takes `dist/copilot/` as its input. That output already has inline delegation, the plain picker, flat commands and no agent tool. The build rewrites Copilot's vocabulary into OpenCode's.
- **Pros:** Fewest new rules, because Copilot has already made the choices OpenCode shares: one subagent level and no previews. Copilot's script is untouched.
- **Cons:** Every Copilot change flows into OpenCode, so a Copilot-only fix can break OpenCode without warning. Two translation steps are harder to debug. Copilot's words (`ask_user`, `.github/copilot-instructions.md`, its model ids, its hook shape) must be undone.
- **Key pro:** It reuses Copilot's inline and plain-picker choices.
- **Key con:** A Copilot change can break OpenCode without warning.
- **Best when:** OpenCode is to follow Copilot's behaviour exactly and indefinitely.
- **Evidence:** explore/copilot-port.md (what the Copilot build already removes and rewrites).

#### Trade-off analysis

| Perspective | Third script | Shared transform | From Copilot |
|---|---|---|---|
| Technical feasibility | High: copies a working pattern | Medium: a refactor plus a new host | High at first, harder to debug |
| User impact (Maja) | Same version | Same version | Same version, except that Copilot quirks leak in |
| Simplicity | Medium: duplicated rules | High once done, low while it is done | Low: two hops |
| Risk | Low for Copilot | Medium for Copilot | Medium for OpenCode |
| Scalability | Low: each host adds a script | High | Low: depends on one host |

#### Recommendation
**A third build script beside Copilot's.** It is the only alternative that cannot change the Copilot build. A Copilot build that stays as it is is a stated constraint, and this script follows the pattern the repository already tests.
- **Trade-offs accepted:** Shared rules are duplicated. A lint can list the rewrite rules both scripts carry, so a missed one is visible.
- **Assumptions:** OpenCode's rewrites differ enough from Copilot's (namespaced commands, the plugin package, the hook form) that sharing would save little now.
- **Confidence:** Medium-high.

#### Why not the others
- **Shared transform:** The right shape for a fourth host, but rebuilding Copilot's build now puts the "Copilot unchanged" constraint at risk for a saving the scope does not need.
- **From the Copilot build:** OpenCode would break whenever Copilot changes, and undoing Copilot's vocabulary costs about as many rules as it saves.

### Decision area 2: Install
**Question:** How do you install, update and remove Maister in OpenCode from your checkout?
**Why it matters:** It is what Maja does first and after every pull. Copying files by hand is one of the things that would make her stop.

#### Alternative 1: One OpenCode plugin package, added once
The build writes `dist/opencode/` as one OpenCode plugin. It registers Maister's skills, agents and commands when OpenCode loads it, and it carries the hooks. You run one OpenCode command to add the plugin from your checkout's `dist/opencode/` folder. To update, you pull, rebuild and restart OpenCode; nothing is re-added. To remove it, you run OpenCode's plugin removal for it.
- **Pros:** One install step, and nothing is copied into OpenCode's folders. Skills, agents, commands and hooks arrive and leave as one unit. An update is a rebuild, because OpenCode reads the build in place.
- **Cons:** It relies on OpenCode registering skills, agents and commands from a plugin (`ctx.skill.transform`, `ctx.agent.transform`, `ctx.command.transform`), which the docs name but do not describe at length. The plugin's entry file may need OpenCode's plugin package.
- **Key pro:** One step to install, and a rebuild to update.
- **Key con:** It depends on OpenCode's lightly documented registration hooks.
- **Best when:** The plugin registration hooks work as named. The specification's first test proves it.
- **Evidence:** explore/opencode-v2.md, *Plugins* (`opencode plugin add` takes a local directory; agents, commands and skills can be registered in code); personas.md, Maja "would stop if installing means copying dozens of files by hand".

#### Alternative 2: Files copied into the global OpenCode folder
An install target copies the built skills, agents and commands into `~/.config/opencode/` and puts a small plugin file for the hooks into its `plugins/` folder. A matching remove target deletes exactly what it copied.
- **Pros:** It uses only OpenCode's documented folder discovery, with no registration in code. You can see what is installed.
- **Cons:** About 70 folders and files land beside your own skills and agents. An update must re-copy and prune what was renamed, or stale files stay. Removal depends on a list of what was copied.
- **Key pro:** It relies only on OpenCode's documented folders.
- **Key con:** It mixes Maister's files with yours, and updates can leave stale ones.
- **Best when:** Registration from a plugin turns out not to work in OpenCode V2.
- **Evidence:** explore/opencode-v2.md, *Skills*, *Agents* and *Commands* (the global folders); explore/host-seams.md, *Counts*.

#### Alternative 3: Global config pointing at the build
An install step adds entries to `~/.config/opencode/opencode.json`: its `skills`, `plugins`, `agents` and `commands` keys point at the folders in `dist/opencode/`. Removal takes the entries out.
- **Pros:** Nothing is copied, and an update is a rebuild. Each kind of file is found through a documented config key.
- **Cons:** It edits your own config file, which may hold comments (JSONC) that a careless edit loses. The docs do not say whether `agents` and `commands` accept a folder rather than a list of definitions. If they do not, this falls back to copying.
- **Key pro:** No copies, through documented config keys.
- **Key con:** It edits your OpenCode config, and two of its keys may not take a folder.
- **Best when:** Every config key accepts a folder, and you are happy for an install to edit the config.
- **Evidence:** explore/opencode-v2.md, *Config* (the keys `plugins`, `skills`, `agents`, `commands`).

#### Trade-off analysis

| Perspective | Plugin package | Copy to global folder | Config paths |
|---|---|---|---|
| Technical feasibility | Medium: depends on registration hooks | High: documented folders | Medium: two keys unproven |
| User impact (Maja) | High: one step, update by rebuild | Medium: repeat copy, stale files | High: one step, but your config is edited |
| Simplicity | High for the user | Medium | Medium |
| Risk | Medium, proven by a first test | Low technical, medium for clutter | Medium: config edits |
| Scalability | High: one unit | Low: grows with every file | Medium |

#### Recommendation
**One OpenCode plugin package, added once.** It is the only alternative that keeps install, update and removal to one step each without copying files or editing your config. That is what Maja asks for and what user-story-install and user-story-update describe.
- **Trade-offs accepted:** It leans on OpenCode's registration hooks. If they fail, copying into the global folder is the fallback, with the same commands and the same behaviour.
- **Assumptions:** `opencode plugin add` takes a local folder and OpenCode reads it in place. A plugin can register skills, agents and commands.
- **Confidence:** Medium.

#### Why not the others
- **Copy to the global folder:** A sound fallback, but it mixes Maister's files with yours and makes every update a copy-and-prune.
- **Config paths:** It edits your own config, and it may need copying anyway for agents and commands.

### Decision area 3: Hooks
**Question:** How does each of Maister's hook jobs work in OpenCode: the reminders, the edition check, the guard, and the question hand-over?
**Why it matters:** It decides whether a session that starts or compacts still knows to invoke workflows and ask at every checkpoint, and whether subagents' data-loss commands are refused.

#### Alternative 1: One OpenCode plugin does every hook job
The plugin puts the session reminder into OpenCode's persistent session instructions and adds the edition check's warning when it finds a collision. After a compaction it sets the reminder again and clears the session's conventions marker, as `post-compact-reminder.mjs` does. A permission hook refuses data-loss shell commands from Maister's subagents, except the test-suite runner, with the guard's message. A hook before each question tool call puts the engine's printed question in place of the session's retyped one, and a hook after it records who answered. The plugin reuses the logic of the existing hook scripts under an OpenCode output shape.
- **Pros:** Every hook job is kept, the compaction step included, so the first brief after a compaction prints the node conventions whole again. Checkpoints show exactly the text the engine built. The guard behaves as it does on the other hosts.
- **Cons:** The most code of the three. It depends on hooks whose arguments OpenCode's docs give only in outline: compaction, evaluate, and the before and after of a tool call.
- **Key pro:** Every hook job is kept, compaction and exact checkpoint text included.
- **Key con:** It is the most code, on hooks the docs describe only in outline.
- **Best when:** You want OpenCode sessions to behave like Claude Code sessions at start, at compaction and at a checkpoint.
- **Evidence:** explore/host-seams.md, *Hooks*; explore/opencode-v2.md, *Plugins* (`instructions.entry.put`, `compaction`, `permission.hook("evaluate")` with `agent`, `tool.hook("execute.before"|"execute.after")`); `hooks/post-compact-reminder.mjs` (the conventions marker); `hooks/hand-over-question.mjs` (why the hand-over exists).

#### Alternative 2: Reminders in a rules file, with a guard-only plugin
The reminder text ships as an instructions file that OpenCode loads into every session through its `instructions` config, compacted sessions included. A small plugin carries only the guard. The edition check and the question hand-over are dropped, as the Copilot version drops the edition check.
- **Pros:** The reminders use OpenCode's simplest, best-documented mechanism. The plugin is small. Copilot set a precedent for dropping the edition check.
- **Cons:** A compaction no longer clears the conventions marker, so a compacted session can carry on without the node conventions. Without the hand-over, the session retypes each checkpoint and may shorten it, the problem the Copilot hook exists to solve. "Every script adapted" is met only by dropping two scripts.
- **Key pro:** The reminders ride on OpenCode's plainest mechanism.
- **Key con:** It loses the compaction step and the exact checkpoint text.
- **Best when:** The plugin hooks prove unusable and a smaller port is acceptable.
- **Evidence:** explore/opencode-v2.md, *Rules* and *Config* (`instructions`); explore/copilot-port.md (Copilot deletes `edition-check.mjs` and `post-compact-reminder.mjs`).

#### Alternative 3: The reminder injected into every model call
The plugin's per-call context hook adds the reminder to the system prompt of every model call, so it can never be lost to a session start or a compaction. It speaks only in a project that holds `.maister/`. The guard, the hand-over and the outcome record are as in alternative 1.
- **Pros:** The reminder cannot go missing in any session state, and it stays silent in projects without Maister.
- **Cons:** It adds the reminder's tokens to every call, unlike the other hosts. It still needs the compaction hook to clear the conventions marker, so it saves no hook.
- **Key pro:** The reminder can never drop out of a session.
- **Key con:** It costs the reminder's tokens on every model call.
- **Best when:** Persistent instructions turn out not to survive a compaction.
- **Evidence:** explore/opencode-v2.md, *Plugins* (`ctx.session.hook("context")`).

#### Trade-off analysis

| Perspective | One plugin, every job | Rules file + guard | Per-call reminder |
|---|---|---|---|
| Technical feasibility | Medium: four hook kinds | High | Medium |
| User impact (Maja) | High: exact checkpoints, reminders after compaction | Medium: shortened checkpoints possible | High, at a token cost |
| Simplicity | Medium | High | Medium |
| Risk | Medium: hook arguments unproven | Medium: lost conventions after compaction | Low for reminders |
| Scalability | High | Medium | Low: cost grows with every call |

#### Recommendation
**One OpenCode plugin does every hook job.** It is the only alternative that adapts every hook script rather than dropping some. It keeps the reminders after compaction, as success criterion 5 asks, and it keeps checkpoint text exact.
- **Trade-offs accepted:** More plugin code, resting on hook arguments the specification must read from OpenCode.
- **Assumptions:** Persistent session instructions survive a compaction, or the compaction hook can set them again. The evaluate hook names the agent that made the call.
- **Confidence:** Medium.

#### Why not the others
- **Rules file + guard:** It drops two scripts and the compaction step, which narrows "every script adapted" and the reminders-after-compaction criterion.
- **Per-call reminder:** It is held in reserve in case persistent instructions do not survive compaction. It costs tokens on every call without saving a hook.

### Decision area 4: Delegation
**Question:** How do Maister's workflows hand work to OpenCode's subagents, and wait for them?
**Why it matters:** OpenCode's subagents always run in the background and nest one level by default. A workflow that dispatches the wrong way hangs or skips its wait, which is what would make Maja stop.

#### Alternative 1: The session dispatches everything itself, as on Copilot
The freeze records every OpenCode run's delegation as inline, as it does on Copilot. The runner agents are not used: the main session runs the implementation and verification loops and dispatches each leaf agent itself. That keeps within OpenCode's default single subagent level. The session waits for each subagent's completion message before its next step, and for every message of a parallel wave. No generated agent is allowed the subagent tool.
- **Pros:** It works with OpenCode's defaults, with no experimental setting. It reuses the inline code path the engine already runs for Copilot. The rule that a runner is always dispatched in the foreground never arises, because there is no runner.
- **Cons:** The verification and implementation loops run in the main session, so its context fills faster on long runs. The wait for background agents rests on prose and on the engine's next step.
- **Key pro:** It works with OpenCode's defaults on a path the engine already runs.
- **Key con:** Long loops fill the main session's context.
- **Best when:** You want every workflow working without touching experimental settings.
- **Evidence:** `skills/workflow-engine/scripts/lib/state.mjs` and `runner.mjs` (inline delegation recorded for Copilot); explore/opencode-v2.md, *Subagents* (background child sessions, depth 1 by default); .claude/rules/plugin-authoring.md, *Delegation*.

#### Alternative 2: Nested, with the depth raised to two
The install sets OpenCode's `experimental.subagent_depth` to 2. The freeze records nested delegation, and the runner agents dispatch their leaf agents as they do on Claude Code.
- **Pros:** The same structure as Claude Code, so the main session's context stays small on long runs.
- **Cons:** It depends on a setting OpenCode marks experimental, which can change or vanish. A runner must be in the foreground, but OpenCode subagents are always in the background, so both the session and the runner must wait on background children, which is untested. The install edits your global config.
- **Key pro:** The same delegation shape as Claude Code.
- **Key con:** It rests on an experimental setting and on nested background waits.
- **Best when:** OpenCode's depth setting becomes stable and foreground subagents arrive.
- **Evidence:** explore/opencode-v2.md, *Subagents* and *Config* (`experimental.subagent_depth`); .claude/rules/plugin-authoring.md ("A runner is always dispatched in the foreground").

#### Alternative 3: Inline by default, nested when you raise the depth
The freeze reads OpenCode's configured subagent depth. It records nested delegation when the depth is 2 or more, and inline otherwise. The guide explains the setting.
- **Pros:** It works out of the box and lets you opt into the smaller-context path.
- **Cons:** Two delegation paths to test and keep working on OpenCode. The engine must read OpenCode's config. The nested path keeps every risk of alternative 2.
- **Key pro:** It works by default and offers nesting as an opt-in.
- **Key con:** Two delegation paths to test, one of them experimental.
- **Best when:** Long runs in the main session prove to be a real problem.
- **Evidence:** as alternatives 1 and 2.

#### Trade-off analysis

| Perspective | Inline | Raised depth | Inline unless raised |
|---|---|---|---|
| Technical feasibility | High: the Copilot path | Low: background runners untested | Medium |
| User impact (Maja) | High: no hangs, a busier main session | Risky: possible hangs | High by default |
| Simplicity | High | Medium | Low: two paths |
| Risk | Low | High: experimental key | Medium |
| Scalability | Medium: context on long runs | High | High if opted in |

#### Recommendation
**The session dispatches everything itself, as on Copilot.** It is the only alternative that runs every workflow with OpenCode's defaults, on a delegation path the engine already runs and tests.
- **Trade-offs accepted:** Long implementation and verification loops use the main session's context.
- **Assumptions:** A completed subagent's message reaches the session reliably, and the session can wait for several at once.
- **Confidence:** High.

#### Why not the others
- **Raised depth:** It rests on an experimental setting and on runners waiting on background children, which is untested. A hang is the failure Maja would stop at.
- **Inline unless raised:** It doubles the testing for an opt-in that nobody has asked for yet. It is deferred below.

### Decision area 5: Vocabulary
**Question:** How do Maister's commands, checkpoints and agent models read in OpenCode?
**Why it matters:** It is what Maja types and reads every day, and it decides whether her first workflow runs on the models she already uses.

#### Alternative 1: `/maister/<name>` commands, and the session's model for every agent
Commands sit in OpenCode's `maister` namespace: `/maister/development`, `/maister/work`, `/maister/quick-dev` and the others. Checkpoints are asked with OpenCode's question tool in the engine's plain form. Each option has a label and a short description, the recommended one comes first, and More details shows the full write-up. A free-form answer is always possible. Agents name no model and run on your session's model, on whatever provider you use. The guide shows how to give the light tier a cheaper model in `.maister/config.yml`.
- **Pros:** It works on any provider from the first run. `/maister/…` reads like Claude Code's `/maister:…`. It respects that Maja chose OpenCode for its model choice.
- **Cons:** By default every agent, light ones included, runs on the session's model, which costs more than Claude Code's cheaper tier for small agents. The question tool shows no previews.
- **Key pro:** It works with any provider on the first run.
- **Key con:** Light agents cost the session's model until you set a cheaper one.
- **Best when:** You use more than one provider, or not Anthropic's.
- **Evidence:** explore/opencode-v2.md, *Commands* (subfolders namespace), *Tools* (`question`) and *Agents* (`provider/model#variant`); personas.md, Maja; `skills/workflow-engine/scripts/lib/subagents.mjs` (a cell per host, with inherit).

#### Alternative 2: `/maister/<name>` commands, and Anthropic tier models by default
Commands and checkpoints are as in alternative 1. The light, standard and deep tiers map by default to Anthropic's Haiku, Sonnet and Opus models under OpenCode's `anthropic` provider, as on Claude Code. Other providers are set in `.maister/config.yml`.
- **Pros:** The same cost and quality profile as Claude Code, so reviews keep their deeper model.
- **Cons:** For anyone without an Anthropic provider, the first dispatch of a tiered agent fails until they change the config. It ties an OpenCode port to one vendor.
- **Key pro:** The same model tiers as Claude Code.
- **Key con:** Without an Anthropic provider, the first run fails.
- **Best when:** You use Anthropic models in OpenCode and want Claude Code's costs.
- **Evidence:** `skills/workflow-engine/scripts/lib/subagents.mjs` (light, standard and deep tiers per host); explore/opencode-v2.md, *Agents*.

#### Alternative 3: Flat `/maister-<name>` commands, with models chosen at build time
Commands are flat: `/maister-development`, `/maister-work`. The build takes three model names for the light, standard and deep tiers and writes them into the generated agents. Checkpoints are as in alternative 1.
- **Pros:** Model choice is explicit and in one place. Flat names match Copilot's flat command layout.
- **Cons:** Changing a model means a rebuild. Flat names ignore OpenCode's namespacing convention and crowd the command list. It adds a step to the build you run on every update.
- **Key pro:** Each tier's model is chosen once, explicitly.
- **Key con:** Changing a model needs a rebuild, and the commands crowd the list.
- **Best when:** You keep the same three models for months.
- **Evidence:** explore/opencode-v2.md, *Commands*; explore/copilot-port.md (flat commands).

#### Trade-off analysis

| Perspective | Namespaced, session model | Namespaced, Anthropic tiers | Flat, models at build |
|---|---|---|---|
| Technical feasibility | High: inherit is already a cell value | High | Medium: a build parameter |
| User impact (Maja) | High: runs on her models | Low for other providers | Medium: an extra step |
| Simplicity | High | Medium | Medium |
| Risk | Low: may cost more | Medium: fails without Anthropic | Low |
| Scalability | High: any provider | Low: one vendor | Medium |

#### Recommendation
**`/maister/<name>` commands, and the session's model for every agent.** It is the only alternative under which the first workflow runs on whatever provider Maja uses. The namespace keeps the commands close to Claude Code's spelling.
- **Trade-offs accepted:** Light agents cost the session's model until a cheaper one is set.
- **Assumptions:** OpenCode's question tool takes options with a label and a description, and allows a free-form answer.
- **Confidence:** Medium-high.

#### Why not the others
- **Anthropic tiers:** Users without an Anthropic provider would see the first dispatch fail, which narrows "every workflow working" for them.
- **Flat, models at build time:** A model change costs a rebuild, and the flat names go against OpenCode's own convention.

## Deferred Ideas
- **Out of scope:** Publishing the OpenCode build from CI to a dist branch or a release channel. Without it, other users cannot install it.
- **Stretch:** A shared rewrite transform for every host, worth doing if a fourth host is added (area 1, alternative 2).
- **Stretch:** An opt-in nested delegation for OpenCode once its subagent depth is no longer experimental (area 4, alternative 3).
- **Stretch:** A lint that lists the rewrite rules both build scripts carry, so a convention taught to one is not missed in the other.
- **Out of scope:** A run panel inside OpenCode's interface.
- **Out of scope:** A Polish version of the guide.
