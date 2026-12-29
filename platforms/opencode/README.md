# Maister on OpenCode

Maister adds structured, standards-aware workflows to OpenCode: specifications, plans,
implementation, verification and the commands that start them. This folder is a build of the
Maister plugin for OpenCode V2.

## Install

You need OpenCode V2 and Node.js 20 or newer. In this folder, run the install script the build
printed as its last line:

    node install.mjs

It registers this folder as one plugin entry in OpenCode's global configuration, replacing an
earlier Maister entry in place; running it twice changes nothing. It touches nothing else, and
never `~/.claude` or any project. Then restart OpenCode and run `opencode service restart`, so
the background service loads the plugin.

## Update

Build the newer version into the same folder, run `node install.mjs update`, then restart
OpenCode and run `opencode service restart`. The service keeps watching the folder it first
loaded, so the restart is needed after every rebuild.

## Remove

Run `node install.mjs remove`, then restart OpenCode and run `opencode service restart`.
`opencode plugin remove <this folder>` does the same for the entry the install script wrote.
An entry whose folder is gone is left in place and printed, to delete by hand.

## Start

Type `/maister-init` from the `/` menu of an OpenCode session to set up a project, then
`/maister-development` with a task to start a workflow. Every Maister command, skill and agent is
named `maister-<name>`. Start workflows from the terminal interface: `opencode run` cancels every
question, so a workflow stops at its first checkpoint there.

Every agent runs on your session's model until `.maister/config.yml` sets an `opencode` model
(`provider/model`, with an optional `#variant`) for a tier, an agent or a step; `/maister-init`
writes that block commented out.

## Documentation

The Maister guide for OpenCode, with every command, the model settings, troubleshooting and the
list of what the build changes, is kept with the plugin's source on GitHub, in its OpenCode page:
https://github.com/SkillPanel/maister
