# Maister on OpenCode

Maister has a build for OpenCode V2. It has the same workflows, agents and engine as the Claude
Code plugin, renamed into OpenCode's vocabulary, and a small plugin that does the jobs Claude Code
does with hooks. This guide is for someone who already knows OpenCode and is new to Maister: how to
build and install it, run a workflow, answer its questions and choose the models its agents run on.
What each workflow does phase by phase is in [Workflow Details](workflows.md); this guide covers
what is different on OpenCode.

Unlike the Claude Code and Copilot CLI builds, the OpenCode build is not published. You build it
from a checkout of the repository and install the built folder into OpenCode's global
configuration.

## What it is, and how it differs from Claude Code

- **Names.** Every skill, agent and command is registered as `maister-<name>`, and every command is
  typed `/maister-<name>`, with a hyphen where Claude Code has a colon.
- **No panel in the terminal.** Claude Code draws a run's status above the prompt. OpenCode has no
  such place, so a run opens and updates its browser dashboard instead and prints the dashboard's
  link in the start banner.
- **Agents run from your session.** Maister's agents are dispatched by the main session through
  OpenCode's `subagent` tool, one level deep, and the session waits for each one's result before it
  reads it. No Maister agent starts another.
- **No option previews.** OpenCode's question tool has no preview pane and no "Other" entry, so the
  detail Claude Code shows beside an option is written into the question text instead.
- **Every agent runs on your session's model** until you choose others in `.maister/config.yml`. See
  [Models](#models).
- **A plugin does the hooks' jobs.** The destructive-command guard, the session rules, the question
  hand-over and the record of who answered a question run inside a plugin the build adds. See
  [Change list](#change-list).

## Install

### Requirements

- **OpenCode V2.** The port was checked on OpenCode 2.5.1, the version the guide describes. A newer
  release may differ in how it loads a plugin or runs its tools; if something here does not match
  what you see, that is the first thing to check.
- **Node.js 20 or newer.** The build, the install script and every workflow's engine need it. Without
  Node, a workflow command stops before it creates a task folder and says why.
- **A checkout of the repository.** The build reads `plugins/maister/` from it and needs nothing
  installed.

### Build

From the checkout:

```bash
make build
```

This builds the Copilot CLI variant and the OpenCode variant. The OpenCode build goes to
`dist/opencode/` (set `OPENCODE_VARIANT` to build somewhere else), which git ignores. To run the
OpenCode build alone, with Node and no bash:

```bash
node platforms/opencode/build.mjs --out /path/to/opencode-build
```

The build writes every absolute path it needs into the files it ships, so it records the folder it
is built into. Build into the folder you will install from, and build again if you move it. Its
last line prints the install command:

```
Install: node /path/to/dist/opencode/install.mjs
```

**The build folder's path.** A path with whitespace is written into the shipped commands in double
quotes, as one word. Double quotes do not protect `"`, `$`, a backtick, `%` or `!` in bash or cmd, so
the build refuses an output path that holds any of them, naming the character; choose another
folder. A refused or failed build leaves the earlier build as it was.

### Install it

Run the command the build printed:

```bash
node /path/to/dist/opencode/install.mjs
```

The script adds one entry, the build folder, under the `plugins` key of OpenCode's global
configuration file. That file is `opencode.json` in OpenCode's configuration folder (usually
`~/.config/opencode/`) when it exists, else `opencode.jsonc` when it exists; with neither, the
script creates `opencode.json`. It edits the text in place, keeps your comments and other entries,
replaces an earlier Maister entry where it stood and does nothing when the entry is already there,
so running it twice changes nothing. It never touches `~/.claude` or any project.

Then restart OpenCode **and** run:

```bash
opencode service restart
```

OpenCode keeps a background service that loads plugins, and the service otherwise keeps the old
plugin. Do both after every install, update or rebuild.

If the file has a shape the script cannot edit safely (for example two `plugins` keys), it changes
nothing, says why and prints the entry to add by hand.

### Updating

Pull the change, run `make build` (or the `node platforms/opencode/build.mjs` line above) into the
same folder, then run the install script again, restart OpenCode and run `opencode service
restart`. The build swaps the new folder in once every check passed, so an open session may load
the new files under it; finish or stop a run first. Start a new session afterwards so the session's
rules match the new build.

### Removing

```bash
node /path/to/dist/opencode/install.mjs remove
```

Then restart OpenCode and run `opencode service restart`. The script removes the Maister entry from
the configuration and prints `opencode plugin remove <build folder>` as an alternative, which does
the same for an entry under `plugins`. When an entry points at a folder that is gone, the script
cannot tell whether it is Maister's, so it leaves it in place and prints its text, with the line to
delete or the `opencode plugin remove` command to run by hand.

## First run

Open OpenCode in your project and run `/maister-init` from the `/` menu:

```
/maister-init
```

`init` reads the codebase, then asks you a handful of questions:

1. whether its reading of the project (type, language, framework, architecture, stack) is right;
2. a short form for the project's description, goals and team;
3. which project documents to write (vision, roadmap, tech stack, architecture);
4. which built-in standards groups to start from (global and testing always, plus those that fit
   the stack: frontend, backend, data, cli, mobile, jobs, infra);
5. which coding standards it found in your code and configuration to keep, and how to settle any
   that conflict with the built-in set.

Taking the recommended answer each time is a sound first setup. It writes:

- `.maister/docs/`: the project documents, the standards and `INDEX.md`;
- `AGENTS.md`: a section pointing OpenCode at `.maister/docs/`, added to the file if it exists;
- `.maister/config.yml`: with the `subagents` block for OpenCode written commented out, so every
  agent runs on your session's model until you uncomment and edit it. See [Models](#models).

Commit them, so the rest of the team shares them.

## Running workflows

Type the command from the TUI's `/` menu, with a task in plain words:

```
/maister-development Add rate limiting to the login endpoint
```

`/maister-work <task>` reads the task, picks the workflow that fits and starts it. A command run
through `opencode run '/maister-...'` is not run as a command: that text goes to the model as a
message. Start a workflow from the TUI.

Each run gets its own task folder, `.maister/tasks/<workflow>/<YYYY-MM-DD-task-name>/`, as on the
other hosts, with the run's state, documents and the pages Maister draws beside them. To resume a
run, pass its task folder to the workflow's command:

```
/maister-development .maister/tasks/development/2026-10-20-rate-limiting
```

A task folder started on Maister 2.x is refused with a line pointing to Claude Code or Copilot CLI
and the 2.x line; see [Upgrading from 2.x](upgrading-from-2x.md#tasks-started-on-2x).

### Every command

The build generates 16 commands, one for each skill a person can start, and ships the 5 commands
written in the source: 21 in all. The six internal skills have no command.

| Command | Use it for |
|---|---|
| `/maister-development` | Features, enhancements and bug fixes: analysis, specification, plan, test-driven implementation and verification, with a pause for your review between phases. |
| `/maister-research` | A question to answer before building. See [Research without web search](#research-without-web-search). |
| `/maister-performance` | Slow code: finds bottlenecks by reading the code, then fixes them like a development run. |
| `/maister-migration` | Moving to another library, platform or architecture pattern, with rollback planning and compatibility checks. |
| `/maister-product-design` | A fuzzy idea: explores the project, proposes the scope, decides with sketches and ends with a product brief. |
| `/maister-mockup-studio` | One set of UI mockups: draws one new version of the screens you describe and stops. |
| `/maister-quick-plan` | A bounded change: drafts a plan, asks you to approve it, then implements it. |
| `/maister-quick-dev` | A small change made directly, with your standards applied and checked at the end. |
| `/maister-quick-bugfix` | A bug with a clear symptom: reproduces it with a failing test first, then fixes it. |
| `/maister-quick-design` | A small design question: lays out the options, recommends one and writes a decision record. |
| `/maister-update-branch` | Merges the branch's default branch into it, runs the checks and commits. |
| `/maister-work` | Reads the task and starts the workflow that fits. |
| `/maister-run` | Starts a workflow by name, including your own; `--list` lists the project's, `--check` validates one. |
| `/maister-workflow-author` | Interviews you and writes a workflow or an overlay, checks it and previews its steps. |
| `/maister-init` | Sets up a project: documents, standards and configuration. |
| `/maister-standards-discover` | Finds the standards a project follows in its configuration, code, documents and pull requests. |
| `/maister-standards-update` | Updates or creates a standard, or records a project fact. |
| `/maister-reviews-spec` | Whether a change obeys its spec. |
| `/maister-reviews-code-risk` | What in a change can break or leak where the project runs. |
| `/maister-reviews-simplicity` | Complexity the change does not need. |
| `/maister-reviews-spec-audit` | A specification audit before implementation. |

Every command, flag and argument is described in [Commands](commands.md), with `/maister:<name>`
read as `/maister-<name>`.

### Project agents and skills

A project's own agents and skills may live in `.opencode/` (`.opencode/agent/` and
`.opencode/agents/`, `.opencode/skill/` and `.opencode/skills/`) as well as in the places Claude
Code reads, and a project workflow can name them as its delegates. A project workflow whose
delegate names Claude Code's `Plan` agent type is dispatched as OpenCode's `general` subagent, as
`general-purpose` is. A skill or agent with a `maister-` id kept in `.opencode/`, in your user
folder or in `~/.claude/skills` takes the place of the plugin's with the same id, and the plugin
logs one line saying so. The same holds for a command: a `maister-<name>.md` file directly inside
`command/` or `commands/` in `.opencode/`, in your user folder or in `~/.opencode/` takes the place
of the plugin's command. A file in a subfolder there is another command and takes no Maister
command's place.

### Research without web search

Maister's research steps use OpenCode's `websearch` tool where the session has it. OpenCode's web
search depends on the provider and on your account's settings; when it is not available, a research
step says so in one line, gathers from the project and from pages at addresses it knows or you
give it, marks its findings as gathered without web search and carries on. It never fails the run
for that.

- **Give the run its sources.** Put the URLs that matter in the research question.
- **What works well:** questions about your codebase and about well-documented libraries.
- **What is weak:** anything that needs discovery, such as recent releases, vendor or market scans.
  The run leans on the model's own knowledge there.

## Answering questions

A workflow stops to ask you things: to confirm what it found, to choose between options and, at
the end of each phase, to approve the result. OpenCode shows these in its question tool: a list of
options, the recommended one first and marked *(Recommended)*, up to four questions in one form.
The reason for the recommendation and what each choice leads to are in the question text, because
the tool has no preview pane. There is no "Other" entry; to send a phase back with a correction,
answer the question and write what you want in the session.

Every pause between phases asks in the session, whatever your permission settings. Setting
OpenCode's permissions to `allow` approves tools; it does not answer a workflow's questions.

### Dismissing a question

If you dismiss a question, OpenCode ends the turn. The session's rules tell the model to ask the
same question again, once, when you next write. If you dismiss it again, the workflow stops and
says it needs an interactive OpenCode session. The model never takes a default or picks an option
for you, and it ignores the "make reasonable assumptions" text OpenCode puts in a cancellation.

### `opencode run`

`opencode run` has no one to answer: it cancels every question. A workflow started there stops at
its first checkpoint and says it needs an interactive session. Use the TUI for workflows.

A checkpoint is recorded as approved only when a person answered it: the plugin notes after each
question who answered, beside the run's state, and the engine refuses an approval nobody gave.
When the note is missing, resume the run so it asks the checkpoint again.

## Models

Maister runs many agents in a workflow. This section says which model each one uses.

**The session's model, for everything.** With no `opencode` cell set, every agent runs on the model
your session uses: the clerical agents, the task-group implementers, the reviewers and the
specification auditor alike. The tiers `light`, `standard` and `deep` exist on OpenCode too, and
`deep` included, they all resolve to your session's model until you give them a model. Effort is
never sent: OpenCode takes no effort per agent call, so a model's reasoning level is chosen with a
`#variant` in its id, or by the model.

**Choosing models.** The `subagents` block of `.maister/config.yml` has three levels, and each
takes an `opencode` cell, a model id as `opencode models` lists it, `provider/model`, with an
optional `#variant`, or `inherit` for the session's model:

1. a **tier** (`tiers.light`, `tiers.standard`, `tiers.deep`);
2. an **agent** (`agents.<name>`, a `tier`, a `preset`, or a pinned `model`);
3. a **step** (`workflows.<name>.nodes.<step>.agents.<name>`).

A step's setting wins over an agent's, and an agent's over its tier's. `/maister-init` writes the
block for OpenCode commented out; remove the `#` of the lines you want. The planner's tier for each
task group applies as on the other hosts (`task-group-implementer: { choose: by-plan-tier }`); see
[Configuration](configuration.md).

**Worked example: Qwen for the work, Claude for the reviews.** The session runs on a Qwen model.
The reviewers and the specification auditor sit on the `deep` tier, and the hardest task groups
are planned `deep`. Giving the `deep` tier a Claude model moves exactly those:

```yaml
subagents:
  tiers:
    deep: { opencode: anthropic/claude-opus-5.5#high }
```

The three reviewers, the spec auditor and every task group the planner marks `deep` now run on the
Claude model. Everything else, `light` and `standard` included, still runs on Qwen. To put one
agent elsewhere without changing the tier, give it an entry:

```yaml
  agents:
    code-risk-review: { opencode: anthropic/claude-opus-5.5#high }
```

Use the ids your own list shows; `opencode models --standalone` prints them.

**How the choice reaches the agent.** OpenCode's `subagent` tool takes no model per call, so the
plugin registers a hidden copy of each Maister agent for every model your configuration names,
`maister-<agent>--<slug>`, and the engine tells the session which copy to dispatch. `<slug>` is the
model id lowercased, with each run of characters other than a to z and 0 to 9 turned into one `-`.
You never type a copy's name. Copies are read again when a session starts, and after an
engine call when `.maister/config.yml` or a run's state changed.

**A model that is not available.** The freeze of a run checks each configured model against the
list `opencode models --standalone` prints. A model that list does not show gives one warning at the
freeze, and every agent set to it runs on the session's model instead. When the list cannot be
read, the models are used as set.

**Two models, one slug.** Two different models can give the same slug (`a/b-c` and `a/b/c`, say),
and then they would share one hidden copy. What happens when a run starts depends on where the two
are. When both are in the settings the run reads, `.maister/config.yml` with the overlay and the
profile the run uses, the run starts with a warning that names both models: the whole `subagents`
block is ignored, entries that do not clash included, and the agents use the session's model. When
both are inside the handed-in model ladder and the project's settings name no model with that slug,
the run starts with a warning that names both: the ladder is ignored and the project's own settings
apply. The run is refused when a model it would use and a different one from another source give
one slug. Another source is an overlay or profile this run does not use, the handed-in ladder, or a
run that is not finished. The message names both models and where each was set. The ladder counts
even when it was set aside for a clash of its own, so the run is also refused when the project's
settings name one of its two models. When the project's block is ignored, a valid handed-in ladder
still applies, and the agents use the session's model only where the ladder sets none. If that
ladder names one of the two clashing models, the run is refused. The message then names only the
configuration, so change the model the ladder does not name. When the clash is with an unfinished
run's frozen block, that run's model is fixed: change the model in your configuration, or finish
that run. Otherwise change one of the two models. Then start the run again. After a warning, change
one of the two models to get the ignored block or ladder back for the next run.

**OpenCode's own agent types.** The codebase scouts and a project workflow's `Plan` agent are
OpenCode's built-in `explore` and `general` agents, not Maister's. Their model is set in OpenCode's
own configuration, `agent.explore.model` or `agent.general.model`, never in `.maister/config.yml`: a
model set there for one of them is not sent, and the engine prints one note pointing to the setting.

**Cost.** Maister has no knowledge of what your provider charges. A full workflow makes many
requests across many agents, so choose a stronger model for the `deep` tier on purpose, and cap how
many task groups reach it with `budget` as [Configuration](configuration.md#the-block) describes.

## Permissions

Maister adds no permission settings of its own on OpenCode. The engine records each step by running
a `node` command against the run's state, so OpenCode's own permission rules decide whether you are
asked. Maister's subagents cannot ask a question, so a command they need must already be allowed
before they run.

### The destructive-command guard

The plugin refuses a Maister subagent's data-loss commands, so an implementer working in parallel
with others cannot throw away work. It refuses:

- in the POSIX shell: `git stash` (all but `list` and `show`), `git reset --hard`, `git checkout .`,
  `git clean`, `git push --force` and `rm -rf`;
- in PowerShell: `Remove-Item` and its aliases (`rm`, `ri`, `del`, `erase`, `rd`, `rmdir`) with
  recurse and force switches;
- in cmd: `rd` or `rmdir` with `/s`, and `del` or `erase` with `/s` and `/q` or `/f`.

The guard covers every `maister-` agent and its hidden copies, except `maister-test-suite-runner`,
which runs the project's own check commands as the project spells them. The main session and
non-Maister agents are let through, and anything else is left to OpenCode's permissions. A refused
call shows `Destructive command blocked for agent '<agent>'` and the start of the command, and the
agent carries on without it. A call by a Maister subagent whose command the guard cannot read is
refused too.

The PowerShell and cmd forms are there because OpenCode's shell tool may be either on a Windows
machine with no bash. Which shell it uses there is not settled, and the Windows shell was checked
on Linux only: the guard's patterns were run against the forms, not against a Windows shell.

## Differences from Claude Code

- **Commands** are `/maister-<name>`, run from the `/` menu.
- **A dashboard, not a panel.** The run's status is on its browser dashboard.
- **No option previews, and no "Other"** in a question.
- **One level of agents.** The main session starts every agent and waits for its
  `<background-result kind="subagent">` message, every agent of a wave included, before it reads
  the result. Implementation and verification keep their loops in your session, as on Copilot CLI.
- **Every agent on the session's model** until the configuration says otherwise.
- **Web search** depends on your provider; see [Research without web search](#research-without-web-search).
- **Plan mode.** `/maister-quick-plan` and `/maister-quick-bugfix` draft their plan without editing
  anything, then ask you to approve it with the question tool before any change.
- **Browser steps use whatever browser tool your session has.** Maister ships none.
- **`AGENTS.md`, not `CLAUDE.md`.** Instructions written for `CLAUDE.md` go to `AGENTS.md`.
- **Hook scripts that are not carried over.** See [Change list](#change-list).
- **A restart after every build.** OpenCode's service keeps the plugin it first loaded.

## Troubleshooting

**The commands are not in the `/` menu after install or update.** Restart OpenCode and run
`opencode service restart`. The service loads the plugin and keeps the old folder until it is
restarted. If they are still missing, check that the configuration has a `plugins` entry holding the
build folder; a plugin entry that is a path to `plugin.mjs`, or one under the old `plugin` key, is
not what the install script writes.

**There are no log lines from the plugin.** The plugin writes its log lines to OpenCode's log only
when you start OpenCode with `--print-logs`.

**A question was dismissed, and the workflow asks it again, or stops.** That is the rule: see
[Dismissing a question](#dismissing-a-question). A workflow that stops and says it needs an
interactive session was dismissed twice, or ran under `opencode run`. Resume the run from the TUI
with its task folder.

**Research says it gathered without web search.** The session has no `websearch` tool. See
[Research without web search](#research-without-web-search).

**The guard refused a command.** `Destructive command blocked for agent ...` is the guard working
as intended; see [The destructive-command guard](#the-destructive-command-guard). A refusal of a
command you need run, in a project, belongs to the main session: run it yourself.

**A hidden copy is missing after a configuration edit.** The copies are read again when a session
starts, and after an engine call when `.maister/config.yml` or a run's state changed. An edit to a
workflow overlay, or to a ladder file `MAISTER_SUBAGENTS` names, does not count by itself: it takes
effect at the next run's start or the next session. After you edit a handed-in ladder file, start a
new session: a command run outside a workflow, such as a review, reads that file at once and can
name a copy that is not registered yet. Every model named by the configuration, an overlay, the
handed-in ladder or an unfinished run gets a copy. For one that `opencode models` does not list, the
freeze of a run warns and the run's agents set to it use the session's model. The one exception, two
models with one slug, is described under [Models](#models).

**The build refuses the output folder.** The path holds `"`, `$`, a backtick, `%` or `!`, which
double quotes do not protect. Build into a folder whose path holds none of them. The build also
refuses an output path that is the source, inside it or holding it, and a non-empty folder that is
not an OpenCode build.

**A run folder whose path holds whitespace and a cmd-special character.** The engine prints the
commands it asks the session to run, and on OpenCode it double-quotes a path with whitespace. A
path that also holds `"`, `$`, a backtick, `%` or `!` keeps single quotes, because the engine
cannot refuse a project's path, and cmd does not read single quotes. On a Windows machine whose
shell is cmd, move or rename the project folder so its path holds none of them.

**A plugin that does not load, with a message about a path.** OpenCode 2.5.1 drops a plugin entry
that is a file, with "configured plugin path must be a directory". Run the install script again; it
writes the build folder.

## Change list

What the OpenCode build changes from the Claude Code source, part by part. The source is never
edited for OpenCode: everything below happens in the build, the plugin or the engine's printed
output.

### Build rewrites

`platforms/opencode/build.mjs` copies `plugins/maister/` and rewrites the copy:

- **Names.** Frontmatter `name:` of skills, agents and commands, and every `/maister:<name>`,
  `maister:<agent>` and `maister:<skill>` reference, become `maister-<name>`. A form naming nothing
  the build ships stops it.
- **Tools.** `AskUserQuestion` becomes the question tool, the Skill tool the `skill` tool, the Task
  tool the `subagent` tool, Bash the `shell` tool, `WebSearch` and `WebFetch` `websearch` and
  `webfetch`. The `Explore` agent type becomes `explore` where the text names the agent type; the
  English verb is left alone.
- **Waiting.** Each background instruction and the delegation rule say to wait for the agent's
  completion message before reading its output.
- **Plan mode.** The plan-mode lines of `quick-plan` and `quick-bugfix` say to draft the plan without
  editing anything, then ask approval with the question tool.
- **Instructions file.** `CLAUDE.md` becomes `AGENTS.md`.
- **Host variables.** The plugin-root variable becomes the build's final absolute path; the session
  id in the references is `MAISTER_SESSION_ID`; the user's configuration home is OpenCode's. Any
  other `CLAUDE_*` name in markdown stops the build.
- **Passages.** `platforms/opencode/passages.json` lists every passage the rewrites touch by file
  and anchor: the picker passages that describe previews and "Other", a few host-specific
  paragraphs and the lines that keep a definition's own spelling (`Explore`, `general-purpose`,
  `Plan`). A passage in the source that is not listed, a listed one that is gone, or a line whose
  anchor no longer matches stops the build.
- **Host lists and one refusal.** The `--host` lists of `write-state` and `dispatch-model` name
  `opencode` too, and the table of refused writes gains a row for `state-opencode-copy-clash`, which
  only OpenCode raises, with its count raised to match.
- **Reminder path.** The compaction reminder's path is written with forward slashes on every system.
- **Also.** The build strips carriage returns from markdown before it matches, so a Windows checkout
  builds the same, and a refused unknown construct leaves the earlier build intact.

### Registration

The build writes a `package.json` whose `./server` export is `plugin.mjs`, which is how OpenCode
finds the plugin in the folder the install script names, and `registry.json`, listing every skill,
agent and command. The plugin registers them at start: each skill and agent as `maister-<name>`,
the six internal skills described as internal, every agent as a subagent that is denied the
`subagent` and `question` tools, and the commands. It adds a hidden copy of each agent for each
model the configuration names, and appends an agent's preloaded skill to its instructions. Where
another source holds the id of a skill, agent or command, OpenCode's own resolution applies and the
plugin logs it.

### Plugin jobs

`plugin.mjs` and `jobs.mjs` are the plugin. Every job fails open, except the guard, which refuses
what it cannot judge.

- **The guard.** See [The destructive-command guard](#the-destructive-command-guard).
- **The session's rules.** The rules Claude Code's session-start hook gives are pushed into the
  instructions of every main session, in every request, so they are there again after a compaction;
  subagent sessions get none. After a compaction the plugin adds the compaction reminder once and
  clears the session's conventions marker. A short OpenCode paragraph follows the rules: the wait
  rule, the dismissal rule and the quoting sentence.
- **The shell's environment.** `MAISTER_SESSION_ID` is set in every shell the session starts, which
  is where the engine reads the session from, and `MAISTER_OPENCODE_BIN` names OpenCode's own
  executable.
- **Questions.** The plugin puts the call the engine printed in place of the one the session
  retyped, once and only while fresh, and notes who answered each question, a dismissal included.
- **Commands.** Each registered command reads its generated file and sends it to the session, with
  your arguments as a block of their own.

### Engine host sites

Every host-aware script learns its host from `SHIPPED_HOST`, which the build sets to `opencode`.
Every host list and map gained an `opencode` answer, and a missing one fails loudly. On OpenCode
a run is frozen with inline delegation at depth 1; a dispatch names the prefixed agent, a copy's id,
`explore` or `general`; questions are printed in the `opencode` profile (no preview, `multiple`, no
Other); a Maister agent's model is a hidden copy and no effort is sent; scripts find the plugin from
their own location and the project from the session; the 2.x refusal and the too-old-Node line
name OpenCode; and a project's agents and skills are also searched in `.opencode/`.

### Path quoting

On OpenCode a path is written bare, or in double quotes as one token when it holds whitespace. The
build writes it so in the shipped commands, the two rewritten reminder scripts and `registry.json`,
and the engine's printers do the same at run time. Claude Code and Copilot keep today's single-quote
form, byte for byte. A `rules:` pointer a session copies into `reference --at` keeps single quotes
on every host. The build refuses an output path holding `"`, `$`, a backtick, `%` or `!`.

### Dropped files

Not carried over to the build:

- `hooks.json`, since the plugin registers what the hooks did;
- `display.mjs`, the Claude Code mod's panel, which OpenCode has no place for, so the dashboard
  shows a run's status instead;
- `edition-check.mjs`, which has no use on OpenCode; the install's replacing an earlier OpenCode
  Maister is what keeps two copies from loading;
- `types/`, `tsconfig.json` and the source `interface.json`; the build writes its own
  `interface.json`.

The other hook scripts ship, because the plugin imports their exported functions, and none of them
starts a process.
