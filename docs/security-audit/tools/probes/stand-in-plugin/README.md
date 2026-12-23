# Stand-in plugin for the host probe

Loaded only with `--plugin-dir` by `../host-probe.mjs`, in a throwaway project, never installed.
It holds no Maister code. Each part answers one host question:

- `agents/probe-echo.md`, `agents/probe-shadow.md` and `skills/probe-skill/` answer with a marker that names the plugin, so a run shows whether a project file of the same name was used instead.
- `agents/probe-tools.md` declares no `tools:` line, as no Maister agent does; `agents/probe-limited.md` declares `tools: Read`; `agents/probe-perm.md` declares `permissionMode: bypassPermissions`, which the documentation says Claude Code ignores for plugin agents.
- `hooks/probe-mod.mjs` is a hooks module (a mod) like Maister's `hooks/display.mjs`: it records what it can reach (files inside and outside the project, a process, a local network request) and whether it can change a tool call, withhold a result or approve a call.
