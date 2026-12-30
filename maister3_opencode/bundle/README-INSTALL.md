# Install Maister 3.x in OpenCode V2

This bundle holds:

| File | What it is |
|---|---|
| `plugins/maister3/` | the whole plugin |
| `install-maister3.sh` | copies the plugin on Linux and macOS |
| `Install-Maister3.ps1` | copies the plugin on Windows |
| `VALIDATION-REPORT.md` | the source it was made from and what was checked |

You need OpenCode V2 and Node.js 20 or newer on the `PATH`. The bundle was made for OpenCode 2.5.1;
other versions are not checked.

## Install by copying

Copy the folder `plugins/maister3/`, under its name `maister3`, into OpenCode's plugins folder:
`~/.config/opencode/plugins/`, or `$XDG_CONFIG_HOME/opencode/plugins/` when that variable is set.
OpenCode loads it from there, so `opencode.json` needs no entry and your `AGENTS.md` is not touched.
The folder may be linked instead of copied, and may be read-only: nothing is written into it.

## Install with a script

The scripts do nothing a plain copy would miss. Run them from the unpacked bundle.

- Linux and macOS: `bash install-maister3.sh`
- Windows: `./Install-Maister3.ps1`

An installed copy is first moved to `~/.opencode-maister3-backup-<date>`, outside the plugins folder,
where OpenCode would load it. `bash install-maister3.sh --remove` (`./Install-Maister3.ps1 -Remove`)
moves the installed folder there and installs nothing. To go back to an earlier copy, move the
`maister3` folder of its backup into the plugins folder again.

## Restart

Close OpenCode, run `opencode service restart`, then start OpenCode. Without the restart the
background service keeps the plugin it had loaded. Do the same after an update or a removal.

Then type `/maister3-init` in a project, and `/maister3-development` with a task to start a workflow.
Start workflows from the terminal interface: `opencode run` cancels every question, so a workflow
stops at its first checkpoint there.

Every checkpoint offers "Pause here": it records no answer, and `/maister3-run <task folder>` asks the
same question again. "Stop here" ends the run for good.

## Beside Maister 2.x

Maister 3.x and a Maister 2.x converted for OpenCode can be installed side by side. 3.x names
everything `maister3-` and keeps a project's documents, settings and tasks under `.maister3/`; 2.x
uses `maister-` and `.maister/`. A task is continued by the version that started it, and nothing is
moved between the two folders.

- Update Maister 2.x to the corrected 2.2.6 bundle. An older 2.2.6 plugin cannot tell which version a
  session uses, so its rules reach 3.x sessions too and its guard judges OpenCode's `general` and
  `explore` agents there. 3.x cannot switch another plugin off: it says so once and tells the model to
  ignore the 2.x texts.
- A project used with Maister 3.1 in Claude Code and with 3.x in OpenCode has two sets of
  documentation and standards: Claude Code keeps `.maister/`, OpenCode uses `.maister3/`.

## Models

Every agent runs on your session's model until a model is set. A model is written `provider/model` as
`opencode models` lists it, with an optional `#variant`; quote a value that has one.

- For everyone who installs a bundle: `plugins/maister3/models.yml`. It ships with nothing set.
- For one project: the `subagents:` block of `.maister3/config.yml`, which `/maister3-init` writes
  commented out. What a project sets wins, cell by cell.

A new conversion or install replaces `models.yml`. Keep your own copy in your repository and give it
to the conversion script, which checks it and puts it in the bundle:

```bash
python3 convert_maister3_to_opencode_v2.py <maister-3.1-folder-or-zip> --models my-models.yml
```

An example with Qwen models. Check the ids in `opencode models` first:

```yaml
subagents:
  tiers:
    light:    { opencode: qwen/qwen3-coder-flash }
    standard: { opencode: qwen/qwen3-coder-plus }
    deep:     { opencode: "qwen/qwen3-max#high" }
  agents:
    gap-analyzer: { tier: deep }
```

Agents that have a tier on OpenCode:

| Tier | Agents |
|---|---|
| `light` | `project-analyzer`, `task-classifier`, `test-suite-runner`, `html-companion-writer`, `question-reader` |
| `standard` | `task-group-implementer`, when the plan gives its group no tier |
| `deep` | `spec-conformance-review`, `code-risk-review`, `simplicity-review`, `spec-auditor` |

`task-group-implementer` runs on the tier the plan gives its group. The fixes it makes during
verification use the session's model, as does every other agent unless `agents` or `default` names a
model for it. A run keeps the settings it started with. A model OpenCode does not list gives one
warning, and the session's model is used.

### OpenCode's own `explore` and `general` agents

These two agents belong to OpenCode. A Maister tier does not reach them: they use the session's model,
unless OpenCode's configuration (`opencode.json`) sets one:

```json
{
  "agents": {
    "explore": { "model": "provider/model" },
    "general": { "model": "provider/model" }
  }
}
```

A warning from a run that calls this setting `agent.explore.model` means the same thing, in the
spelling of OpenCode V1.

## Limits

- **Install path, `cmd` on Windows:** when it holds `"`, `$`, a backtick, `%` or `!`, the scripts of
  3.x do not start.
- **Install path, PowerShell:** when it holds an apostrophe together with `"`, `$`, a backtick, `%` or
  `!`, the scripts of 3.x do not start.
- **Install path with `$` or a backtick:** a `rules:` pointer that a session copies into `--at="..."`
  is changed by the shell, so that rule is not found. The relative form (`references/...`) works.
- **Model names:** every model is offered as an agent copy named after it. A project's model whose
  copy name equals that of a bundle model it overrides (for example `gpt-5.1` and `gpt-5-1`) refuses
  the run.
- **Long test runs** move to the background after about two minutes, and the run then depends on
  OpenCode's completion message. 3.x does not push a run on when a turn breaks off.
- **After an OpenCode restart** a session whose messages show no Maister use gets only a short pointer
  until its next Maister call.
- **Seen so far:** one development workflow ran to its end, on OpenCode 2.5.1 with Claude Haiku and a
  small sample project. Its steps for bugs, mockups and browser checks did not apply and were skipped.
- **Not yet seen:** those steps, a complete run of any other workflow, and other models such as Qwen,
  so a step may fail in a way nobody has met. Windows is the least covered: nothing has been run there.
- **A newer Maister release** may make the conversion script stop, naming the file and the place its
  changes no longer fit.

## Check an install on Windows by hand

1. Run `./Install-Maister3.ps1`, then `opencode service restart`.
2. Start OpenCode in a test project and type `/`: the `maister3-` commands are listed.
3. Run `/maister3-init`. It finishes and writes `.maister3/` without a "script not found" or quoting
   error from the shell.
4. Run `/maister3-development` with a small task. At the first checkpoint choose "Pause here", then
   run `/maister3-run <task folder>`: the same question is asked.
5. Run `./Install-Maister3.ps1` again: the earlier copy is moved to a backup in your home folder.
6. Run `./Install-Maister3.ps1 -Remove` twice: the first moves the folder to a backup, the second says
   there is nothing to remove.
