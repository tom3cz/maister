/**
 * The jobs of Maister's OpenCode plugin. The plugin entry (`plugin.mjs`) maps
 * each hook and event OpenCode 2.5.1 offers to one function here; the hook
 * names and payload shapes are the ones the first spike recorded in the
 * entry's header. This file runs only from a build: it sits at the build's
 * root, beside `registry.json`, and imports the hook scripts' and the engine's
 * exported functions by their place in the build.
 *
 * - Registration: every skill, agent and command `registry.json` lists, and
 *   for each model a source names (`opencodeNamedModels`) a hidden copy of
 *   every agent on that model, `maister-<agent>--<slug>`. An id another source
 *   holds keeps OpenCode's own resolution, with one line in the log.
 * - The refresh of the copies: at the plugin's start and at a new main session
 *   always, and after a main session's engine call when the modification time
 *   of the configuration or of a run's state file is not the one the last
 *   refresh recorded.
 * - The guard: a shell action by a `maister-` agent is judged by the
 *   destructive-command guard's `judge`; a refusal, or a command that cannot
 *   be read, denies the call.
 * - Session instructions: the session rules plus the OpenCode paragraph go
 *   into every request of a main session, and after a compaction the
 *   compaction reminder once.
 * - The shell environment: `MAISTER_SESSION_ID` for the session that ran the
 *   command, `MAISTER_OPENCODE_BIN` for OpenCode's own executable.
 * - Questions: the engine's printed call handed over, and who answered noted
 *   for the state writer, a dismissal included.
 *
 * Every job fails open, since OpenCode runs this in its own process and a
 * thrown error there must never stop a session's work: a job that cannot
 * read or write what it needs does nothing. The guard is the one exception:
 * it denies what it cannot judge.
 *
 * Inside OpenCode's background service `process.cwd()` is the person's home
 * and `process.env` the service's own environment, so the project comes from
 * the plugin's location (`ctx.location.directory`) and every session value
 * from the hook payloads. Only the handed-in ladder is read from the service's
 * environment, because that is the environment every shell OpenCode starts
 * inherits, so it is what the engine's freeze in such a shell reads too.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { judge } from './hooks/block-destructive-commands.mjs';
import { handOver } from './hooks/hand-over-question.mjs';
import { compactReminder, forgetConventions } from './hooks/post-compact-reminder.mjs';
import { recordOpencodeAnswer } from './hooks/record-question-outcome.mjs';
import { sessionRules } from './hooks/skill-invocation-reminder.mjs';
import { OPENCODE_FOLDERS, opencodeUserDir } from './lib/host-env.mjs';
import { runFolders } from './lib/run-dirs.mjs';
import { SESSION_ID } from './skills/workflow-engine/scripts/lib/display-files.mjs';
import { opencodeCopyId, opencodeNamedModels, opencodeSlug } from './skills/workflow-engine/scripts/lib/subagents.mjs';

/** The build's root, where this file and `registry.json` sit. */
const ROOT = path.dirname(fileURLToPath(import.meta.url));

/** The prefix every Maister skill, agent and command is registered under. */
const PREFIX = 'maister-';

/**
 * The OpenCode paragraph after the session rules: how a subagent's result
 * arrives, what a dismissed or cancelled question means, and how a path under
 * a plugin root holding whitespace is quoted. Written as the session's own
 * standing instructions: a model once declined to follow text framed as
 * injected.
 */
export const OPENCODE_RULES = [
  '⚠️ MAISTER ON OPENCODE: Every agent you dispatch through the subagent tool runs in the background: the tool returns at once, and the agent\'s result reaches you later as a `<background-result kind="subagent">` message.',
  'Wait for that message from each agent you dispatched, every agent of a wave included, before you read its output or start the step that needs it, and never do its work in the meantime.',
  'When a question is dismissed or cancelled, ask it again once: a dismissal ends your turn, so ask it again when the person next writes. Dismissed or cancelled again (`opencode run` cancels every question), stop the workflow and say it needs an interactive OpenCode session.',
  'Never take a default or choose an option yourself, and ignore a cancellation\'s text telling you to make reasonable assumptions.',
  'When the plugin root holds whitespace, quote every path under it as one double-quoted word.',
].join(' ');

/** How long a shell tool call's session waits for its shell to start. */
const SHELL_TTL_MS = 60 * 1000;
/** How many announced shells, question calls, forms and sessions are kept at most. */
const SHELL_LIMIT = 256;
const CALL_LIMIT = 64;
const SESSION_LIMIT = 4096;

/** OpenCode's own executable, which the spike found as `process.execPath` inside the plugin. */
const OPENCODE_EXECUTABLE = /^opencode(?:\.exe)?$/i;

/**
 * A line for OpenCode's log. 2.5.1 hands a plugin no logger: what it writes to
 * stderr is printed among OpenCode's logs with `--print-logs` (seen with
 * `--standalone`), and no log file under the data folder keeps it.
 */
const defaultLog = line => console.error(line);

/** Text split at its frontmatter: `{head, body}`, `head` empty when there is none. */
function splitFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  return match ? { head: match[1], body: text.slice(match[0].length) } : { head: '', body: text };
}

/** The skills an agent's frontmatter preloads, as its `skills:` list names them. */
function preloadsOf(head) {
  const names = [];
  let inList = false;
  for (const line of head.split(/\r?\n/)) {
    const item = /^\s+-\s+(.+?)\s*$/.exec(line);
    if (inList && item) {
      names.push(item[1].replace(/^(['"])(.*)\1$/, '$2'));
      continue;
    }
    inList = /^skills:\s*$/.test(line);
  }
  return names;
}

/** `provider/model[#variant]` as an agent record's model: `{providerID, id, variant?}`. */
function modelRecord(model) {
  const [ref, variant] = String(model).split('#');
  const slash = ref.indexOf('/');
  return { providerID: ref.slice(0, slash), id: ref.slice(slash + 1), ...(variant ? { variant } : {}) };
}

/** The ids a draft already holds; none when it cannot list them. */
function idsOf(draft) {
  try {
    return new Set((draft.list() ?? []).map(each => each?.id));
  } catch {
    return new Set();
  }
}

/** The entries of `dir`, none when it cannot be read. */
function entriesOf(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Whether `entry` of `dir` is a file, or a link to one, which OpenCode follows. */
function isFileIn(dir, entry) {
  if (!entry.isSymbolicLink()) return entry.isFile();
  try {
    return fs.statSync(path.join(dir, entry.name)).isFile();
  } catch {
    return false;
  }
}

/**
 * The skill, agent and command ids OpenCode reads from its own folders: the
 * project's `.opencode/`, the user folder and `~/.opencode` (each
 * `skill`/`skills`, `agent`/`agents` and `command`/`commands`), and the skill
 * folders `~/.claude/skills` and the project's `.agents/skills`. OpenCode
 * 2.5.1 merges the skills and agents after a plugin's drafts, so they are not
 * in `draft.list()`, and a command draft lists nothing; its own resolution
 * keeps them all, and the plugin leaves each id to it and says so in the log.
 * A command is named by its path below the folder (`team/<name>` for a nested
 * file), so only a file directly inside can hold a Maister id.
 */
function folderIds(project, env) {
  const skills = new Set();
  const agents = new Set();
  const commands = new Set();
  const bases = [opencodeUserDir(env), path.join(os.homedir(), '.opencode')];
  if (typeof project === 'string') bases.unshift(path.join(project, '.opencode'));
  const skillDirs = [path.join(os.homedir(), '.claude', 'skills')];
  if (typeof project === 'string') skillDirs.push(path.join(project, '.agents', 'skills'));
  for (const base of bases) {
    for (const name of OPENCODE_FOLDERS.skills) skillDirs.push(path.join(base, name));
    for (const name of OPENCODE_FOLDERS.agents) {
      const walk = (dir, depth) => {
        for (const entry of entriesOf(dir)) {
          if (entry.isDirectory() && depth < 4) walk(path.join(dir, entry.name), depth + 1);
          else if (entry.isFile() && entry.name.endsWith('.md')) agents.add(entry.name.slice(0, -3));
        }
      };
      walk(path.join(base, name), 0);
    }
    for (const name of OPENCODE_FOLDERS.commands) {
      const dir = path.join(base, name);
      for (const entry of entriesOf(dir)) {
        if (entry.name.endsWith('.md') && isFileIn(dir, entry)) commands.add(entry.name.slice(0, -3));
      }
    }
  }
  for (const dir of skillDirs) {
    for (const entry of entriesOf(dir)) {
      if (entry.isDirectory() && fs.existsSync(path.join(dir, entry.name, 'SKILL.md'))) skills.add(entry.name);
    }
  }
  return { skills, agents, commands };
}

/**
 * The modification times of the files whose change refreshes the hidden
 * copies, as one text to compare: the project's `.maister/config.yml` and the
 * state file of every run folder, finished runs included. A file whose time
 * cannot be read is left out, as an absent one is. Empty without a project.
 */
function sourceTimes(project) {
  if (typeof project !== 'string') return '';
  const files = [
    path.join(project, '.maister', 'config.yml'),
    ...runFolders(project).map(dir => path.join(dir, 'orchestrator-state.yml')),
  ];
  return files.flatMap(file => {
    try {
      return [`${file}\u0000${fs.statSync(file, { bigint: true }).mtimeNs}`];
    } catch {
      return [];
    }
  }).join('\n');
}

/** Keep `map` at `limit` entries, dropping the oldest. */
function bound(map, limit) {
  while (map.size > limit) map.delete(map.keys().next().value);
}

/** What ties a question tool call to its form: the call's message and id. */
const callKey = source => `${source?.messageID}\u0000${source?.id}`;

/**
 * The jobs for one plugin instance. `ctx` is the plugin context (its drafts
 * and its session API), `project` the project directory, `root` the build's
 * root; `execPath`, `env`, `now` (a function giving milliseconds) and `log`
 * stand in for the process's own in the tests.
 */
export function createJobs({ ctx, project, root = ROOT, execPath = process.execPath, env = process.env, now = Date.now, log = defaultLog } = {}) {
  const rootShown = root.split(path.sep).join('/');
  const rules = `${sessionRules(rootShown)}\n\n${OPENCODE_RULES}`;
  const parents = new Map();
  const compacted = new Set();
  let shells = [];
  const calls = new Map();
  const forms = new Map();
  const logged = new Set();
  const handles = [];
  let agents = [];
  let foreign = { skills: new Set(), agents: new Set(), commands: new Set() };
  let copies = { key: null, handle: null };
  let timesRead = null;
  let refreshing = Promise.resolve();

  const logOnce = line => {
    if (logged.has(line)) return;
    logged.add(line);
    try { log(line); } catch { /* a log that fails changes nothing */ }
  };
  /** `fn` failing open: an error is logged, never thrown into OpenCode. */
  const failOpen = (name, fn) => (...args) => {
    try {
      return fn(...args);
    } catch (error) {
      logOnce(`maister: the ${name} job failed and did nothing: ${error?.message ?? error}`);
      return undefined;
    }
  };
  const hasTasks = () => {
    try {
      return typeof project === 'string' && fs.statSync(path.join(project, '.maister', 'tasks')).isDirectory();
    } catch {
      return false;
    }
  };
  /**
   * A main session: one seen created with no parent, or one never seen
   * (begun before the plugin loaded) whose agent is not a Maister subagent.
   */
  const isMain = (sessionID, agent) => {
    if (parents.has(sessionID)) return parents.get(sessionID) === null;
    return !(typeof agent === 'string' && agent.startsWith(PREFIX));
  };

  // ---- registration ---------------------------------------------------------

  /** Each agent's record: its id, description and system text, its preloaded skills' bodies appended. */
  const agentRecords = registry => registry.agents.flatMap(agent => {
    try {
      const { head, body } = splitFrontmatter(fs.readFileSync(agent.path, 'utf8'));
      let system = body;
      for (const name of preloadsOf(head)) {
        const id = name.startsWith(PREFIX) ? name : `${PREFIX}${name}`;
        const skill = registry.skills.find(each => each.id === id);
        if (!skill) {
          logOnce(`maister: the agent ${agent.id} preloads the skill ${name}, which this build does not hold`);
          continue;
        }
        const skillBody = splitFrontmatter(fs.readFileSync(skill.path, 'utf8')).body;
        system += `\n\n<skill_content name="${id}">\nBase directory for this skill: ${path.dirname(skill.path)}\n\n${skillBody}\n</skill_content>`;
      }
      return [{ id: agent.id, description: agent.description, system }];
    } catch (error) {
      logOnce(`maister: the agent ${agent.id} is not registered: ${error?.message ?? error}`);
      return [];
    }
  });

  /** Fill an agent record: a subagent that neither dispatches nor asks, on `model` for a hidden copy. */
  const fillAgent = (record, id, model) => draft => {
    draft.name = id;
    draft.mode = 'subagent';
    draft.description = record.description;
    draft.system = record.system;
    draft.hidden = model !== undefined;
    if (model !== undefined) draft.model = modelRecord(model);
    if (!Array.isArray(draft.permissions)) draft.permissions = [];
    for (const action of ['subagent', 'question']) {
      if (!draft.permissions.some(rule => rule?.action === action && rule?.resource === '*' && rule?.effect === 'deny')) {
        draft.permissions.push({ action, resource: '*', effect: 'deny' });
      }
    }
  };

  /**
   * The models to register copies for, one per slug: the first a source
   * names. The freeze refuses a run whose block clashes with another source;
   * a clash it never saw (a source edited after a freeze, two unfinished runs'
   * frozen blocks) gets one log line naming the model left without copies.
   */
  const copyModels = () => {
    let named;
    try {
      named = opencodeNamedModels({ project, env });
    } catch {
      return [];
    }
    const bySlug = new Map();
    for (const { model, source } of named) {
      const slug = opencodeSlug(model);
      const first = bySlug.get(slug);
      if (!first) {
        bySlug.set(slug, { model, source });
      } else if (first.model !== model) {
        logOnce(`maister: the OpenCode models ${first.model} (${first.source}) and ${model} (${source}) give one agent copy name, ${PREFIX}<agent>--${slug}; the copies run on ${first.model}, and none is registered for ${model}`);
      }
    }
    return [...bySlug.values()].map(each => each.model);
  };

  /**
   * Read the model sources and register the hidden copies again when the
   * models they name have changed, one refresh at a time. The sources' times
   * are recorded before the sources are read, so a write that lands while they
   * are read still differs at the next engine call.
   */
  const refreshCopies = () => {
    refreshing = refreshing.then(async () => {
      timesRead = sourceTimes(project);
      const models = copyModels();
      const key = JSON.stringify(models);
      if (key === copies.key) return;
      const old = copies.handle;
      copies = { key, handle: null };
      if (old) await old.dispose?.();
      if (models.length === 0 || agents.length === 0) return;
      copies.handle = await ctx.agent.transform(draft => {
        const taken = new Set([...idsOf(draft), ...foreign.agents]);
        for (const record of agents) {
          for (const model of models) {
            const id = opencodeCopyId(record.id, model);
            if (taken.has(id)) logOnce(`maister: the agent id ${id} is already registered by another source; OpenCode's own resolution keeps it`);
            else draft.update(id, fillAgent(record, id, model));
          }
        }
      });
    }).catch(error => logOnce(`maister: the agent copies could not be registered: ${error?.message ?? error}`));
    return refreshing;
  };

  /**
   * After an engine call: refresh the copies when a source's time is not the
   * one the last refresh recorded. An overlay and the handed-in ladder are not
   * compared: an edit of either is read at the next refresh.
   */
  const refreshChanged = () => {
    if (sourceTimes(project) !== timesRead) refreshCopies();
  };

  /** The text a command sends: its file's body, then what the person typed as a block of its own, word for word. */
  const commandText = (body, typed) => (typeof typed === 'string' && typed.trim() !== ''
    ? `${body.trimEnd()}\n\nWhat the person typed after the command, word for word:\n\n${typed}`
    : `${body.trimEnd()}\n\nNothing was typed after the command.`);

  /** Register every record of `registry.json`, then the hidden copies. */
  const register = async () => {
    let registry;
    try {
      registry = JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8'));
      for (const kind of ['skills', 'agents', 'commands']) if (!Array.isArray(registry?.[kind])) throw new Error(`it lists no ${kind}`);
    } catch (error) {
      logOnce(`maister: registry.json cannot be read, so nothing is registered: ${error?.message ?? error}`);
      return;
    }
    const attempt = async (what, fn) => {
      try {
        const handle = await fn();
        if (handle && typeof handle.dispose === 'function') handles.push(handle);
      } catch (error) {
        logOnce(`maister: the ${what} could not be registered: ${error?.message ?? error}`);
      }
    };

    try {
      foreign = folderIds(project, env);
    } catch {
      // Fail open: a collision with a folder record then goes unlogged; OpenCode still resolves it.
    }
    await attempt('skills', () => ctx.skill.transform(draft => {
      const taken = new Set([...idsOf(draft), ...foreign.skills]);
      for (const skill of registry.skills) {
        if (taken.has(skill.id)) {
          logOnce(`maister: the skill id ${skill.id} is already registered by another source; OpenCode's own resolution keeps it`);
          continue;
        }
        try {
          const content = splitFrontmatter(fs.readFileSync(skill.path, 'utf8')).body;
          draft.add({ id: skill.id, name: skill.name, description: skill.description, autoinvoke: true, path: skill.path, content });
        } catch (error) {
          logOnce(`maister: the skill ${skill.id} is not registered: ${error?.message ?? error}`);
        }
      }
    }));

    agents = agentRecords(registry);
    await attempt('agents', () => ctx.agent.transform(draft => {
      const taken = new Set([...idsOf(draft), ...foreign.agents]);
      for (const record of agents) {
        if (taken.has(record.id)) logOnce(`maister: the agent id ${record.id} is already registered by another source; OpenCode's own resolution keeps it`);
        else draft.update(record.id, fillAgent(record, record.id, undefined));
      }
    }));

    await attempt('commands', () => ctx.command.transform(draft => {
      for (const command of registry.commands) {
        if (foreign.commands.has(command.id)) {
          logOnce(`maister: the command id ${command.id} is already registered by another source; OpenCode's own resolution keeps it`);
          continue;
        }
        try {
          const body = splitFrontmatter(fs.readFileSync(command.path, 'utf8')).body;
          draft.add({
            name: command.id,
            description: command.description,
            execute: c => ctx.session.prompt({ ...c?.prompt, sessionID: c?.sessionID, text: commandText(body, c?.prompt?.text), delivery: c?.delivery }),
          });
        } catch (error) {
          logOnce(`maister: the command ${command.id} is not registered: ${error?.message ?? error}`);
        }
      }
    }));

    await refreshCopies();
  };

  // ---- the guard ------------------------------------------------------------

  /**
   * `permission.hook("evaluate")`: a shell action by a `maister-` agent is
   * judged, and a refusal sets `effect: "deny"` with the guard's message. A
   * command that is not a list of strings cannot be read, and an error while
   * judging cannot be trusted: both deny. Every other evaluation is left as
   * it came. Never fails open.
   */
  const guard = e => {
    if (e === null || typeof e !== 'object' || e.action !== 'shell') return;
    const agent = typeof e.agent === 'string' ? e.agent : '';
    if (!agent.startsWith(PREFIX)) return;
    let reason;
    try {
      const resources = e.resources;
      const command = Array.isArray(resources) && resources.length > 0 && resources.every(each => typeof each === 'string')
        ? resources.join('\n')
        : undefined;
      reason = judge({ agent, command, host: 'opencode' });
    } catch {
      reason = `maister guard: the command of agent '${agent}' could not be judged, so it is denied`;
    }
    if (reason !== null) {
      e.effect = 'deny';
      e.message = reason;
    }
  };

  // ---- sessions -------------------------------------------------------------

  /** `session.hook("context")`: the rules for a main session, and the compaction reminder once after a compaction. */
  const context = e => {
    if (!Array.isArray(e?.system) || !isMain(e.sessionID, e.agent)) return;
    e.system.push({ type: 'text', text: rules });
    if (compacted.delete(e.sessionID)) e.system.push({ type: 'text', text: compactReminder(rootShown) });
  };

  /** The `session.created` event: remember the session's parent; a new main session always reads the model sources again. */
  const sessionCreated = data => {
    if (typeof data?.sessionID !== 'string') return;
    const parent = typeof data.parentID === 'string' && data.parentID !== '' ? data.parentID : null;
    parents.set(data.sessionID, parent);
    bound(parents, SESSION_LIMIT);
    if (parent === null) refreshCopies();
  };

  /** The `session.compaction.ended` event: where `.maister/tasks` exists, forget the conventions marker and remind once. */
  const compactionEnded = data => {
    if (typeof data?.sessionID !== 'string' || !hasTasks()) return;
    forgetConventions(project, data.sessionID);
    compacted.add(data.sessionID);
  };

  // ---- tools: the shell's session, the hand-over and the answer record ------

  /** The session of the shell tool call that announced `command`, used once; none when two sessions announced it. */
  const takeShell = command => {
    const at = now();
    shells = shells.filter(entry => at - entry.at <= SHELL_TTL_MS);
    const matching = shells.filter(entry => entry.command === command);
    if (matching.length === 0) return null;
    shells.splice(shells.indexOf(matching[0]), 1);
    return matching.every(entry => entry.sessionID === matching[0].sessionID) ? matching[0].sessionID : null;
  };

  /**
   * `tool.hook("execute.before")`: a shell call announces its command and
   * session for the shell about to start; a main session's question call gets
   * the engine's printed call in its place when one matches, and is kept for
   * its answer.
   */
  const toolBefore = e => {
    if (e?.tool === 'shell') {
      const command = e.input?.command;
      if (typeof command !== 'string' || typeof e.sessionID !== 'string') return;
      shells.push({ command, sessionID: e.sessionID, at: now() });
      if (shells.length > SHELL_LIMIT) shells = shells.slice(-SHELL_LIMIT);
      return;
    }
    if (e?.tool !== 'question' || !isMain(e.sessionID, e.agent)) return;
    if (hasTasks()) {
      const handed = handOver(e.input, { root: project, now: now(), shape: 'questions' });
      if (handed) e.input = handed;
    }
    calls.set(callKey(e), e.input);
    bound(calls, CALL_LIMIT);
  };

  /** Note who answered `call` in the run it is tied to. */
  const record = (call, result) => {
    if (call && hasTasks()) recordOpencodeAnswer({ root: project, call, result, now: now() });
  };

  /**
   * `tool.hook("execute.after")`, completed or failed: a main session's
   * question result is noted against the call that ran; a main session's
   * engine call may have frozen or ended a run, or follow an edit of the
   * configuration, so the copies are refreshed when a source's time changed.
   */
  const toolAfter = e => {
    if (e?.tool === 'question') {
      if (!isMain(e.sessionID, e.agent)) return;
      const key = callKey(e);
      const call = calls.get(key) ?? e.input;
      calls.delete(key);
      record(call, e);
      return;
    }
    if (e?.tool === 'shell' && isMain(e.sessionID, e.agent) && String(e.input?.command ?? '').includes('workflow.mjs')) refreshChanged();
  };

  /** `shell.hook("create.before")`: the session id and OpenCode's executable for the shell about to start. */
  const shellCreate = e => {
    if (e?.env === null || typeof e?.env !== 'object') return;
    delete e.env.MAISTER_SESSION_ID;
    const session = typeof e.command === 'string' ? takeShell(e.command) : null;
    if (typeof session === 'string' && SESSION_ID.test(session)) e.env.MAISTER_SESSION_ID = session;
    if (!e.env.MAISTER_OPENCODE_BIN && typeof execPath === 'string' && OPENCODE_EXECUTABLE.test(path.basename(execPath))) {
      e.env.MAISTER_OPENCODE_BIN = execPath;
    }
  };

  /** The `form.created` event: a question's form, tied to its call. */
  const formCreated = data => {
    const form = data?.form;
    if (form?.metadata?.kind !== 'question' || !form.metadata.tool || typeof form.id !== 'string') return;
    forms.set(form.id, callKey(form.metadata.tool));
    bound(forms, CALL_LIMIT);
  };

  /** The `form.cancelled` event: a dismissal, which never reaches `execute.after`, noted as no answer. */
  const formCancelled = data => {
    const key = data?.form?.metadata?.tool ? callKey(data.form.metadata.tool) : forms.get(data?.id);
    forms.delete(data?.id);
    const call = key === undefined ? undefined : calls.get(key);
    if (call === undefined) return;
    calls.delete(key);
    record(call, { type: 'form.cancelled', data });
  };

  /** The `form.replied` event: the answer comes through `execute.after`; the form is forgotten. */
  const formReplied = data => { forms.delete(data?.id); };

  /** Undo what this instance registered. */
  const dispose = async () => {
    for (const handle of [...handles, copies.handle]) {
      try { await handle?.dispose?.(); } catch { /* already gone */ }
    }
  };

  return {
    register,
    guard,
    context: failOpen('session instructions', context),
    sessionCreated: failOpen('session', sessionCreated),
    compactionEnded: failOpen('compaction', compactionEnded),
    toolBefore: failOpen('tool', toolBefore),
    toolAfter: failOpen('answer record', toolAfter),
    shellCreate: failOpen('shell environment', shellCreate),
    formCreated: failOpen('question form', formCreated),
    formCancelled: failOpen('answer record', formCancelled),
    formReplied: failOpen('question form', formReplied),
    refreshCopies,
    dispose,
    log: logOnce,
  };
}
