// OpenCode plugin entry for Maister 3.x. This header records how OpenCode 2.5.1 was seen to behave;
// the entry below it and `jobs.mjs` are built on that. Evidence: [run] = seen in a live probe (a
// throwaway plugin logging every payload, in a scratch project, isolated XDG folders, free
// `opencode/*` models); [src] = read from the JS module graph embedded in the 2.5.1 binary;
// [unsettled] = could not be settled, with what was tried.
//
// VERSION
// - `~/.opencode/bin/opencode --version` prints `opencode v2.5.1` [run]. It is a Bun
//   single-file build (Bun 1.4.4, `process.versions.node` 26.3.0) [run]. Never call a bare
//   `opencode`: the folder is not on the PATH of non-interactive shells; use MAISTER_OPENCODE_BIN
//   or the absolute path.
//
// MODULE SHAPE AND IMPORT
// - `import { Plugin } from '@opencode/plugin'` resolves with no node_modules anywhere near the
//   plugin: the binary serves `@opencode/plugin` (and `@opencode/plugin/*`) as virtual modules [run].
//   `Plugin.define(def)` returns `def` unchanged [src].
// - The module must `export default` an object `{ id, setup(ctx) }` ("Plugin must export a default
//   definition with an id and an effect or setup function") [src]. `setup` may be async and may
//   return a dispose function. Two plugins with one `id` fail as "Duplicate plugin ID" [src].
// - `ctx` keys [run]: app, location, options, agent, aisdk, command, credential, event, experimental,
//   generate, model, provider, integration, mcp, permission, plugin, reference, rpc, skill, storage,
//   tool, vcs, websearch, worktree, session, shell. `ctx.location.directory` is the folder
//   the session was opened in, which may lie below the project's: a session opened in `packages/web`
//   gets that folder there, and the repository only in `ctx.location.project` [run].
//   `process.cwd()` is neither (in the background service it is the user's home) [run].
// - Relative imports (`./helper.mjs`) load, and are re-read on a reload [run].
//
// WHERE A PLUGIN IS LOADED FROM
// - A folder below `plugins/` of a configuration folder, with a `package.json` that has `name` and
//   `exports`, is loaded with no entry in any configuration file [run]. This is how the bundle is
//   installed: its `plugins/maister3/` is copied to `~/.config/opencode/plugins/`, or to
//   `.opencode/plugins/` of one project. The rest of this section is about entries.
// - The configuration key is `plugins`. The loader also reads the old `plugin` key (debug config
//   shows it as `plugins`), but `opencode plugin remove` only sees entries under `plugins`
//   (an entry under `plugin` is "not configured") and `opencode plugin add` writes `plugins` [run].
// - An entry that is an absolute path to a FILE (`<dir>/plugin.mjs`) is dropped with the warning
//   "configured plugin path must be a directory" [run]. Accepted for a local build: the absolute
//   DIRECTORY `<dir>` [run]; a `file://` URL or a `./`/`../` path relative to the configuration file
//   is converted to the same absolute path [src].
// - A directory entry is resolved through its `package.json`: with `name` and `exports`, the entry
//   is `<name>/server` resolved from the directory (package self-reference); without them OpenCode
//   tries `<dir>/server` then `<dir>/index` [src]. A directory holding only `plugin.mjs` is skipped
//   silently [run]. Proven spelling [run]:
//     <dir>/package.json  {"name": "...", "version": "...", "type": "module",
//                          "exports": {"./server": "./plugin.mjs"}}
//     global configuration  { "plugins": ["<absolute <dir>>"] }
// - Every directory in the global configuration's list is also watched for changes [run].
// - `opencode plugin add` still takes only an npm registry or Git package specifier: a local
//   directory and a `file://` URL are both refused with "Plugin target must be an npm registry
//   package or Git package specifier" [run].
// - `opencode plugin remove <absolute <dir>>` removes a local directory entry under `plugins`,
//   keeping comments, writing through `<file>.tmp` and a rename [run]. It does not see one under
//   the old `plugin` key [run].
// - The CLI's plugin commands pick the global configuration file in this order: `opencode.json`,
//   `opencode.jsonc`, `.opencode/opencode.json`, `.opencode/opencode.jsonc`, else `opencode.json`
//   [src].
//
// CONFIGURATION PATH
// - `opencode debug paths` prints aligned `name  value` lines: home, data, cache, config, state,
//   tmp, bin, log, repos, db. The configuration folder is the `config` line, by default
//   `~/.config/opencode`; with XDG_CONFIG_HOME set it is `$XDG_CONFIG_HOME/opencode` [run].
// - `opencode debug config` also lists `~/.opencode` (the install folder) as a configuration
//   directory, beside the XDG one and a project's `.opencode/` [run].
//
// REGISTRATION (ctx.<kind>.transform(draft => ...), each returns a promise of {dispose}) [run]
// - Skills: draft keys list, get, add, update, remove. `draft.add({ id, name, description,
//   autoinvoke, path, content })` (Skill.Info [src]). Registered skills appear in `skill.list` with
//   `autoinvoke: true`. A skill whose body says to load another one "by its name" loads it: the
//   `skill` tool's input is `{ id: "<skill id>" }`, and its result wraps the body in
//   `<skill_content name="...">` with "Base directory for this skill: <dirname of path>" [run]. The
//   "Internal to Maister — ..." description (with the em dash) is stored and listed as given [run].
// - Agents: draft keys list, get, default, update, remove; there is NO `add`. `draft.update(id, fn)`
//   creates an absent agent with defaults (mode "primary", hidden false, allow-all permissions plus
//   `read *.env` ask) and hands it to `fn` to edit in place [run]. Agent.Info fields [src]: id, name,
//   model {providerID, id, variant?}, request, system, instructions, description,
//   mode ("subagent" | "primary" | "all"), hidden, color, steps, permissions [{action, resource,
//   effect: "allow"|"deny"|"ask"}]. Set `mode = "subagent"` and push
//   `{action: "subagent", resource: "*", effect: "deny"}`: that agent then has no `subagent` tool at
//   all [run]. An agent made this way KEEPS the `question` tool; the built-in `general` denies
//   `question` (`{action: "question", resource: "*", effect: "deny"}`) [run].
// - Commands: draft keys `add` only. `draft.add({ name, description, execute(c) })` registers code,
//   not a template; `c` is `{ sessionID, prompt: { text }, delivery }` (delivery "steer" from the
//   API) [run]. The way built-ins forward: `ctx.session.prompt({ ...c.prompt, sessionID: c.sessionID,
//   text, delivery: c.delivery })` [src, run]. A registered command appears in `command.list`, the
//   list the `/` menu shows [run]; the API's `session.command {name, text}` runs it [run].
//   `opencode run '/name args'` does NOT run a command: the text goes to the model as a message [run].
// - Project folders [run]: `.opencode/agent/` and `.opencode/agents/` are both read
//   (`{agent,agents}/**/*.md`, plus `{mode,modes}/*.md` as primary agents [src]);
//   `.opencode/skill/` and `.opencode/skills/` are both read (`<name>/SKILL.md`); commands from
//   `{command,commands}/**/*.md`; plugins from `{plugin,plugins}/` (only `.js`/`.ts` files or folders
//   [src]). The same names apply under the user folder `$XDG_CONFIG_HOME/opencode`
//   (`~/.config/opencode`) and `~/.opencode` [src]. OpenCode also reads `~/.claude/skills` and
//   `.agents/skills` [run, src]. A SKILL.md may set `metadata["opencode/autoinvoke"]` or
//   `disable-model-invocation` [src].
// - Load timing: the plugin's `setup` runs asynchronously a few seconds after a location (project
//   directory) boots; an API call made sooner lists none of its records [run].
//
// AGENTS, MODELS AND THE SUBAGENT TOOL
// - An agent registered with `model: {providerID, id, variant}` runs on that model: a hidden copy on
//   `opencode/deepseek-v4.1-flash-free` ran while its parent ran on `opencode/big-pickle`; one set
//   to `variant: "high"` failed with "provider.no-route: Variant unavailable for
//   opencode/big-pickle: high", so the record's own `variant` field is what is applied [run].
//   (Configuration files spell it `model: provider/model#variant` or `model` + `variant` [src].)
// - `hidden: true` keeps the copy out of the subagent tool's "Available subagents" list (only
//   non-primary, non-hidden, not-denied agents are listed) while `subagent` with its id still
//   dispatches it [run]. `opencode debug agents` prints EVERY agent, hidden ones included, as JSON
//   with `hidden: true` [run].
// - `opencode debug agents` lists `explore` and `general` with `mode: "subagent"`, both denying
//   `subagent`; both dispatch through the subagent tool [run].
// - Subagent tool: name `subagent`; arguments [src, run] `agent` (agent id), `description` (3-5
//   word label), `prompt`, optional `model` ("providerID/modelID" or "providerID/modelID#variant",
//   overriding the agent's model for that child), optional `sessionID` (follow-up to an existing
//   child). It ALWAYS runs in the background: the call returns at once with
//   `{sessionID, status: "running", output}` and the parent later receives a
//   `<background-result kind="subagent">` message each time the child goes idle [src, run]. The
//   dispatch asks permission `{action: "subagent", resources: [<agent id>]}` [run]. Nesting is
//   bounded by `experimental.subagent_depth` [src].
//
// QUESTION TOOL (name `question`)
// - Input [src, run]: `{ questions: [ { question, header, options: [ { label, description } ],
//   multiple? } ] }`, at least one question, no upper bound; one call holding two questions makes
//   one form with fields `q0`, `q1` [run]. A "type your own answer" choice is added by OpenCode.
// - `tool` hook `execute.before` payload keys [run]: tool, info, codemode, sessionID, agent,
//   messageID, id, input. Assigning `e.input = <new call>` REPLACES what the tool runs: the form was
//   built from the replaced questions [run]. So the hand-over can work; it still fails open.
// - `execute.after` payload keys: the same plus `status` and `result` (completed) or `error` (error).
//   * Answer [run]: `status: "completed"`, `result: { output: { answers: [["Apple"], ["Tea"]] },
//     content: [{ type: "text", text: "User has answered your questions: \"Pick a fruit\"=\"Apple\",
//     \"Pick a drink\"=\"Tea\". You can now continue with the user's answers in mind." }],
//     metadata: { answers: [["Apple"], ["Tea"]] } }` - one array per question, in input order, of
//     the chosen option LABELS; a multi-select gives several labels.
//   * Typed answer [run]: the typed text in place of a label (`[["my own typed words"], ["Tea"]]`);
//     nothing marks it typed except that it equals no option label.
//   * Question left unanswered [src]: an empty array for it; the content says "Unanswered".
//   * `opencode run` cancellation [run]: `status: "error"`, `error: { _tag: "Tool.Error",
//     message: "This non-interactive run cannot ask the user questions, so the question was
//     cancelled. Continue without an answer; make reasonable assumptions and state them." }`.
//   * Dismissal (the person closes the form) [run]: `execute.after` is NOT called. The event stream
//     carries `form.cancelled {id, sessionID}`, then `session.tool.failed`, `session.step.failed` and
//     `session.execution.interrupted`: the dismissal ends the whole turn, so the model gets no turn
//     to ask again until the person writes [run]. The error is "The user dismissed this question"
//     (QuestionTool.CancelledError) [src]. A form is `form.created {form: {id, sessionID, title:
//     "Questions", metadata: {kind: "question", tool: {messageID, id}}, fields: [{key: "q0", title:
//     <header>, description: <question>, type: "string"|"multiselect", options: [{value, label,
//     description}], custom: true}]}}` and an answer `form.replied {id, sessionID, answer: {q0:
//     "Apple", q1: ["Tea"]}}`; `metadata.tool.{messageID,id}` equal the hook payload's
//     `messageID` and `id` [run].
//   * A dismissal gives no `execute.after`, so `jobs.mjs` notes it from `form.cancelled`.
//
// SESSION INSTRUCTIONS AND COMPACTION
// - There is no "session start" hook. Two routes both reached the model and both survived a
//   compaction [run]:
//   * `ctx.session.hook("context", e => ...)` runs before EVERY model request, subagents' included;
//     `e` keys sessionID, model, system, messages, options, agent, tools; `e.system` is an array of
//     `{ type: "text", text }` that a hook may push to [run].
//   * `ctx.session.instructions.entry.put({ sessionID, key, value })` (experimental API): "Attach or
//     replace one durable instruction entry"; called on the `session.created` event of a session
//     with no `parentID` it returned ok [run]; `.list` and `.remove` exist [src].
//   On the `claude-agent` provider the first route alone does not reach the model: the provider's own
//   context hook runs before any plugin's and copies `e.system` into
//   `e.options.claudeCodeInstructions`, and only that copy is sent [src]. A code word pushed to
//   `e.system` was unknown to the model; added to the option too, it was known [run].
//   The model treated both texts as "injected instructions" and once refused to repeat them on
//   request, so the rules' wording matters [run].
// - Compaction: `ctx.session.hook("compaction", ...)` runs on the summarising request itself (no
//   `agent`), not after it [run]. The event after a compaction is `session.compaction.ended
//   {sessionID, reason ("manual"), model, text}`, preceded by `session.compaction.started
//   {sessionID, reason, inputID}`, through `ctx.event.subscribe()` (an async iterable of
//   `{type, data}`) [run]. Other session events seen [run]: session.created {sessionID, projectID,
//   location, parentID?, agent?, model, version}, session.instructions.updated,
//   session.execution.started|succeeded|interrupted, session.step.*, session.tool.failed.
// - What a session shows of the Maister it uses [run]: a message arrives as `session.inbox.enqueued
//   {sessionID, inboxID, item: {type: "user", payload: {text, skills: [{id, name, text}]},
//   delivery}}`; a request's `messages` hold it under that id, `{id, role: "user", content: [{type:
//   "text", text}]}`, each attached skill a text part that starts `<skill_content name="<id>"`; a
//   skill loaded through its tool is announced as `session.skill.activated {sessionID, id, name,
//   text}`. The result of a background subagent is a message with role "user" too.
//
// SHELL ENVIRONMENT
// - Hook name: `ctx.shell.hook("create.before", e => ...)` [run]. `e` is `{ command, cwd, timeout,
//   shell, env }` and `e.env` may be edited: a value set there reached the command [run]. There is
//   NO session id in `e` (OpenCode keeps it in its own metadata) [src, run]; the shell tool's
//   `execute.before` (tool "shell", input `{ command }`, sessionID, agent) fires before it for the
//   same command [run]. `e.env` starts from the server's process environment, so in the background
//   service it is the service's environment, not the terminal's [run].
// - `process.execPath` inside the plugin is `~/.opencode/bin/opencode`, in
//   `serve --stdio` (standalone) and in `serve --service` alike, the same executable `models` runs on
//   [run]; `process.argv` is `["bun", "/$bunfs/root/opencode", "serve", ...]`.
//
// GUARD: permission.hook("evaluate")
// - `ctx.permission.hook("evaluate", e => ...)` input [run]: `{ sessionID, agent: "<agent id>",
//   action: "shell", resources: ["<the full command>"], source: { type: "tool", messageID, id },
//   effect: "allow" | "ask" | "deny" }` (plus `message` when set). To refuse, mutate:
//   `e.effect = "deny"; e.message = "..."` - the call then fails with Permission.BlockedError,
//   `session.tool.failed {error: {type: "permission.rejected", message}, executed: false}`, and the
//   model sees the message [run].
// - It fires for a subagent's shell call (agent = the subagent's id, e.g. a hidden copy) [run], for a
//   call the configuration already allows (effect arrives as "allow") [run], and under
//   `opencode run --auto` [run]. No fallback is needed. Other actions seen: question (resources
//   ["*"]), subagent ([<agent id>]), skill ([<skill id>]).
//
// BACKGROUND SERVICE AND RELOADS
// - The TUI and `opencode run` without `--standalone` use the background service, starting it when
//   it is not running; `--standalone` runs a private server for that one process [src, run].
// - The service loads the plugin once per location (project directory), lazily when the location
//   first boots, and every later session in that directory reuses it [run]. A new session does not
//   reload it [run].
// - The service reloads a configured plugin when a file in its directory changes (an edit, a touch,
//   `package.json`, a relatively imported module), running the new code [run]. Replacing the
//   directory by rename reloads it once, but the watch then follows the
//   moved-away folder, so a later change does not reload [run]. Rule: after an update run
//   `opencode service restart`; the restarted service loads the plugin when a location next boots
//   [run]. Standalone servers load fresh each time.
// - The managed service listens on a fixed port per configuration (49374 here); a second service
//   with another XDG configuration fails while that port is taken ("Managed service port 49374 ...
//   is already in use"), unless `opencode service set port <port>` [run].
//
// OPENCODE MODELS (the MAISTER_OPENCODE_MODELS seam's file follows this format)
// - Output: one `providerID/modelID` per line, sorted, no header, no variants, nothing else [run]:
//     opencode/big-pickle
//     opencode/deepseek-v4.1-flash-free
// - Without flags it uses the background service and STARTS it when none is running (seen in an
//   isolated configuration) [run]; it does not need `--standalone`, and `--standalone` also works
//   with no service at all (about 1.8 s here) [run].
//
// WINDOWS SHELL [unsettled for the no-bash case]
// - From the 2.5.1 Linux binary [src]: the shell tool uses the configured shell if one is set; else
//   Git Bash when OPENCODE_GIT_BASH_PATH is set (windows.gitbash); else $SHELL; else `bash` found on
//   PATH; else `/bin/sh`. The argument builder supports cmd (`/c`), powershell/pwsh (`-NoLogo
//   -NoProfile -NonInteractive -Command`) and POSIX shells (`-c`). The Windows-only path helpers are
//   compiled out of this Linux build, and the published docs (opencode.ai, V1) do not say which
//   shell a Windows machine with no bash gets, so that case stays unsettled. Double quotes hold
//   under all three.

// ---------------------------------------------------------------------------
// The entry. One definition, each hook and event above mapped to one job of
// `jobs.mjs`. The guard is hooked first and is the only job allowed to fail
// closed: if it cannot be hooked, setup fails and OpenCode reports the plugin
// as not loaded. Every other hook, the registration and the event stream fail
// open, each on its own, so one that OpenCode refuses leaves the rest working.
// This file imports only `@opencode/plugin` and relative modules
// (`bundle-check.mjs` checks it) and starts no process.

import { Plugin } from '@opencode/plugin';

import { createJobs } from './jobs.mjs';

export default Plugin.define({
  id: 'maister3',
  async setup(ctx) {
    const jobs = createJobs({ ctx, project: ctx.location?.directory });
    const handles = [];
    const keep = handle => {
      if (handle && typeof handle.dispose === 'function') handles.push(handle);
    };
    const attempt = async (what, hook) => {
      try {
        keep(await hook());
      } catch (error) {
        jobs.log(`maister3: the ${what} hook could not be set up: ${error?.message ?? error}`);
      }
    };

    keep(await ctx.permission.hook('evaluate', jobs.guard));
    await attempt('registration', () => jobs.register());
    await attempt('session context', () => ctx.session.hook('context', jobs.context));
    await attempt('session compaction', () => ctx.session.hook('compaction', jobs.compaction));
    await attempt('tool execute.before', () => ctx.tool.hook('execute.before', jobs.toolBefore));
    await attempt('tool execute.after', () => ctx.tool.hook('execute.after', jobs.toolAfter));
    await attempt('shell create.before', () => ctx.shell.hook('create.before', jobs.shellCreate));

    const events = {
      'session.created': jobs.sessionCreated,
      'session.execution.started': jobs.executionStarted,
      'session.execution.succeeded': jobs.executionEnded,
      'session.execution.failed': jobs.executionEnded,
      'session.execution.interrupted': jobs.executionEnded,
      'session.skill.activated': jobs.skillActivated,
      'session.inbox.enqueued': jobs.inboxEnqueued,
      'session.compaction.ended': jobs.compactionEnded,
      'form.created': jobs.formCreated,
      'form.cancelled': jobs.formCancelled,
      'form.replied': jobs.formReplied,
    };
    let stream = null;
    let open = true;
    try {
      stream = ctx.event.subscribe()[Symbol.asyncIterator]();
    } catch (error) {
      jobs.log(`maister3: the event stream could not be opened: ${error?.message ?? error}`);
    }
    if (stream) {
      (async () => {
        try {
          for (;;) {
            const { value, done } = await stream.next();
            if (done || !open) return;
            events[value?.type]?.(value.data);
          }
        } catch (error) {
          if (open) jobs.log(`maister3: the event stream stopped: ${error?.message ?? error}`);
        }
      })();
    }

    return () => {
      open = false;
      try { stream?.return?.(); } catch { /* already closed */ }
      for (const handle of handles) {
        try { handle.dispose(); } catch { /* already gone */ }
      }
      jobs.dispose();
    };
  },
});
