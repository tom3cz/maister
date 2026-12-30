# Maister 3.x on OpenCode

Maister adds structured, standards-aware workflows to OpenCode: specifications, plans,
implementation, verification and the commands that start them. This folder is the whole plugin,
converted from a released Maister for OpenCode V2.

## Install

You need OpenCode V2 and Node.js 20 or newer on the `PATH`. Copy this folder, under its name
`maister3`, into the `plugins` folder of OpenCode's configuration, `~/.config/opencode/plugins/`.
OpenCode loads it from there, so its configuration file needs no entry. Then restart OpenCode and
run `opencode service restart`, so the background service loads the plugin.

To update, replace the folder and restart the same way. To remove, delete the folder and restart.
Nothing outside this folder is written when it is installed.

## Start

Type `/maister3-init` from the `/` menu of an OpenCode session to set up a project, then
`/maister3-development` with a task to start a workflow. Every command, skill and agent is named
`maister3-<name>`. Start workflows from the terminal interface: `opencode run` cancels every
question, so a workflow stops at its first checkpoint there.

Everything Maister keeps for a project is under `.maister/`: its documents, its settings in
`config.yml` and one folder for each task.

## Leaving a checkpoint

Every checkpoint offers "Pause here". It records no answer and leaves the run open:
`/maister3-run <task folder>` asks the same question again, in this session or a new one. "Stop here"
ends the run, and a stopped run cannot be resumed.

## Beside another Maister

This version keeps to its own names and its own project folder, so a Maister 2.x converted for
OpenCode can be installed beside it. A task is continued by the version that started it.

## Models

Every agent runs on your session's model until a model is set for a tier, an agent or a step, as
`provider/model` with an optional `#variant`. `models.yml` in this folder sets models for everyone
who installs it, and ships with nothing set. A project sets its own in `.maister/config.yml`, under
`subagents:`, which wins; `/maister3-init` writes that block commented out.
