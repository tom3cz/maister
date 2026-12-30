# Origin of the changes

`convert_maister3_to_opencode_v2.py` turns a released Maister 3.1 into a bundle for OpenCode V2. This folder holds what it adds. The script copies the source, applies the changes and runs the generator on the result.

| Part | What it is | Edited |
|---|---|---|
| `changes/` | The changes to Maister's own files | through `tests/opencode_v3_changes.py` only |
| `platform/` | Whole files: the generator, the bundle check, the stand-in and the OpenCode plugin | through a working copy, or directly |
| `bundle/` | The install scripts and the guide | directly |

## Changes

`changes/` holds one git diff per changed source file, from the released Maister 3.1.0 to the final text, at the source file's own path below `plugins/maister/`. A diff applies where its context and removed lines are found whole, also when they moved. When one no longer fits, the script stops and names the diff and the change in it.

They began as the OpenCode port, the changes between two commits of the Maister repository, and were then changed further for the `maister3-` conversion:

| | Commit | What it is |
|---|---|---|
| from | `2e432e77bc85e6f4522e2b78f734e7ae1c4ff2e9` | Maister 3.1.0, on `master` |
| to | `84ccfc1c42bb6e6c483a60f35cae9f407f77fa67` | the OpenCode port, on branch `opencode-v2-port` |

The port also changed `interface.json`. That is left out: the source generates it with its own tools, and the bundle does not ship it.

Each changed file, and why. Paths start from the plugin folder.

| File | Why |
|---|---|
| `lib/host-env.mjs` | New. What each host hands the scripts through the environment, how a path is quoted in a printed command, and OpenCode's folders. It holds the prefix `maister3-` as `OPENCODE_PREFIX`, its one place, and the project folder as `PROJECT_DIR`. The plugin's own folder is filled in memory: `quotedPath` for OpenCode's shells, `fillPluginRoot` and `pluginRootLine` |
| `lib/host.mjs` | A comment only: the OpenCode build rewrites the host line too |
| `lib/maister2.mjs` | New. Every name of the other Maister, and `refusedFolder`, which tells a task folder under `.maister/` and gives the message that refuses it. Every script that writes at a path it is given asks it first |
| `lib/standards-shapes.mjs` | A comment only: the verbs of `candidates.mjs` share one refusal, of a task folder under `.maister/` |
| `lib/stdin.mjs` | `isMainModule`, so a hook script reads its input only when Node was started on it, and the OpenCode plugin can import its functions |
| `hooks/block-destructive-commands.mjs` | The judgement is a function the OpenCode plugin calls; there it judges Maister's own agents only, and the PowerShell and cmd forms too. Agent names are read with `OPENCODE_PREFIX`; comments name the prefix and not its value |
| `hooks/hand-over-question.mjs` | The hand-over is a function the OpenCode plugin calls, for the calls of OpenCode's question tool too. The engine's question is handed over from the run that asked it, by the rule `askedRun` of `record-question-outcome.mjs` |
| `hooks/post-compact-reminder.mjs` | The reminder is a function the OpenCode plugin calls. It quotes the engine's path as `quotedPath` does |
| `hooks/record-question-outcome.mjs` | The answers of OpenCode's question tool are recorded, those of a question set in several calls as one note. An answer goes to the run that asked the question, by one rule (`askedRun`), and never to the state written last; finished runs are left out. It takes a list of projects, whose runs are judged together, and `projectRoot` is exported for `jobs.mjs` |
| `hooks/skill-invocation-reminder.mjs` | The session rules are a function the OpenCode plugin calls. They name the plugin's folder by the explaining line and quote its path as `quotedPath` does |
| `skills/docs-manager/SKILL.md`, `skills/docs-manager/references/claude-md-template.md` | 3.x has its own two headings in `AGENTS.md` and knows its section by the path `.maister3/docs/INDEX.md`, so it never replaces the other version's section |
| `skills/docs-manager/scripts/standards.mjs` | A task folder under `.maister/` is refused for `--root` and `--out` of the two verbs that write, `copy` and `edits` |
| `skills/init/SKILL.md` | Init names the `AGENTS.md` section by its path. Its `subagents` block sets nothing, so the prose no longer calls it the built-in values, adds no `Explore` line by project size, and its update path proposes no value of the block |
| `skills/mockup-studio/references/turn-contract.md` | The viewer's ports, and a row for the refusal of a task folder under `.maister/` in the table of refusals |
| `skills/mockup-studio/references/visual-companion.md` | The viewer's ports |
| `skills/mockup-studio/scripts/frames.mjs` | A task folder under `.maister/` is refused for `--version-dir` |
| `skills/mockup-studio/scripts/turn.mjs` | A refusal names the studio's command as the host's session types it, on OpenCode with the prefix; a task folder under `.maister/` is refused for `--task-path`, `--record` and `--pack` |
| `skills/mockup-studio/server/index.mjs` | The viewer's ports are 3857 to 3860, so it never meets the viewer of 2.x on 3847 to 3850; a task folder under `.maister/` is refused for `--root`, in `start` and `stop` |
| `skills/standards-update/SKILL.md` | Names the `AGENTS.md` section by its path |
| `skills/standards-update/scripts/candidates.mjs` | A task folder under `.maister/` is refused for `--run`, `--tasks` and `--out`, in every verb |
| `skills/workflow-engine/references/gates.md` | What choosing "Pause here" means, and `pause-here` as a reserved id |
| `skills/workflow-engine/references/grammar.md` | `more-details` and `pause-here` are reserved option ids |
| `skills/workflow-engine/references/sub-runs.md` | A `waiting:` line of a terminal driver is followed by the inner run's next step |
| `skills/workflow-engine/references/verbs.md` | The `import` row says that a folder with a cycle of links is not copied. A `waiting:` line of a terminal driver is followed by the inner run's next step |
| `skills/workflow-engine/references/writing-state.md` | The two refusals of an answer cover "Pause here", a dismissed question and the `resume-check` step |
| `skills/workflow-engine/scripts/lib/area-brief.mjs` | The `opencode` picker's call for a decision area |
| `skills/workflow-engine/scripts/lib/ask-record.mjs` | The record of a question on OpenCode, which may be several calls, the line printed above it, and which hosts leave a note of who answered |
| `skills/workflow-engine/scripts/lib/brief.mjs` | The host a run was frozen on may be OpenCode; the words each host's session knows its dispatch tools by |
| `skills/workflow-engine/scripts/lib/checkpoint.mjs` | The `opencode` picker and its call, and what each answer means. Every checkpoint on OpenCode offers "Pause here"; a stop option says it is final |
| `skills/workflow-engine/scripts/lib/context-import.mjs` | A copy follows the links below its source itself. A cycle of links, a link into the destination and a link to nothing are refused before anything is copied |
| `skills/workflow-engine/scripts/lib/decision-areas.mjs` | The `opencode` picker for a decision area, with the write-up in the question because the tool shows no preview, and what each answer means |
| `skills/workflow-engine/scripts/lib/dispatch-model.mjs` | On OpenCode it names the agent to dispatch, not a model. Comments name the prefix and the bundle's `models.yml` |
| `skills/workflow-engine/scripts/lib/display-files.mjs` | The session's id is read from the variable the host names |
| `skills/workflow-engine/scripts/lib/gate-brief.mjs` | The `opencode` picker for a gate and for a question set. Passes the task folder the run is resumed by, the outer run's for a run inside a run |
| `skills/workflow-engine/scripts/lib/git-tree.mjs` | Both versions' project folders are left out of what a run changed |
| `skills/workflow-engine/scripts/lib/graph.mjs` | OpenCode is a host; its folders are searched for a project's and a person's own skills and agents. `pause-here` is a reserved option id, refused in a definition |
| `skills/workflow-engine/scripts/lib/interface-shapes.mjs` | The names for the models OpenCode does not list and for the two variables the model list is read by |
| `skills/workflow-engine/scripts/lib/items.mjs` | OpenCode's name as a host |
| `skills/workflow-engine/scripts/lib/node-brief.mjs` | A step's text names OpenCode's tools, agents and question calls. Names are built with `OPENCODE_PREFIX`; the guide section and the convention rows it prints have the plugin's folder filled in |
| `skills/workflow-engine/scripts/lib/question-set.mjs` | A question set as calls of OpenCode's question tool, at most four questions each, and what each label answers |
| `skills/workflow-engine/scripts/lib/reference.mjs` | Fills the plugin's folder into the printed reference, after its length is measured |
| `skills/workflow-engine/scripts/lib/resume-check.mjs` | The refusals of a 2.x task and of an old Node.js differ by host, and paths are quoted for the host's shell. A task folder under `.maister/` is refused |
| `skills/workflow-engine/scripts/lib/review-brief.mjs` | Both versions' project folders are left out of the files a review lists |
| `skills/workflow-engine/scripts/lib/run-context.mjs` | OpenCode's agent names are read, the standards index is always listed there, and paths are quoted for the host's shell. Comments name the prefix and not its value |
| `skills/workflow-engine/scripts/lib/runner.mjs` | A run frozen on OpenCode keeps its runners in the main session; the host's process is read from the variable the host names |
| `skills/workflow-engine/scripts/lib/state.mjs` | The freeze on OpenCode keeps runners in the main session and checks the named models; an answer there counts only with a person's note. Refuses `pause-here` as an answer and every other answer until the question is asked again; names the `resume-check` step on OpenCode when an answer is not proven |
| `skills/workflow-engine/scripts/lib/subagents.mjs` | The `opencode` models of the tiers, the hidden copy of an agent for each model, and the check against OpenCode's model list. Names are built with `OPENCODE_PREFIX`. The bundle's `models.yml` is a layer between the project and the shipped table, and `checkModelsFile` judges such a file |
| `skills/workflow-engine/scripts/lib/subrun-handoff.mjs` | A resume of a run that waits on an inner run goes on inside it |
| `skills/workflow-engine/scripts/workflow.mjs` | `opencode` as a host and as a picker, and the calls it prints. A task folder under `.maister/` is refused, once, before any verb that names a run's folder or a file in one, the `--out` of `diagram` included; prints how a run broken off inside a step of an inner run goes on |

### Changing one

`python3 tests/opencode_v3_changes.py open <dir>` makes a working copy, and `save <dir> <path>...` writes the named files back as diffs. The text at the top of that script describes both. A diff never names the project folder `.maister3`: it writes `.maister` like the source, and the generator renames it once, at the end.

### Repairing one for a newer release

1. Name the release, a folder or a ZIP, in `MAISTER31_SOURCE` and run `open`. The changes that fit are in the copy. The others are listed, and `unfit/<source path>.diff` in the copy holds their text and the reason.
2. Make each of those changes in `plugin/` by hand, or drop it, and delete its file in `unfit/`. Until then `save` refuses that source file.
3. Run `save` for those files. The script then converts that release.

A repaired diff is made against the newer release and may no longer fit 3.1.0. When that release is the one to convert from now on, raise `BASE_VERSION` in the script, and give the tests that release.

## Adapted platform files

Taken from `platforms/opencode/` at the port's commit `84ccfc1`, unless a row says otherwise.

| File | What was changed, and why |
|---|---|
| `build.mjs` | Takes `--source` and `--out`, because it runs on the script's working copy. The plugin's own folder is written as `<plugin root>` and `registry.json` holds relative paths, so a bundle can be copied anywhere. The prefix comes from `lib/host-env.mjs`. Every command's text starts with its marker line. The path quoting rules of the shipped texts match `quotedPath`, and the sentence rewrite of init's `Explore` line is gone with that line. A last pass turns `.maister` into `.maister3` |
| `bundle-check.mjs` | From `tests/opencode-lint.mjs`. Looks for the names of the other Maister, for paths of the converting machine, for a spelling of the plugin's folder that nothing fills and for a path under it that is not in the bundle; what may stay is a named entry with its reason |
| `plugin.mjs` | Id `maister3`, log lines `maister3:`, and the further events that tell which Maister a session uses. The header keeps the facts about OpenCode and lost the paths of the machine they were found on |
| `jobs.mjs` | The prefix comes from `lib/host-env.mjs`, the paths of `registry.json` start from the plugin's folder and `<plugin root>` is filled in every text. The bundle's `models.yml` is watched. A session gets the full rules and jobs only when it uses 3.x, and an uncorrected 2.x plugin beside it is noticed. The session rules tell what "Pause here" means |
| `passages.json` | Its comment names the generator beside it; the terminal-mode passage of `gates.md` covers "Pause here" |
| `init-subagents.yml` | Every entry is commented out, so a freshly initialised project does not hide the bundle's `models.yml` |
| `README.md` | Written anew: installing is copying the folder |
| `models.yml` | New. An explanation and a commented example; nothing is set |
| `stand-in.mjs` | New, not shipped. The stand-in for OpenCode the script registers a copy of the finished plugin against |

## Bundle files

`bundle/` holds what lies beside `plugins/` in the bundle, written for this conversion and copied as it is: `install-maister3.sh`, `Install-Maister3.ps1` and `README-INSTALL.md`. The script writes `VALIDATION-REPORT.md` itself. The generator's passes do not read these files, so they name `.maister3` themselves.

Left behind:

- `install.mjs`: the bundle is copied into OpenCode's `plugins` folder and needs no entry in its configuration.
- The step that ran `tools/interface.mjs`, and the options `--baseline` and `--require-baseline`: the bundle ships no `interface.json`.
- The staging folder and the swap: the script builds in its own working folder and writes the target last.
- The check for characters in the output path, and the quoting of that path: no output path is written into the bundle.
- In the check, the comparison with the Makefile's sentences and the search for citations of the repository's `docs/`: the source is only the plugin folder. The three sentences are recognised by how they begin.
