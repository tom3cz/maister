#!/usr/bin/env python3
"""Convert a Maister Claude Code plugin checkout (or ZIP) to OpenCode V2 with maister- prefixed agent/skill IDs.

By default, the converter searches the repository containing this script for the Claude plugin (normally
plugins/maister/). It can also read a repository directory, a plugin directory, or a legacy ZIP archive.
The converter does not execute source scripts. It converts Claude Code slash commands to native OpenCode
commands, maps known Claude-only workflow tools to OpenCode tools/instructions, preserves skill resources,
generates a global plugin and
installer, and fails static validation when known Claude-only tool references remain in active output.
Static validation is not a runtime guarantee; test the bundle before relying on it.
"""
from __future__ import annotations
import argparse, json, os, re, sys, zipfile
from pathlib import Path, PurePosixPath

VERSION = "OpenCode V2 target"
FM_RE = re.compile(r"\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", re.S)
SKILL_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
AGENT_RE = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
TEXT_EXTS = {".md", ".txt", ".json", ".yaml", ".yml", ".html", ".css", ".js", ".ts", ".py", ".sh", ".xml", ".svg", ".toml"}
CLAUDE_TOOL_TOKENS = ["AskUserQuestion", "TaskCreate", "TaskUpdate", "TaskList", "TaskGet", "EnterPlanMode", "ExitPlanMode"]
# Every form of Claude's Task-tool wording; "Task" as an ordinary word (Task Group, Task path) is left alone.
TASK_TOOL_WORDING_RE = re.compile(
    r"`Task`\s+(?:tool|call)|\bTask\s+(?:tools?|calls?|prompt)\b|\bSkill/Task\b|\bone-Task-per-turn\b|\bTask\([^)\n]*\)"
)
# Stands where Claude Code's plugin-root variable stood; both installers replace it with the
# absolute OpenCode configuration folder, below which the skill folders keep their layout.
PLUGIN_ROOT_PLACEHOLDER = "__MAISTER_OPENCODE_CONFIG_DIR__"
CLAUDE_PLUGIN_ROOT_RE = re.compile(r"\$\{?CLAUDE_PLUGIN_ROOT\}?")
CLAUDE_VARIABLE_RE = re.compile(r"CLAUDE_PLUGIN_ROOT|CLAUDE_PROJECT_DIR")

# The shell ceiling (R10): the foreground wait OpenCode gives a recognised test command, so the
# shell call returns the whole result. A ceiling, never a wait. Raise it if suites routinely run longer.
TEST_COMMAND_TIMEOUT_MINUTES = 30
# Recognised test commands (R10): JavaScript regular-expression sources, matched as words anywhere in
# a compound command. Copied into the generated plugin; the live-test kit's lib/testcmd.mjs mirrors it.
TEST_COMMAND_PATTERNS = [
    r"\bcypress\b",
    r"\bplaywright\s+test\b",
    r"\b(jest|vitest|mocha|pytest|rspec|phpunit)\b",
    r"\bpython3?\s+-m\s+pytest\b",
    r"\b(npm|yarn|pnpm|bun)\s+(run\s+)?(test|e2e|t)(?=$|[\s;&|)])",
    r"\b(npm|yarn|pnpm|bun)\s+(run\s+)?(test|e2e):[\w:.-]+",
    r"\bmake\s+(test|e2e|check)\b",
    r"(\bgradle|\./gradlew)\s+test\b",
    r"\b(mvn|go|cargo|dotnet)\s+test\b",
    r"\bnode\s+--test\b",
]
# Watch and interactive forms never end on their own, so a command holding one keeps OpenCode's default.
TEST_COMMAND_WATCH_PATTERNS = [r"\bcypress\s+open\b", r"--watch", r"--ui\b", r":watch\b"]

# The idle continuation (R11). Probe P2 found OpenCode 2.5.1's turn-end event (session.execution.succeeded)
# and a plugin prompt API (ctx.session.prompt), so it is built. Were either missing, this would be False:
# the plugin then carries no continuation code and the documents tell the person to type "continue".
AUTO_CONTINUE_BUILT = True
# Opens every continuation's text, so the plugin never takes its own message for the person's.
AUTO_CONTINUE_MARKER = "[maister auto-continue]"
AUTO_CONTINUE_LIMIT = 3  # continuations in a row before the plugin waits for the person
AUTO_CONTINUE_GRACE_SECONDS = 60  # wait after the last hold ends, before a continuation is sent

# The first line of the generated plugin. Maister 3.x looks for the text before the comma: a compatibility
# plugin without it acts in every session, 3.x ones included, and needs its update.
SIDE_BY_SIDE_MARKER = "// maister-compatibility: side by side with Maister 3.x, v1"


def command_marker(command: str) -> str:
    """The first line of a converted command's text: tells both versions' plugins which one the session uses."""
    return f"<!-- Maister 2.x command: {command} -->"


PLUGIN_TS_TEMPLATE = r'''
/**
 * Maister compatibility plugin for OpenCode V2.
 * Native Plugin.define/setup API; no V1 plugin export or V1 hook names.
 * The shell guard is best-effort policy enforcement, not a security boundary.
 * The guard is hooked first and is the only part allowed to fail closed: when it cannot be hooked,
 * setup fails. Every other hook and the event subscription fail open on their own and log one line.
 * Maister 3.x (maister3-* names) may be installed beside it, so the version a session uses (see versionOf)
 * decides what each hook does there. A session with no sign of either gets only NAMES_POINTER, and a 3.x
 * session gets nothing from this plugin's context hooks, so that the two versions' texts never mix.
 */
import { Plugin } from "@opencode/plugin"
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs"
import { basename, dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// All that a session with no sign of either Maister version gets.
const NAMES_POINTER = `MAISTER 2.x NAMES
When the user's message invokes /maister-<name>, follow that command's text; when it has none, load the skill with the exact ID maister-<name> with the skill tool as your first action. This note is about maister-* names only and asks nothing else of you.`

// The OpenCode configuration folder: this plugin lies in <folder>/plugins/<its own folder>/. An installer
// writes the folder into the converted texts where they hold the placeholder; a plain copy leaves it, so the
// rules name the folder. The placeholder is written in two parts here, so that no installer replaces it.
const CONFIG_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const CONFIG_PLACEHOLDER = "__MAISTER_OPENCODE_" + "CONFIG_DIR__"

// The standing instructions of every session that uses Maister 2.x, subagents' included.
const SHARED_RULES = `MAISTER ON OPENCODE
Use only tools actually available in this OpenCode session. Load Maister skills with the skill tool using their exact maister-* IDs.
Maister's files: the OpenCode configuration folder is ${CONFIG_DIR}. ${CONFIG_PLACEHOLDER} stands for that folder: where a Maister text or command still holds it, write the folder in its place.
Delegate to Maister agents with the subagent tool. Its V2 input uses agent, description, and prompt; do not use Claude's Task tool or subagent_type field.
Background results: every agent you dispatch with the subagent tool runs in the background. The tool returns at once, and the agent's result reaches you later as a <background-result kind="subagent"> message; one with state="running" is an interim reply, not the agent's final result. Wait for each dispatched agent's final result (its report) before you read its output, write the dashboard or start work that depends on it, and never do its work in the meantime.
Long-command rule: use the shell tool's background setting only for a process meant to keep running, such as a server or a watcher, and never wait on such a process. Run every other command in the foreground. When a command is moved to the background at its foreground wait (the __TEST_COMMAND_TIMEOUT_MINUTES__-minute ceiling for a recognised test command, OpenCode's default otherwise), do not poll it; you are resumed by OpenCode's completion notice when it ends.
If you end your reply while a command of yours is still in the background, say in that reply that it is not your final result and what you are waiting for.
A subagent never uses the question tool; it returns its question in its result, and the session that dispatched it asks the person.
Keep workflow phase state, acceptance criteria, ownership, and dependency edges in orchestrator-state.yml; native todos do not model all of that metadata.
If a source Maister step cannot be represented in OpenCode V2, explain the limitation instead of silently skipping it.`

// A main session's standing instructions, on top of the shared ones.
const MAIN_RULES = `MAISTER ON OPENCODE: MAIN SESSION
When the user prompt invokes a source-style /maister:<name> workflow, map it to the exact maister-<name> skill and invoke the skill tool as your FIRST action, before classifying the task or doing independent analysis. When the user invokes a native /maister-* command, follow that command template immediately; do not replace it with an ad-hoc workflow.
Turn continuity: never end your turn in the middle of a phase. End it only at a question gate asked with the question tool, at the workflow's end, at a failure where you ask the person how to go on, when the person chose to stop, pause or continue later, or while you wait for a dispatched agent's <background-result> or a waited-on command's completion notice; OpenCode wakes you when it arrives. When the person chose to stop, pause or continue later, in an answer or in the chat, start no new work: say how to resume with the task folder, do not ask again, and end your turn. A process you started in the background on purpose (a server or a watcher) is never waited on. A phase summary does not end the turn: go straight on to the next step.
At every → Pause or → MANDATORY GATE checkpoint, ask with the question tool and wait for the answer; never ask a gate's question in chat. Never bypass a gate because of auto-accept mode, session reminders, previous approvals, or a compaction summary.
Dashboard: at each moment § 8 of the orchestrator patterns names (initialization, each phase start, each gate, each phase end, implementation entry, every wave end, implementation finalize, every verification cycle, workflow finalization), rewrite dashboard-data.js before the next step.
OpenCode's todowrite tool replaces the full todo list. Send the complete current list when creating or updating it. Maister requires todowrite, so the V2 config enables experimental.todo.`

// What a main session re-reads after a compaction (R9): in the compaction text, so the summary
// carries it, and pushed once to the session's next request after session.compaction.ended.
const COMPACTION_ANCHORS = `MAISTER AFTER COMPACTION
Before you go on with a Maister workflow: load the active maister-* skill again with the skill tool; re-read § 2 (Phase Gate Behavior) and § 8 (Operator Dashboard) of references/orchestrator-patterns.md in the maister-orchestrator-framework skill; re-read the task's orchestrator-state.yml and dashboard-data.js and find the current phase and wave; then, if dashboard-data.js is older than orchestrator-state.yml, rewrite it before the next step.`

const COMPACTION_INSTRUCTIONS = `MAISTER WORKFLOW CONTINUITY
If a Maister workflow is active, preserve its current workflow and phase, the active maister-* skill, the current wave, completed and pending phases, acceptance criteria, decisions awaiting user input, important decisions, files in progress, dependency edges, and exact path to orchestrator-state.yml.
After compaction, inspect the actual state file before resuming. Do not claim a skill, test, tool, or delegated agent ran unless it actually did.
${COMPACTION_ANCHORS}`

// The shell ceiling (R10): OpenCode's create.before timeout is the foreground wait, in milliseconds.
const TEST_COMMAND_TIMEOUT_MINUTES = __TEST_COMMAND_TIMEOUT_MINUTES__
const TEST_COMMAND_TIMEOUT_MS = TEST_COMMAND_TIMEOUT_MINUTES * 60 * 1000
const TEST_COMMAND_RE = new RegExp(__TEST_COMMAND_PATTERNS__.join("|"))
const TEST_COMMAND_WATCH_RE = new RegExp(__TEST_COMMAND_WATCH_PATTERNS__.join("|"))

function isTestCommand(command: unknown): boolean {
  const text = typeof command === "string" ? command : ""
  return TEST_COMMAND_RE.test(text) && !TEST_COMMAND_WATCH_RE.test(text)
}

const DANGEROUS_SHELL_PATTERNS: RegExp[] = [
  /\bgit\s+stash\b/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+checkout\s+--\s+\./i,
  /\bgit\s+checkout\s+\.\s*$/i,
  /\bgit\s+clean\b/i,
  /\bgit\s+push\b[^\n]*(?:\s-f(?:\s|$)|\s--force(?:-with-lease)?(?:\s|$))/i,
  /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*)(?:\s|$)/i,
  /\brm\s+--(?:recursive|force)(?:\s|$)/i,
  /\b(?:Remove-Item|ri)\b[^\n]*-(?:Recurse|r)\b[^\n]*-(?:Force|f)\b/i,
  /\b(?:rmdir|rd)\s+\/s\s+\/q\b/i,
]

// Maister's source hook lets the primary agent use its permission policy and
// explicitly exempts trusted execution/verifier agents. In V2, all converted
// Maister agents are subagents, and `general` / `explore` are built-in subagents.
const DESTRUCTIVE_GUARD_EXEMPT_AGENTS = new Set([
  "maister-test-suite-runner",
  "maister-e2e-test-verifier",
  "maister-user-docs-generator",
  "maister-docs-operator",
])

function shouldGuardAgent(agent?: string): boolean {
  if (!agent || DESTRUCTIVE_GUARD_EXEMPT_AGENTS.has(agent)) return false
  return agent === "general" || agent === "explore" || agent.startsWith("maister-")
}

// The agent-id part of the guard's test, without its exempt list. It decides main or subagent only for
// a session the plugin never saw created (one that existed before the plugin loaded).
function isMaisterAgentId(agent?: string | null): boolean {
  return !!agent && (agent === "general" || agent === "explore" || agent.startsWith("maister-"))
}

const STATE_FILE = "orchestrator-state.yml"

// The plugin's timer, in one object so the plugin harness can put a fake clock in its place.
// Nothing replaces them at run time.
const timers = {
  setTimeout: (run: () => void, ms: number): any => setTimeout(run, ms),
  clearTimeout: (handle: any): void => clearTimeout(handle),
}

function mtimeOf(path: string): number | null {
  try {
    return statSync(path).mtimeMs
  } catch {
    return null
  }
}

// The tool calls that can write a file (probed: the tool hooks carry each call's id, session and input).
const FILE_WRITING_TOOLS = new Set(["write", "edit", "patch", "shell", "execute"])

// Every .maister/tasks/<type>/<task>/orchestrator-state.yml of the project, with its mtime.
function stateFiles(project: string): Map<string, number> {
  const tasks = join(project, ".maister", "tasks")
  const found = new Map<string, number>()
  let types: string[] = []
  try {
    types = readdirSync(tasks)
  } catch {
    return found
  }
  for (const type of types) {
    let names: string[] = []
    try {
      names = readdirSync(join(tasks, type))
    } catch {
      continue
    }
    for (const name of names) {
      const path = join(tasks, type, name, STATE_FILE)
      const mtime = mtimeOf(path)
      if (mtime !== null) found.set(path, mtime)
    }
  }
  return found
}

function realPathOf(path: string): string {
  try {
    return realpathSync(path)
  } catch {
    return path
  }
}

// The Maister version a session uses, by the names it uses: maister-* for 2.x, maister3-* for 3.x.
type Version = "2.x" | "3.x"

function versionOfId(id: unknown): Version | null {
  const match = typeof id === "string" ? /^maister(3?)-/.exec(id) : null
  return match ? (match[1] ? "3.x" : "2.x") : null
}

// The version a part of the person's message names: an attached skill's text, or the marker line every
// command's text starts with. Only at the part's start, so a quoted one is no sign.
function versionOfText(text: unknown): Version | null {
  const match = typeof text === "string"
    ? /^\s*(?:<skill_content name="|<!-- Maister [23]\.x command: )(maister3?-)/.exec(text) : null
  return match ? versionOfId(match[1]) : null
}

// The version a tool call uses. A 2.x state file written is the one further sign (see claimStates).
function versionOfCall(tool: string, input: any): Version | null {
  if (tool === "skill") return versionOfId(input?.id)
  if (tool === "subagent") return versionOfId(input?.agent)
  const engine = tool === "shell" && /(?:^|[\\/\s"'])maister3[\\/](?:[^\s"']*[\\/])?workflow\.mjs\b/.test(String(input?.command))
  return engine ? "3.x" : null
}

// Whether a state file is Maister 3.x's: only those have a top-level `workflow:` block.
function isEngineState(path: string): boolean {
  try {
    return /^workflow:\s*(#.*)?$/m.test(readFileSync(path, "utf8"))
  } catch {
    return false
  }
}

const MID_PHASE_STATUSES = new Set(["pending", "in_progress"])

// The task.status of an orchestrator-state.yml: the `status:` key directly under the top-level `task:`.
function taskStatus(path: string): string | null {
  let lines: string[] = []
  try {
    lines = readFileSync(path, "utf8").split(/\r?\n/)
  } catch {
    return null
  }
  const start = lines.findIndex((line) => /^task:\s*(#.*)?$/.test(line))
  if (start < 0) return null
  let indent = -1
  for (const line of lines.slice(start + 1)) {
    if (!line.trim() || /^\s*#/.test(line)) continue
    const lead = line.length - line.trimStart().length
    if (lead === 0) return null // the task block ended
    if (indent < 0) indent = lead
    if (lead !== indent) continue
    const match = /^\s*status:\s*["']?([A-Za-z_]+)["']?\s*(#.*)?$/.exec(line)
    if (match) return match[1]
  }
  return null
}

// auto-continue:begin
const AUTO_CONTINUE_MARKER = __AUTO_CONTINUE_MARKER__
const AUTO_CONTINUE_LIMIT = __AUTO_CONTINUE_LIMIT__
const AUTO_CONTINUE_GRACE_MS = __AUTO_CONTINUE_GRACE_SECONDS__ * 1000
// auto-continue:end

type SessionInfo = {
  parentID: string | null // from session.created; null for a main session
  agent: string | null
  created: boolean // true once session.created was seen; false for a session seen before the plugin loaded
  version: Version | null // the Maister version used last; kept for a main session, see versionOf
  signsRead: Set<string> // the ids of the messages whose sign was counted, each once
  // The session's run, from the event stream; all but executing serve the idle continuation (R11) only.
  forms: Set<string> // question forms created and not yet replied to or cancelled
  executing: boolean // from session.execution.started to the turn's end; a subagent session from its session.created
  ended: "succeeded" | "failed" | "interrupted" | null // how the last turn ended; null while one runs or once a continuation used it
  held: boolean // something held the continuation off since the turn ended normally
  timer: any // the grace timer, while it runs
  continued: number // continuations sent in a row, without new work or a word from the person
  capped: boolean // the limit was logged for this run of continuations
  personLast: boolean // the person acted last; no continuation until the session itself starts new work
  personUnread: boolean // the person wrote while a turn ran, and the model has made no request since
}

const SESSION_LIMIT = 4096
// How long a shell call's session waits for its shell to be created, and how many calls are kept.
const SHELL_CALL_TTL_MS = 60 * 1000
const SHELL_CALL_LIMIT = 256

export default Plugin.define({
  id: "maister.compatibility",
  async setup(ctx) {
    const project: string = ctx.location?.directory ?? process.cwd()
    const handles: any[] = []
    const keep = (handle: any) => {
      if (handle && typeof handle.dispose === "function") handles.push(handle)
    }
    const log = (line: string) => console.error(`maister: ${line}`)
    const attempt = async (what: string, hook: () => any) => {
      try {
        keep(await hook())
      } catch (error: any) {
        log(`the ${what} hook could not be set up: ${error?.message ?? error}`)
      }
    }
    // A handler that throws at run time does nothing and logs one line, once per handler.
    const failed = new Set<string>()
    const safely = (what: string, run: () => any): any => {
      try {
        return run()
      } catch (error: any) {
        if (!failed.has(what)) log(`the ${what} handler failed: ${error?.message ?? error}`)
        failed.add(what)
        return undefined
      }
    }

    // The session tracker: one entry per session, from its session.created event, or from its first
    // request when the plugin never saw it created.
    const sessions = new Map<string, SessionInfo>()
    const track = (sessionID: string, agent?: string | null): SessionInfo => {
      let info = sessions.get(sessionID)
      if (!info) {
        info = {
          parentID: null, agent: agent ?? null, created: false, version: null, signsRead: new Set(),
          forms: new Set(), executing: false, ended: null, held: false, timer: null, continued: 0, capped: false,
          personLast: false, personUnread: false,
        }
        sessions.set(sessionID, info)
        if (sessions.size > SESSION_LIMIT) sessions.delete(sessions.keys().next().value)
      } else if (!info.agent && agent) {
        info.agent = agent
      }
      return info
    }
    // A subagent session was created with a parentID; only a session never seen created is judged by its agent id.
    const isSubagentSession = (sessionID: string, agent?: string | null): boolean => {
      const info = sessions.get(sessionID)
      if (info?.created) return info.parentID !== null
      return isMaisterAgentId(agent ?? info?.agent)
    }
    const compacted = new Set<string>()
    const staleDashboards = new Map<string, string>()

    // R11, R12: a workflow belongs to the session that works on it. A main session owns a state file once a
    // tool call of its own or of a descendant writes it, and the last to write it owns it. A session that
    // wrote none is never continued or reminded.
    const owners = new Map<string, string>() // state file -> main session id
    const statesBefore = new Map<string, Map<string, number>>() // tool call id -> the state files before the call
    const rootOf = (sessionID: string): string => {
      for (let up = sessions.get(sessionID)?.parentID; up; up = sessions.get(up)?.parentID) sessionID = up
      return sessionID
    }
    // The version a session uses: its main session's newest sign, or else that session's own agent.
    const versionOf = (sessionID: string): Version | null => {
      const main = sessions.get(rootOf(sessionID))
      return main?.version ?? versionOfId(main?.agent)
    }
    // Counts a sign as the newest one. A subagent session follows its main session, so its own signs
    // count only while the main session has none.
    const noteVersion = (sessionID: string, version: Version | null, agent?: string | null) => {
      if (!version) return
      const root = rootOf(sessionID)
      if (root !== sessionID && versionOf(root)) return
      track(root, root === sessionID ? agent : null).version = version
    }
    // The signs in the person's messages of a request, each counted once: a call made later outranks it.
    const readMessages = (event: any) => {
      const { signsRead } = track(event.sessionID, event.agent)
      for (const message of event.messages) {
        if (message.role !== "user" || typeof message.id !== "string" || signsRead.has(message.id)) continue
        const signs = message.content.map((part: any) => part.type === "text" ? versionOfText(part.text) : null).filter(Boolean)
        if (!signs.length) continue
        signsRead.add(message.id)
        noteVersion(event.sessionID, signs.at(-1))
      }
    }
    // Whether a session of the main session's tree, or of any other tree, has a turn running.
    const isRunning = (root: string): boolean => [...sessions].some(([id, info]) => info.executing && rootOf(id) === root)
    const othersRunning = (root: string): boolean => [...sessions].some(([id, info]) => info.executing && rootOf(id) !== root)

    const noteStates = (event: any) => {
      if (FILE_WRITING_TOOLS.has(event.tool)) statesBefore.set(event.id, stateFiles(project))
      if (statesBefore.size > SESSION_LIMIT) statesBefore.delete(statesBefore.keys().next().value)
    }
    const claimStates = (event: any) => {
      const before = statesBefore.get(event.id)
      statesBefore.delete(event.id)
      if (!FILE_WRITING_TOOLS.has(event.tool)) return
      const root = rootOf(event.sessionID)
      const agent = root === event.sessionID ? event.agent : undefined
      if (isSubagentSession(root, agent)) return
      const now = stateFiles(project)
      let written: string[] = []
      if (event.tool === "write" || event.tool === "edit") {
        // These name their file.
        if (event.status !== "completed" || typeof event.input?.path !== "string") return
        const target = realPathOf(resolve(project, event.input.path))
        written = [...now.keys()].filter((path) => realPathOf(path) === target)
      } else if (before) {
        // A shell command, a patch or Code Mode: a state file that changed during the call. It is this call's
        // when the call names the task's folder, or, naming none, when no other session tree is running (a
        // script may write it). It is never taken from another session that is running.
        const call = JSON.stringify(event.input ?? {})
        const named = [...now.keys()].filter((path) => call.includes(basename(dirname(path))))
        written = [...now].filter(([path, mtime]) => before.get(path) !== mtime).map(([path]) => path)
        written = named.length ? written.filter((path) => named.includes(path)) : othersRunning(root) ? [] : written
        written = written.filter((path) => {
          const owner = owners.get(path)
          return !owner || owner === root || !isRunning(owner)
        })
      }
      if (!written.length) return
      track(root, agent)
      for (const path of written) owners.set(path, root)
      if (written.some((path) => !isEngineState(path))) noteVersion(event.sessionID, "2.x", event.agent)
    }

    // The create.before hook of a shell names no session, so each shell call announces its command first.
    // Returns the session that announced the command, used once; none when no session or two did.
    let shellCalls: { command: string; sessionID: string | null; at: number }[] = []
    const announceShell = (event: any) => {
      if (event.tool !== "shell" || typeof event.input?.command !== "string") return
      shellCalls.push({ command: event.input.command, sessionID: event.sessionID, at: Date.now() })
      if (shellCalls.length > SHELL_CALL_LIMIT) shellCalls.shift()
    }
    const takeShell = (command: string): string | null => {
      shellCalls = shellCalls.filter((call) => Date.now() - call.at <= SHELL_CALL_TTL_MS)
      const matching = shellCalls.filter((call) => call.command === command)
      if (!matching.length) return null
      shellCalls.splice(shellCalls.indexOf(matching[0]), 1)
      const { sessionID } = matching[0]
      if (matching.every((call) => call.sessionID === sessionID)) return sessionID
      for (const call of matching) call.sessionID = null // which shell is whose stays open for the others too
      return null
    }
    // auto-continue:begin
    const restartCount = (info: SessionInfo) => {
      info.continued = 0
      info.capped = false
    }
    // A path that no .maister folder holds, seen from the project (whose own place may be under one).
    const isOutsideMaister = (path: unknown): boolean =>
      typeof path === "string" && path !== "" && !relative(project, resolve(project, path)).split(/[\\/]/).includes(".maister")
    // The files a patch names in its header lines; none when it has no such line.
    const patchedPaths = (input: any): string[] =>
      Object.values(input ?? {}).flatMap((value) => typeof value !== "string" ? [] :
        [...value.matchAll(/^\*\*\* (?:Add File|Update File|Delete File|Move to): *(.*\S)/gm)].map((match) => match[1]))
    const startsNewWork = (tool: string, input: any): boolean => {
      if (tool === "subagent" || tool === "skill") return true
      if (tool === "shell") return isTestCommand(input?.command)
      if (tool === "write" || tool === "edit") return isOutsideMaister(input?.path)
      return tool === "patch" && patchedPaths(input).some(isOutsideMaister)
    }
    // A main session's own call that starts new work clears personLast and starts the count of continuations
    // again; a skill load only clears personLast, since loading a skill is no progress. A call the model had
    // decided on before it read the person's message is not its reply to it, so it changes nothing.
    const noteNewWork = (event: any) => {
      if (!startsNewWork(event.tool, event.input) || isSubagentSession(event.sessionID, event.agent)) return
      const info = track(event.sessionID, event.agent)
      if (info.personUnread) return
      info.personLast = false
      if (event.tool !== "skill") restartCount(info)
    }
    // auto-continue:end
    // The newest state file the session owns, 3.x ones left out.
    const ownedState = (sessionID: string): { path: string; mtime: number } | null => {
      let newest: { path: string; mtime: number } | null = null
      for (const [path, owner] of owners) {
        const mtime = owner === sessionID ? mtimeOf(path) : null
        if (mtime !== null && (!newest || mtime > newest.mtime) && !isEngineState(path)) newest = { path, mtime }
      }
      return newest
    }

    // R12: name both files when dashboard-data.js has stayed older than the state for one request, mid-phase.
    const dashboardReminder = (sessionID: string): string | null => {
      const before = staleDashboards.get(sessionID)
      staleDashboards.delete(sessionID)
      const state = ownedState(sessionID)
      if (!state || !MID_PHASE_STATUSES.has(taskStatus(state.path) ?? "")) return null
      const folder = dirname(state.path)
      if (mtimeOf(join(folder, "dashboard.html")) === null) return null // HTML output is off
      const data = join(folder, "dashboard-data.js")
      if ((mtimeOf(data) ?? 0) >= state.mtime) return null
      const key = `${state.path}@${state.mtime}`
      staleDashboards.set(sessionID, key)
      if (before !== key) return null
      return `MAISTER DASHBOARD REMINDER
${relative(project, data)} is older than ${relative(project, state.path)}, and it already was at your previous request. Rewrite dashboard-data.js from the state now, as § 8 of the orchestrator patterns says, before the next step.`
    }

    // R13: a subagent session may not ask the person. Maister 3.x has its own rule for its sessions.
    const denyQuestionToSubagent = (event: any) => {
      if (!isSubagentSession(event.sessionID, event.agent) || versionOf(event.sessionID) === "3.x") return
      event.effect = "deny"
      event.message =
        "Maister: a subagent never uses the question tool. Return your question in your result; the session that dispatched you asks the person."
    }

    // R10: raise a recognised test command's foreground wait to the ceiling; never lower it, and leave 0 (no limit).
    // A 3.x session's command keeps its wait; one that no single session can be named for gets the longer one.
    const raiseTestCommandWait = (event: any) => {
      const sessionID = takeShell(event.command)
      if (!isTestCommand(event.command) || (sessionID && versionOf(sessionID) === "3.x")) return
      if (typeof event.timeout !== "number" || event.timeout === 0 || event.timeout >= TEST_COMMAND_TIMEOUT_MS) return
      event.timeout = TEST_COMMAND_TIMEOUT_MS
    }

    // Use the V2 permission pipeline to deny dangerous shell operations. Hooked first, and not
    // wrapped: when it cannot be hooked, setup fails. The shell scanner may split compound
    // commands into separate resources. The question denial rides on the same hook and fails open.
    await ctx.permission.hook("evaluate", (event) => {
      if (event.action === "question") {
        safely("question denial", () => denyQuestionToSubagent(event))
        return
      }
      if (event.action !== "shell" || !shouldGuardAgent(event.agent)) return
      // OpenCode's own general and explore work for either version; maister-* agents are guarded in every session.
      if (!versionOfId(event.agent) && versionOf(event.sessionID) === "3.x") return
      const blocked = event.resources.find((command) =>
        DANGEROUS_SHELL_PATTERNS.some((pattern) => pattern.test(command)),
      )
      if (!blocked) return

      event.effect = "deny"
      event.message =
        `Maister blocked a potentially destructive shell command from subagent ${event.agent}. Review it and use an explicit, safer operation. Trusted verifier/execution agents are exempt; the primary agent follows OpenCode permissions. This pattern-based guard is not a security boundary.`
    })

    // Adds a text to a request's system text. OpenCode's Claude Agent provider (the signed-in claude program)
    // takes its own copy of the system text in a hook that runs before any plugin's, and sends the model only
    // that copy, in this option. The option exists for that provider alone.
    const addSystemText = (event: any, text: string) => {
      event.system.push({ type: "text", text })
      if (typeof event.options?.claudeCodeInstructions !== "string") return
      event.options.claudeCodeInstructions = [event.options.claudeCodeInstructions, text].filter(Boolean).join("\n\n")
    }

    // Inject the Maister rules into each V2 model request of a session that uses Maister 2.x: the shared
    // rules to all, the main rules, the post-compaction anchors and the dashboard reminder to main sessions
    // only. A session with no sign gets the pointer; a 3.x session gets nothing.
    await attempt("session context", () => ctx.session.hook("context", (event) => {
      const subagent = isSubagentSession(event.sessionID, event.agent)
      const info = track(event.sessionID, event.agent)
      info.personUnread = false // this request carries what the person wrote
      safely("message signs", () => readMessages(event))
      const justCompacted = compacted.delete(event.sessionID)
      const version = versionOf(event.sessionID)
      if (version !== "2.x") {
        if (version !== "3.x") addSystemText(event, NAMES_POINTER)
        return
      }
      addSystemText(event, SHARED_RULES)
      if (subagent) return
      addSystemText(event, MAIN_RULES)
      if (justCompacted) addSystemText(event, COMPACTION_ANCHORS)
      const reminder = safely("dashboard reminder", () => dashboardReminder(event.sessionID))
      if (reminder) addSystemText(event, reminder)
    }))

    // Preserve active Maister workflow state in V2 compaction context.
    await attempt("session compaction", () => ctx.session.hook("compaction", (event) => {
      safely("message signs", () => readMessages(event))
      if (versionOf(event.sessionID) === "2.x") addSystemText(event, COMPACTION_INSTRUCTIONS)
    }))

    await attempt("shell create.before", () => ctx.shell.hook("create.before", (event) => {
      safely("test-command ceiling", () => raiseTestCommandWait(event))
    }))

    // Which version a session uses, which session starts which shell and writes which workflow state (see
    // ownedState), and when a main session starts new work.
    await attempt("tool execute.before", () => ctx.tool.hook("execute.before", (event) => {
      safely("call signs", () => noteVersion(event.sessionID, versionOfCall(event.tool, event.input), event.agent))
      safely("shell call", () => announceShell(event))
      safely("state snapshot", () => noteStates(event))
      // auto-continue:begin
      safely("new work", () => noteNewWork(event))
      // auto-continue:end
    }))
    await attempt("tool execute.after", () => ctx.tool.hook("execute.after", (event) => {
      safely("state ownership", () => claimStates(event))
    }))

    // The event stream: one handler per event type, each failing open on its own.
    const running = (executing: boolean) => (data: any) => {
      if (typeof data?.sessionID === "string") track(data.sessionID).executing = executing
    }
    const eventHandlers: Record<string, (data: any) => void> = {
      "session.execution.started": running(true),
      "session.execution.succeeded": running(false),
      "session.execution.failed": running(false),
      "session.execution.interrupted": running(false),
      "session.created": (data) => {
        if (typeof data?.sessionID !== "string") return
        const info = track(data.sessionID, typeof data.agent === "string" ? data.agent : null)
        info.created = true
        info.parentID = typeof data.parentID === "string" && data.parentID !== "" ? data.parentID : null
        // A subagent session starts its run at once; count it as running before its first execution event.
        if (info.parentID !== null) info.executing = true
      },
      "session.skill.activated": (data) => {
        if (typeof data?.sessionID === "string") noteVersion(data.sessionID, versionOfId(data.id))
      },
      // A message that starts a turn. One sent while a turn runs takes its place at the next request, which
      // reads its sign (readMessages); so does one whose event comes after the request that carried it.
      "session.inbox.enqueued": (data) => {
        if (typeof data?.sessionID !== "string" || data.item?.type !== "user") return
        const info = track(data.sessionID)
        if (info.executing || info.signsRead.has(data.inboxID)) return
        const { text, skills } = data.item.payload ?? {}
        const signs = [...(skills ?? []).map((skill: any) => versionOfId(skill?.id)), versionOfText(text)].filter(Boolean)
        noteVersion(data.sessionID, signs.at(-1) ?? null)
      },
      "session.compaction.ended": (data) => {
        if (typeof data?.sessionID === "string") compacted.add(data.sessionID)
      },
    }

    // auto-continue:begin
    // R11: when a main session ends its turn in the middle of a phase with nothing to wait for, prompt it to
    // go on: at most AUTO_CONTINUE_LIMIT times in a row, only while the session uses Maister 2.x, never to a
    // subagent session, and never while the person was the last to act (they answered or closed a question,
    // wrote, or interrupted the turn).
    const on = (type: string, handler: (data: any) => void) => {
      const before = eventHandlers[type]
      eventHandlers[type] = before ? (data) => { before(data); handler(data) } : handler
    }
    // Commands that can hold the continuation off, by shell id, each with its session. A foreground command
    // still running when its session is idle was moved to the background at its foreground wait (2.5.1 has
    // no event for that). A background: true command holds only when it is a recognised test command.
    const shells = new Map<string, string>()
    const ownMessages = new Set<string>() // the ids the prompt calls returned
    const idleMains = new Set<string>() // main sessions whose last turn ended normally

    const treeOf = (root: string): Set<string> => {
      const tree = new Set([root])
      for (let grew = true; grew; ) {
        grew = false
        for (const [id, info] of sessions) {
          if (!tree.has(id) && info.parentID !== null && tree.has(info.parentID)) {
            tree.add(id)
            grew = true
          }
        }
      }
      return tree
    }
    // A hold: a running descendant session, or a waited-on command of the session or of a descendant.
    const isHeld = (root: string): boolean => {
      const tree = treeOf(root)
      for (const id of tree) if (id !== root && sessions.get(id)?.executing) return true
      for (const owner of shells.values()) if (tree.has(owner)) return true
      return false
    }
    const stopTimer = (info: SessionInfo) => {
      if (info.timer === null) return
      timers.clearTimeout(info.timer)
      info.timer = null
    }
    const remember = (id: string) => {
      ownMessages.add(id)
      if (ownMessages.size > 256) ownMessages.delete(ownMessages.values().next().value)
    }

    // Sends the continuation when every condition holds at this moment.
    const continueSession = (sessionID: string) => {
      const info = sessions.get(sessionID)
      if (!info || info.executing || info.ended !== "succeeded") return
      if (!(info.created || info.agent) || isSubagentSession(sessionID, info.agent)) return
      if (versionOf(sessionID) !== "2.x") return
      if (info.personLast || info.forms.size > 0 || isHeld(sessionID)) return
      const state = ownedState(sessionID)
      const status = state ? taskStatus(state.path) : null
      if (!state || !status || !MID_PHASE_STATUSES.has(status)) return
      if (info.continued >= AUTO_CONTINUE_LIMIT) {
        if (!info.capped) log(`auto-continue limit of ${AUTO_CONTINUE_LIMIT} reached for session ${sessionID}; waiting for the person`)
        info.capped = true
        return
      }
      info.continued += 1
      info.ended = null
      idleMains.delete(sessionID)
      const file = relative(project, state.path)
      log(`auto-continue ${info.continued}/${AUTO_CONTINUE_LIMIT} sent to session ${sessionID} (${file})`)
      const text = `${AUTO_CONTINUE_MARKER} Your turn ended in the middle of a phase of the Maister workflow whose state is ${file}. Carry on from the next step of the current phase. If the person chose to stop, pause or continue later, end your turn and ask nothing. A checkpoint you have not asked yet still needs the person's answer.`
      Promise.resolve()
        .then(() => ctx.session.prompt({ sessionID, text }))
        .then((message: any) => {
          if (typeof message?.id === "string") remember(message.id)
        })
        .catch((error: any) => log(`the auto-continue to session ${sessionID} could not be sent: ${error?.message ?? error}`))
    }

    // After a hold may have come or gone: a hold cancels the grace timer; the end of the last hold starts it.
    const recheck = () => {
      for (const sessionID of idleMains) {
        const info = sessions.get(sessionID)
        if (!info) {
          idleMains.delete(sessionID)
          continue
        }
        if (isHeld(sessionID)) {
          info.held = true
          stopTimer(info)
          continue
        }
        if (!info.held || info.timer !== null) continue
        info.held = false
        info.timer = timers.setTimeout(() => safely("auto-continue timer", () => {
          info.timer = null
          if (isHeld(sessionID)) info.held = true
          else continueSession(sessionID)
        }), AUTO_CONTINUE_GRACE_MS)
      }
    }

    const turnEnded = (how: "succeeded" | "failed" | "interrupted") => (data: any) => {
      if (typeof data?.sessionID !== "string") return
      const info = track(data.sessionID)
      if (!isSubagentSession(data.sessionID, info.agent)) {
        stopTimer(info)
        info.ended = how
        if (how === "interrupted") info.personLast = true
        info.held = false
        if (how !== "succeeded") idleMains.delete(data.sessionID)
        else {
          idleMains.add(data.sessionID)
          if (isHeld(data.sessionID)) info.held = true
          else continueSession(data.sessionID)
        }
      }
      recheck()
    }
    on("session.execution.succeeded", turnEnded("succeeded"))
    on("session.execution.failed", turnEnded("failed"))
    on("session.execution.interrupted", turnEnded("interrupted"))
    on("session.execution.started", (data) => {
      if (typeof data?.sessionID !== "string") return
      const info = track(data.sessionID)
      info.ended = null
      info.held = false
      stopTimer(info)
      idleMains.delete(data.sessionID)
      recheck()
    })
    on("session.created", (data) => {
      if (typeof data?.sessionID === "string" && typeof data.parentID === "string" && data.parentID !== "") recheck()
    })
    const personSpoke = (info: SessionInfo) => {
      info.personLast = true
      restartCount(info)
    }
    on("session.inbox.enqueued", (data) => {
      if (typeof data?.sessionID !== "string" || data.item?.type !== "user") return
      const text = data.item?.payload?.text
      if (ownMessages.has(data.inboxID) || (typeof text === "string" && text.startsWith(AUTO_CONTINUE_MARKER))) return
      const info = track(data.sessionID)
      personSpoke(info)
      info.personUnread = info.executing
    })
    on("form.created", (data) => {
      const form = data?.form
      if (typeof form?.sessionID === "string" && typeof form.id === "string") track(form.sessionID).forms.add(form.id)
    })
    const formClosed = (data: any) => {
      if (typeof data?.sessionID !== "string") return
      const info = track(data.sessionID)
      info.forms.delete(data.id)
      personSpoke(info)
    }
    on("form.replied", formClosed)
    on("form.cancelled", formClosed)
    on("shell.created", (data) => {
      const shell = data?.info
      const sessionID = shell?.metadata?.sessionID
      if (typeof shell?.id !== "string" || typeof sessionID !== "string") return
      if (shell.metadata.background === true && !isTestCommand(shell.command)) return // a server or a watcher
      shells.set(shell.id, sessionID)
      if (shells.size > SESSION_LIMIT) shells.delete(shells.keys().next().value)
      recheck()
    })
    const shellEnded = (data: any) => {
      if (shells.delete(data?.id)) recheck()
    }
    on("shell.exited", shellEnded)
    on("shell.deleted", shellEnded)
    keep({ dispose: () => { for (const info of sessions.values()) stopTimer(info) } })
    // auto-continue:end
    let stream: any = null
    let open = true
    try {
      stream = ctx.event.subscribe()[Symbol.asyncIterator]()
    } catch (error: any) {
      log(`the event subscription could not be set up: ${error?.message ?? error}`)
    }
    if (stream) {
      ;(async () => {
        try {
          for (;;) {
            const { value, done } = await stream.next()
            if (done || !open) return
            const handler = eventHandlers[value?.type]
            if (handler) safely(`${value.type} event`, () => handler(value.data))
          }
        } catch (error: any) {
          if (open) log(`the event stream stopped: ${error?.message ?? error}`)
        }
      })()
    }

    return () => {
      open = false
      try {
        stream?.return?.()
      } catch {
        // already closed
      }
      for (const handle of handles) {
        try {
          handle.dispose()
        } catch {
          // already gone
        }
      }
    }
  },
})

'''

AUTO_CONTINUE_BLOCK_RE = re.compile(r"^[ \t]*// auto-continue:begin\n.*?^[ \t]*// auto-continue:end\n", re.S | re.M)


def plugin_source(auto_continue: bool = AUTO_CONTINUE_BUILT) -> str:
    """The generated plugin; without the continuation code when auto-continue is not built (probe P2 "no")."""
    text = PLUGIN_TS_TEMPLATE if auto_continue else AUTO_CONTINUE_BLOCK_RE.sub("", PLUGIN_TS_TEMPLATE)
    return (SIDE_BY_SIDE_MARKER + text
            .replace("__TEST_COMMAND_TIMEOUT_MINUTES__", str(TEST_COMMAND_TIMEOUT_MINUTES))
            .replace("__TEST_COMMAND_PATTERNS__", json.dumps(TEST_COMMAND_PATTERNS))
            .replace("__TEST_COMMAND_WATCH_PATTERNS__", json.dumps(TEST_COMMAND_WATCH_PATTERNS))
            .replace("__AUTO_CONTINUE_MARKER__", json.dumps(AUTO_CONTINUE_MARKER))
            .replace("__AUTO_CONTINUE_LIMIT__", str(AUTO_CONTINUE_LIMIT))
            .replace("__AUTO_CONTINUE_GRACE_SECONDS__", str(AUTO_CONTINUE_GRACE_SECONDS)))


PLUGIN_TS = plugin_source()

def safe_name(name: str) -> bool:
    p = PurePosixPath(name)
    return not p.is_absolute() and ".." not in p.parts and not name.startswith(("/", "\\"))

def parse_frontmatter(text: str) -> tuple[dict[str, str], str]:
    m = FM_RE.match(text)
    if not m: return {}, text
    fields: dict[str, str] = {}
    for line in m.group(1).splitlines():
        if line and not line[0].isspace() and ":" in line:
            k, v = line.split(":", 1); k = k.strip(); v = v.strip()
            if v.startswith(('"', "'")) and len(v) > 1 and v[-1] == v[0]: v = v[1:-1]
            fields[k] = v
    return fields, text[m.end():]

def yaml_quote(s: str) -> str:
    return json.dumps(s.replace("\r", " ").replace("\n", " "), ensure_ascii=False)

def skill_slug(source_name: str, directory: str) -> str:
    candidate = (source_name or directory).strip()
    if candidate.startswith("maister:"): candidate = candidate.split(":", 1)[1]
    candidate = candidate.lower()
    if not SKILL_RE.fullmatch(candidate): candidate = directory.lower()
    if not SKILL_RE.fullmatch(candidate): raise ValueError(f"Cannot convert skill name {source_name!r} / directory {directory!r} to OpenCode kebab-case")
    if not candidate.startswith("maister-"):
        candidate = "maister-" + candidate
    if not SKILL_RE.fullmatch(candidate): raise ValueError(f"Invalid namespaced skill name: {candidate!r}")
    return candidate

def adapt_skill_references(text: str, skill_dirs: dict[str, str]) -> str:
    """Rename explicit skill references without rewriting ordinary prose using common words."""
    for old, new in sorted(skill_dirs.items(), key=lambda item: -len(item[0])):
        if old == new.removeprefix("maister-") and new == "maister-" + old:
            pass
        # Explicit identifiers in code spans, paths, tool arguments and workflow labels.
        text = re.sub(r"(?<![A-Za-z0-9_-])`" + re.escape(old) + r"`(?![A-Za-z0-9_-])", "`" + new + "`", text)
        text = re.sub(r"(?i)(?<=skills/)" + re.escape(old) + r"(?=/|\b)", new, text)
        text = re.sub(r"(?i)(?<![A-Za-z0-9_-])(?:skill(?:_name|_id)?\s*[:=]\s*[\"'`]?|(?:invoke|load|call|use)\s+(?:the\s+)?(?:skill\s+)?[\"'`])" + re.escape(old) + r"(?![A-Za-z0-9_-])",
                      lambda m: m.group(0)[:-len(old)] + new, text)
        # Common explicit Maister workflow references such as "the development (Phase 4) orchestrator".
        text = re.sub(r"(?i)(?<![A-Za-z0-9_-])the\s+" + re.escape(old) + r"(?=\s+\((?:Phase|Step)\b)", "the " + new, text)
        text = re.sub(r"(?i)(?<![A-Za-z0-9_-])" + re.escape(old) + r"(?=\s+(?:skill|orchestrator)\b)", new, text)
    return text

# Stands where mockup-studio explains Claude Code's plugin root: the installers name the folder instead.
PLUGIN_ROOT_NOTE = (
    "If the path above still holds a placeholder where a folder should be, replace the placeholder with the "
    "OpenCode configuration folder the session rules name; a path the installer filled in is used as written."
)
# Passage rewrites: (source-relative file, exact anchor in its converted form, replacement).
# Each anchor must be found exactly once in its own file, or the conversion stops (R19).
RUNNER_BACKGROUND_LINE = (
    "Moved to the background at its foreground wait (the 30-minute ceiling for a recognised test command, "
    "OpenCode's default otherwise): wait for OpenCode's completion notice, then report the whole suite"
)
MOCKUP_SERVER_START = (
    'node "__MAISTER_OPENCODE_CONFIG_DIR__/skills/maister-mockup-studio/server/index.mjs" '
    "--task-path=${task_path} --output-subdir=${output_subdir}"
)
# Opens each of the two Maister sections of a project's AGENTS.md: Maister 3.x writes its own beside them.
AGENTS_SECTION_SCOPE = (
    "This section governs `/maister-…` work: the `maister-*` commands, skills and agents. "
    "Work under `maister3-*` names does not follow it."
)
PASSAGE_REWRITES: list[tuple[str, str, str]] = [
    ("skills/implementation-plan-executor/SKILL.md",
     "The runtime returns all N results before the next assistant turn.",
     "Each call returns at once and each agent's result arrives later as a `<background-result>` message. "
     "Dispatch the whole wave, then wait for every agent's completed background result before marking any group done "
     "or starting the next wave. A `state=\"running\"` result is not the end: a child that moved its own command to the "
     "background sends `running` first and `completed` later, so wait for the completed one. Never poll, and never "
     "dispatch a group again while its agent is still running."),
    ("skills/implementation-plan-executor/SKILL.md",
     "**Wait for all wave members to return**, then for each result:",
     "**Wait for every wave member's completed `<background-result>`** (it resumes you; never poll), "
     "then for each result:"),
    ("skills/implementation-verifier/SKILL.md",
     "**Wait for maister-test-suite-runner to complete** before proceeding to Step 3b.",
     "**Wait for maister-test-suite-runner's completed `<background-result>`** (it resumes you; never poll; a `running` "
     "result means it is still working) before proceeding to Step 3b."),
    ("skills/implementation-verifier/SKILL.md",
     "**INVOKE NOW** — send ALL remaining enabled subagents in a SINGLE message (up to 5 parallel OpenCode subagent tool calls):",
     "**INVOKE NOW** — send ALL remaining enabled subagents in a SINGLE message (up to 5 parallel OpenCode subagent tool calls), "
     "then wait for every reviewer's completed `<background-result>` before Step 4 and compiling the report (never poll):"),
    ("agents/test-suite-runner.md",
     "If tests take >5 minutes, report partial results and note the timeout. Don't retry automatically.",
     "Run the full suite in the foreground under the 30-minute ceiling for a recognised test command and report the whole "
     "suite, never partial results. If OpenCode moves the suite to the background, wait for its completion notice without "
     "polling or retrying, then report the whole suite."),
    ("agents/test-suite-runner.md",
     "- Timeout: Report partial results + timeout notice",
     "- " + RUNNER_BACKGROUND_LINE),
    ("agents/docs-operator.md",
     "You execute documentation operations defined by the preloaded `maister-docs-manager` skill and return a summary of what was done.",
     "Your first action is to load the `maister-docs-manager` skill with the skill tool. You execute documentation "
     "operations as that skill defines and return a summary of what was done."),
    ("agents/docs-operator.md",
     "using the maister-docs-manager skill knowledge preloaded in your context",
     "following the `maister-docs-manager` skill you loaded with the skill tool"),
    ("skills/mockup-studio/SKILL.md",
     "`" + MOCKUP_SERVER_START + " &`",
     "`" + MOCKUP_SERVER_START + ' > "${task_path}/analysis/mockup-server.log" 2>&1 &` '
     "(the redirect and `&` make the shell call return at once; never wait for the server process)"),
    ("skills/mockup-studio/references/visual-companion.md",
     "`" + MOCKUP_SERVER_START + " &`",
     "`" + MOCKUP_SERVER_START + ' > "${task_path}/analysis/mockup-server.log" 2>&1 &` '
     "(the redirect and `&` make the shell call return at once; never wait for the server process)"),
    ("skills/mockup-studio/SKILL.md",
     "The plugin root is this plugin's own directory — the one holding `.claude-plugin/plugin.json` — and the "
     "variable naming it is set in the session environment. Use it as written rather than substituting a path of your own.",
     PLUGIN_ROOT_NOTE),
    ("skills/mockup-studio/references/visual-companion.md",
     "The plugin root is this plugin's own directory — the one holding\n"
     "`.claude-plugin/plugin.json` — and the variable naming it is set in the session\n"
     "environment. Use it as written; do not work the directory out and substitute a\n"
     "path of your own.",
     PLUGIN_ROOT_NOTE),
    ("agents/code-reviewer.md",
     "or `maister-performance`",
     "or `performance`"),
    ("skills/docs-manager/references/claude-md-template.md",
     "Before writing or changing any code",
     AGENTS_SECTION_SCOPE + " Before writing or changing any code"),
    ("skills/docs-manager/references/claude-md-template.md",
     "This project uses the maister plugin for structured development workflows.",
     "This project uses the maister plugin for structured development workflows. " + AGENTS_SECTION_SCOPE),
    ("skills/docs-manager/SKILL.md",
     "3. Look for a documentation reference section in CLAUDE.md",
     "3. Look for this plugin's documentation reference section in CLAUDE.md: the one naming `.maister/docs/INDEX.md`. "
     "A section naming another path, such as `.maister3/docs/INDEX.md`, belongs to Maister 3.x: it never counts as this "
     "one being there, and it is not changed, merged or removed."),
    ("skills/docs-manager/SKILL.md",
     "4. If the section doesn't exist or is incomplete:",
     "4. If the section doesn't exist or is incomplete (add or change only that section):"),
    ("skills/docs-manager/SKILL.md",
     "- Verify it contains documentation reference section",
     "- Verify it contains the section naming `.maister/docs/INDEX.md` (one naming `.maister3/docs/INDEX.md` is "
     "Maister 3.x's and does not count)"),
    ("skills/docs-manager/SKILL.md",
     "4. Show whether CLAUDE.md has documentation integration",
     "4. Show whether CLAUDE.md has the documentation section naming `.maister/docs/INDEX.md`"),
]

def apply_passage_rewrites(source_rel: str, text: str, applied: set[int]) -> str:
    """Rewrite the anchored passages of one converted source file; a row not found exactly once stops the conversion."""
    for index, (file, anchor, replacement) in enumerate(PASSAGE_REWRITES):
        if file != source_rel: continue
        if "\r\n" in text:  # a checkout with CRLF line endings: match a passage that spans lines
            anchor = anchor.replace("\n", "\r\n")
        count = text.count(anchor)
        if count != 1:
            raise ValueError(f"Passage rewrite anchor found {count} times, expected exactly once, in {file}: {anchor!r}")
        text = text.replace(anchor, replacement)
        applied.add(index)
    return text

def check_passage_rewrites_applied(applied: set[int]) -> None:
    for index, (file, anchor, _) in enumerate(PASSAGE_REWRITES):
        if index not in applied:
            raise ValueError(f"Passage rewrite anchor found 0 times, expected exactly once, in {file} (file not in the source): {anchor!r}")

def normalize_root(value: str) -> str:
    value = value.replace("\\", "/").strip()
    while value.startswith("./"):
        value = value[2:]
    path = PurePosixPath(value)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"Unsafe plugin source path in marketplace manifest: {value!r}")
    return "" if str(path) in ("", ".") else path.as_posix().rstrip("/") + "/"

def find_root(z) -> str:
    """Resolve the Claude Code Maister plugin, not the Copilot-generated sibling."""
    names = [n for n in z.namelist() if safe_name(n) and not n.endswith("/")]

    def has_agent_and_skill(root: str) -> bool:
        return (
            any(n.startswith(root + "agents/") and n.endswith(".md") for n in names)
            and any(n.startswith(root + "skills/") and n.endswith("/SKILL.md") for n in names)
        )

    # The repository root marketplace manifest is authoritative. It deliberately
    # declares both `maister` (Claude Code) and `maister-copilot` (Copilot CLI).
    marketplace_path = ".claude-plugin/marketplace.json"
    if marketplace_path in names:
        try:
            marketplace = json.loads(z.read(marketplace_path).decode("utf-8"))
        except Exception as exc:
            raise ValueError(f"Cannot parse {marketplace_path}: {exc}") from exc

        entries = marketplace.get("plugins", [])
        matches = [
            entry for entry in entries
            if isinstance(entry, dict) and str(entry.get("name", "")).lower() == "maister"
        ]
        if len(matches) != 1:
            raise ValueError(
                f"{marketplace_path} must declare exactly one plugin named 'maister'; "
                f"found {len(matches)}"
            )
        source_path = matches[0].get("source")
        if not isinstance(source_path, str) or not source_path.strip():
            raise ValueError("Marketplace entry 'maister' has no valid 'source' path")
        root = normalize_root(source_path)
        plugin_manifest = root + ".claude-plugin/plugin.json"
        if plugin_manifest not in names:
            raise ValueError(
                f"Marketplace points to {root!r}, but {plugin_manifest} is missing"
            )
        try:
            plugin_meta = json.loads(z.read(plugin_manifest).decode("utf-8"))
        except Exception as exc:
            raise ValueError(f"Cannot parse {plugin_manifest}: {exc}") from exc
        if str(plugin_meta.get("name", "")).lower() != "maister":
            raise ValueError(
                f"Marketplace entry 'maister' points to a plugin whose manifest name is "
                f"{plugin_meta.get('name')!r}, expected 'maister'"
            )
        if not has_agent_and_skill(root):
            raise ValueError(
                f"Selected Claude plugin at {root!r} does not contain both agents/ and skills/"
            )
        return root

    # When the user passes plugins/maister directly (or a standalone ZIP),
    # select the plugin manifest whose declared name is exactly "maister".
    manifest_candidates = []
    for name in names:
        p = PurePosixPath(name)
        if p.name != "plugin.json" or p.parent.name != ".claude-plugin":
            continue
        root_path = p.parent.parent
        root = "" if str(root_path) == "." else root_path.as_posix().rstrip("/") + "/"
        try:
            metadata = json.loads(z.read(name).decode("utf-8"))
        except Exception:
            continue
        if str(metadata.get("name", "")).lower() == "maister" and has_agent_and_skill(root):
            manifest_candidates.append(root)

    manifest_candidates = sorted(set(manifest_candidates))
    if len(manifest_candidates) == 1:
        return manifest_candidates[0]
    if len(manifest_candidates) > 1:
        raise ValueError(
            "Found multiple plugin manifests named 'maister': "
            f"{manifest_candidates}. Pass the exact plugins/maister directory."
        )

    # Last-resort compatibility for old standalone bundles without plugin.json.
    roots = sorted({
        (
            "" if PurePosixPath(n).parent.parent.as_posix() == "."
            else PurePosixPath(n).parent.parent.as_posix().rstrip("/") + "/"
        )
        for n in names if "/agents/" in n and n.endswith(".md")
    })
    valid = [
        root for root in roots
        if has_agent_and_skill(root)
    ]
    if len(valid) != 1:
        raise ValueError(
            "Could not identify exactly one Maister Claude Code plugin. "
            f"Candidate roots: {valid or roots}. For this repository, run the script "
            "from the repository root so it can read .claude-plugin/marketplace.json, "
            "or pass plugins/maister explicitly."
        )
    return valid[0]


class DirectorySource:
    """Read a repository checkout using the same interface as ZipFile.

    The plugin folder is found first, and only that folder is listed and read (with the marketplace
    file that names it): a checkout also holds other work, which may be large or deeply nested.
    """

    EXCLUDED_DIRS = {".git", ".venv", "venv", "node_modules", "__pycache__", ".mypy_cache", ".pytest_cache"}

    def __init__(self, base: Path):
        self.base = base.resolve()

    def __enter__(self):
        if not self.base.is_dir():
            raise FileNotFoundError(f"Source directory not found: {self.base}")
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def namelist(self):
        names = set()
        marketplace = self.base / ".claude-plugin" / "marketplace.json"
        if marketplace.is_file():
            names.add(marketplace.relative_to(self.base).as_posix())
            folders = self._marketplace_folders(marketplace)
        else:
            folders = self._plugin_folders()
        for folder in folders:
            names.update(self._files(folder))
        return sorted(names)

    def _marketplace_folders(self, marketplace: Path) -> list[Path]:
        """The folders the marketplace file names for maister; find_root reports what is wrong with it."""
        try:
            entries = json.loads(marketplace.read_bytes().decode("utf-8"))["plugins"]
            return [
                self.base / normalize_root(entry["source"])
                for entry in entries
                if isinstance(entry, dict) and str(entry.get("name", "")).lower() == "maister"
                and isinstance(entry.get("source"), str) and entry["source"].strip()
            ]
        except (ValueError, KeyError, TypeError):
            return []

    def _plugin_folders(self) -> list[Path]:
        """Without a marketplace file: the folder itself, plugins/maister, then one level down
        (an unpacked archive). Several found one level down are all listed, so find_root refuses them."""
        for folder in (self.base, self.base / "plugins" / "maister"):
            if self._holds_plugin(folder):
                return [folder]
        children = sorted(
            child for child in self.base.iterdir()
            if child.is_dir() and not child.name.startswith(".") and child.name not in self.EXCLUDED_DIRS
        )
        return [
            folder for child in children for folder in (child, child / "plugins" / "maister")
            if self._holds_plugin(folder)
        ]

    @staticmethod
    def _holds_plugin(folder: Path) -> bool:
        if not any((folder / "agents").rglob("*.md")) or not any((folder / "skills").rglob("SKILL.md")):
            return False
        try:
            manifest = json.loads((folder / ".claude-plugin" / "plugin.json").read_bytes().decode("utf-8"))
            return str(manifest.get("name", "")).lower() == "maister"
        except (OSError, ValueError, AttributeError):
            return True  # no readable manifest: find_root decides

    def _files(self, folder: Path):
        for current, directories, files in os.walk(folder):
            at_top = Path(current) == folder
            # Pruned before the walk enters them; of the dot folders at the top only the manifest's is read.
            directories[:] = [
                name for name in directories
                if name not in self.EXCLUDED_DIRS
                and not (at_top and name.startswith(".") and name != ".claude-plugin")
            ]
            for name in files:
                path = Path(current, name)
                if path.is_file():
                    yield path.relative_to(self.base).as_posix()

    def read(self, name: str) -> bytes:
        if not safe_name(name):
            raise ValueError(f"Unsafe source path: {name}")
        path = (self.base / Path(*PurePosixPath(name).parts)).resolve()
        if self.base != path and self.base not in path.parents:
            raise ValueError(f"Source path escapes checkout: {name}")
        if not path.is_file():
            raise FileNotFoundError(f"Source file not found: {path}")
        return path.read_bytes()

    def testzip(self):
        return None


def open_source(source: Path | None):
    """Return (reader, source description); default to this script's repository."""
    if source is None:
        base = Path(__file__).resolve().parent
        return DirectorySource(base), f"repository checkout: {base}"
    source = source.expanduser().resolve()
    if source.is_dir():
        return DirectorySource(source), f"directory checkout: {source}"
    if source.is_file() and source.suffix.lower() == ".zip":
        return zipfile.ZipFile(source), f"ZIP archive: {source}"
    raise FileNotFoundError(
        f"Source must be a repository/plugin directory or a .zip archive: {source}"
    )

def convert_mcp(raw: bytes) -> dict:
    """Convert Claude Code .mcp.json entries to native OpenCode V2 mcp.servers entries."""
    source = json.loads(raw.decode("utf-8"))
    servers = source.get("mcpServers", {})
    if not isinstance(servers, dict):
        raise ValueError(".mcp.json mcpServers must be an object")
    out = {}
    for name, cfg in servers.items():
        if not isinstance(cfg, dict) or not isinstance(cfg.get("command"), str):
            raise ValueError(f"Unsupported MCP definition for {name!r}; expected command-based server")
        command = [cfg["command"], *[str(a) for a in cfg.get("args", [])]]
        entry = {
            "type": "local",
            "command": command,
            "disabled": not bool(cfg.get("enabled", True)),
        }
        if isinstance(cfg.get("env"), dict):
            entry["environment"] = cfg["env"]
        if isinstance(cfg.get("cwd"), str):
            entry["cwd"] = cfg["cwd"]
        if isinstance(cfg.get("timeout"), (int, float)):
            entry["timeout"] = {"catalog": cfg["timeout"], "execution": cfg["timeout"]}
        out[name] = entry
    return out

def rewrite_claude_md_reference(text: str) -> str:
    """Rewrite Claude-specific instruction-file names to their OpenCode equivalents."""
    text = re.sub(r"CLAUDE\.md", "AGENTS.md", text, flags=re.IGNORECASE)
    # Resource templates such as claude-md-template.md are also renamed.
    return re.sub(r"(?i)claude-md", "agents-md", text)

def normalize_claude_md_paths(files: dict[Path, bytes]) -> dict[Path, bytes]:
    """Rewrite textual references and rename copied CLAUDE.md/template resources safely."""
    normalized: dict[Path, bytes] = {}
    for path, data in files.items():
        new_parts = []
        for part in path.parts:
            if part.lower() == "claude.md":
                new_parts.append("AGENTS.md")
            else:
                new_parts.append(re.sub(r"(?i)claude-md", "agents-md", part))
        new_path = Path(*new_parts)
        if new_path in normalized:
            raise ValueError(f"Claude instruction filename rename collides with an existing file: {new_path}")
        if path.suffix.lower() in TEXT_EXTS:
            try:
                data = rewrite_claude_md_reference(data.decode("utf-8")).encode("utf-8")
            except UnicodeDecodeError:
                pass
        normalized[new_path] = data
    return normalized

def adapt_text(text: str, skill_map: dict[str, str], agent_names: set[str], warnings: list[str], where: str, command_map: dict[str, str] | None = None) -> str:
    # Special case first: Claude task dependency API has no direct OpenCode todo equivalent.
    text = re.sub(r"\bTaskUpdate\s+addBlockedBy\b", "record dependency edges in orchestrator-state.yml and refresh the full OpenCode todo list using todowrite", text)
    text = re.sub(r"Call `?TaskList`? to find existing task group items from the planner\. If found, use them\. If not, create them with `?TaskCreate`? for each task group \(when the planner created none\)\.", "Check orchestrator-state.yml and implementation-plan.md for existing task-group items. If none exist, create all task-group todos in one full-list todowrite call.", text)
    text = re.sub(r"All group tasks are `?completed`? via `?TaskList`? \(cross-validate against markdown checkboxes\)\.", "Verify all group tasks against orchestrator-state.yml and markdown checkboxes.", text)
    # Convert Claude slash-command references to native OpenCode command IDs,
    # or to skill/agent instructions when the source reference is not a command.
    command_map = command_map or {}
    command_re = re.compile(r"(?<!\w)/maister:([a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)*)")
    def command_sub(m):
        name = m.group(1).lower()
        if name in command_map:
            return f"/{command_map[name]}"
        if "maister:" + name in command_map:
            return f"/{command_map['maister:' + name]}"
        if name in skill_map:
            target = skill_map[name]
            return f"the OpenCode skill `{target}` (load it with the `skill` tool)"
        if "maister:" + name in skill_map:
            target = skill_map["maister:" + name]
            return f"the OpenCode skill `{target}` (load it with the `skill` tool)"
        if name in skill_map.values(): return f"the OpenCode skill `{name}` (load it with the `skill` tool)"
        if name in agent_names: return f"the OpenCode `maister-{name}` subagent (delegate with the `subagent` tool)"
        if name == "work":
            return "the source Maister `work` command (intentionally excluded from this OpenCode conversion)"
        warnings.append(f"{where}: source slash command /maister:{name} has no matching converted command, skill, or agent")
        return f"unresolved Maister command '{name}'"
    text = command_re.sub(command_sub, text)

    # The command's own examples commonly use the un-namespaced Claude alias, e.g. /work.
    # Rewrite only known command aliases, not arbitrary filesystem paths.
    for alias, target in sorted(command_map.items(), key=lambda item: -len(item[0])):
        if ":" in alias or alias.startswith("maister-"):
            continue
        text = re.sub(
            r"(?<![A-Za-z0-9_./-])/" + re.escape(alias) + r"(?![A-Za-z0-9_-])",
            "/" + target,
            text,
        )

    # Rename skill IDs in one pass, so a rewritten ID is never matched again (no maister-maister-).
    # Keys are longest first; a match needs no letter, digit, `_` or `-` beside it, so ordinary
    # words and task folders such as `.maister/tasks/research/` are never renamed.
    if skill_map:
        skill_id_re = re.compile(
            r"(?<![A-Za-z0-9_-])(?:" + "|".join(re.escape(k) for k in sorted(skill_map, key=len, reverse=True)) + r")(?![A-Za-z0-9_-])"
        )
        text = skill_id_re.sub(lambda m: skill_map[m.group(0)], text)
    for name in sorted(agent_names, key=len, reverse=True):
        text = text.replace(f"maister:{name}", "maister-" + name)
    # Prefix every known agent ID in text, including prose/code references and agent values.
    # Replace longest names first and only at identifier boundaries to avoid partial matches.
    for name in sorted(agent_names, key=len, reverse=True):
        text = re.sub(r"(?<![A-Za-z0-9_-])" + re.escape(name) + r"(?![A-Za-z0-9_-])", "maister-" + name, text)
    text = re.sub(r"/maister:\*", "Maister slash command", text)
    text = re.sub(r"maister:\*", "Maister skill/command namespace", text)

    # Map Claude Code workflow tools to actual OpenCode tools or explicit manual fallbacks.
    replacements = [
        (r"\bAskUserQuestion\b", "question"),
        (r"\bTaskCreate\b", "todowrite"),
        (r"\bTaskUpdate\b", "todowrite"),
        (r"\bTaskList\b", "workflow state file and markdown plan checkboxes"),
        (r"\bTaskGet\b", "workflow state file and markdown plan checkboxes"),
        (r"\bEnterPlanMode\b", "Maister written planning phase (do not switch to the built-in Plan agent)"),
        (r"\bExitPlanMode\b", "explicit user approval gate after presenting the plan"),
    ]
    for pattern, replacement in replacements: text = re.sub(pattern, replacement, text)
    # IMPORTANT: Do not collapse multi-line workflow sections. Earlier versions used
    # broad multi-line substitutions here and accidentally deleted substantial parts
    # of skills such as implementation-verifier. Preserve every task item and explain
    # native OpenCode todo limitations in-place instead.
    text = re.sub(
        r"(?m)^([ \t]*- `?)subject(`?:)",
        r"\1content (native OpenCode todo field; preserve original subject as workflow metadata)\2",
        text,
    )
    text = re.sub(
        r"(?m)^([ \t]*- `?)description(`?:)",
        r"\1acceptance criteria (store as workflow metadata; not a native todo field)\2",
        text,
    )
    text = re.sub(
        r"(?m)^([ \t]*- `?)activeForm(`?:)",
        r"\1activeForm (workflow metadata; not a native todo field)\2",
        text,
    )
    text = re.sub(
        r"(?m)^([ \t]*- )Subject:",
        r"\1Todo content (keep subject text; native field is content):",
        text,
    )
    text = re.sub(
        r"(?m)^([ \t]*- )activeForm:",
        r"\1Workflow active-form metadata (not a native todo field):",
        text,
    )
    # Native OpenCode todo items support content/status/priority only. Preserve other requested metadata in state files.
    text = re.sub(r"metadata:\s*\{([^}]+)\}", r"record metadata {\1} in orchestrator-state.yml (not a native todo field)", text)
    text = re.sub(r"owner:\s*([\"'][^\"']+[\"'])", r"record owner \1 in orchestrator-state.yml (not a native todo field)", text)
    # OpenCode todowrite replaces the complete list; create all items in one full-list call.
    text = re.sub(r"For each task group, call `?todowrite`?", "Create one todo item per task group in a single full-list `todowrite` call", text, flags=re.I)
    text = re.sub(r"One `?todowrite`? per task group", "One todo item per task group, created in the full-list `todowrite` call", text, flags=re.I)
    text = re.sub(r"use `?todowrite`? for all phases", "create all phase items in one full-list `todowrite` call", text, flags=re.I)
    text = re.sub(r"create them with `?todowrite`? for each task group", "create all task-group items in one full-list `todowrite` call", text, flags=re.I)

    # Clean up sentences whose grammar changed when TaskList was mapped to durable files.
    text = re.sub(r"Call `?workflow state file and markdown plan checkboxes`? to find existing task group items from the planner\. If found, use them\. If not, create them with `?todowrite`? for each task group \(when the planner created none\)\.", "Check orchestrator-state.yml and implementation-plan.md for existing task-group items. If none exist, create all task-group todos in one full-list `todowrite` call.", text)
    text = re.sub(r"All group tasks are `completed` via `workflow state file and markdown plan checkboxes` \(cross-validate against markdown checkboxes\)", "Verify all group tasks are completed by checking orchestrator-state.yml and markdown checkboxes", text)
    text = re.sub(r"Set dependencies with `record dependency edges[^`]*` mirroring the plan's dependency chain:", "Record dependency edges in orchestrator-state.yml, mirroring the plan's dependency chain; refresh the complete todo list using `todowrite` after status changes:", text)
    text = re.sub(r"One `OpenCode todowrite tool` per task group", "One todo item per task group, created in a single full-list `todowrite` call", text)
    # Claude ecosystem commonly writes this built-in agent with YAML, quoted YAML,
    # or key=value syntax. Normalize all of those forms to OpenCode V2's `general`.
    # Keep matching narrow: only rewrite the value of an `agent` field/argument.
    text = re.sub(
        r"(\bagent\s*[:=]\s*)([\"'`]?)(general-purpose)\2",
        lambda m: m.group(1) + m.group(2) + "general" + m.group(2),
        text,
        flags=re.I,
    )

    # Claude's Task-tool wording in every form becomes OpenCode's subagent tool.
    for pattern, replacement in [
        (r"`Task`\s+tool(?=-use\b)", "subagent tool"),
        (r"`Task`\s+tool", "OpenCode subagent tool"),
        (r"\bSkill/Task(?=\s+tools?\b)", "skill/subagent"),
        (r"`Task`\s+call", "subagent call"),
        (r"\bTask\s+(?=(?:tools|calls?|prompt)\b)", "subagent "),
        (r"\bone-Task-per-turn\b", "one-subagent-per-turn"),
    ]:
        text = re.sub(pattern, replacement, text)
    # Claude's background flag has no OpenCode equivalent; the session rules hold the long-command rule.
    text = re.sub(r"`?\brun_in_background\b(?:\s*[:=]\s*true)?`?", "in the background (see the long-command rule)", text)
    # The plugin root becomes a placeholder the installers replace; quote it where it opens a shell argument.
    text = re.sub(r"(?<=[\s=])" + CLAUDE_PLUGIN_ROOT_RE.pattern + r"([^\s`\"']*)",
                  lambda m: f'"{PLUGIN_ROOT_PLACEHOLDER}{m.group(1)}"', text)
    text = CLAUDE_PLUGIN_ROOT_RE.sub(PLUGIN_ROOT_PLACEHOLDER, text)
    text = re.sub(r"\$\{?CLAUDE_PROJECT_DIR\}?", "the project root", text)

    # Replace references to Claude Code's named built-in tools only in tool contexts, not ordinary English.
    for old, new in [("Read", "read"), ("Write", "write"), ("Edit", "edit"), ("Bash", "shell"), ("Glob", "glob"), ("Grep", "grep"), ("WebSearch", "websearch"), ("WebFetch", "webfetch"), ("Skill", "skill"), ("Task", "subagent")]:
        text = re.sub(r"\b" + old + r"\s+tool\b", f"OpenCode {new} tool", text, flags=re.I)
    text = re.sub(r"\bUse Glob\b", "Use OpenCode glob tool", text)
    text = re.sub(r"\bUse Grep\b", "Use OpenCode grep tool", text)
    text = re.sub(r"\bUse Edit tool\b", "Use OpenCode edit tool", text)
    text = re.sub(r"\bUse (?:Read|Write|Bash) tool\b", lambda m: "Use OpenCode " + m.group(0).split()[1].lower() + " tool", text)
    text = re.sub(r"\bTask\(([A-Za-z0-9_-]+)\)", r"OpenCode subagent delegation for \1", text)

    # V2 subagent tool accepts `agent`, not Claude Task `subagent_type`.
    # Normalize the key FIRST, then its built-in agent values (Explore, general-purpose).
    # Doing this in the opposite order leaves `subagent_type: "Explore"` behind.
    text = re.sub(r"\bsubagent_type\b", "agent", text)
    # Claude's built-in Explore agent becomes OpenCode's built-in `explore` subagent.
    # Only the agent value and "Explore (sub)agent(s)" change; prose such as "Explore the codebase" stays.
    text = re.sub(r"(\bagent\s*[:=]\s*)([\"'`]?)Explore\2(?![A-Za-z0-9_-])",
                  lambda m: m.group(1) + m.group(2) + "explore" + m.group(2), text)
    text = re.sub(r"\b(?:built-in\s+)?Explore\s+(?:sub)?agent(s?)\b",
                  lambda m: "built-in `explore` subagent" + m.group(1), text)
    text = re.sub(
        r"(\bagent\s*[:=]\s*)([\"'`]?)(general-purpose)\2",
        lambda m: m.group(1) + m.group(2) + "general" + m.group(2),
        text,
        flags=re.I,
    )
    text = re.sub(r"OpenCode subagent tool", "OpenCode subagent tool", text, flags=re.I)
    text = re.sub(r"\bsubagent tool\b", "subagent tool", text, flags=re.I)
    text = re.sub(r"\bsubagent delegation\b", "subagent delegation", text, flags=re.I)
    # Final reference pass catches IDs introduced by earlier semantic rewrites.
    for name in sorted(agent_names, key=len, reverse=True):
        text = re.sub(r"(?<![A-Za-z0-9_-])" + re.escape(name) + r"(?![A-Za-z0-9_-])", "maister-" + name, text)
    return text

# A `maister-<kebab>` token with no letter, digit, `.`, `_` or `-` before it names a skill, agent or command.
MAISTER_ID_RE = re.compile(r"(?<![A-Za-z0-9._-])maister-[a-z0-9]+(?:-[a-z0-9]+)*")
# Non-ID `maister-*` names the converter writes itself into scanned files, one comment per entry;
# validate() accepts them as known IDs. The first clean conversion writes none into agents,
# commands, skills or AGENTS.md (the plugin folder `maister-compatibility` is not scanned).
MAISTER_ID_ALLOWLIST = frozenset({
})

def validate(bundle: Path, expected_agents: int, expected_skills: int, expected_commands: int) -> list[str]:
    errors = []
    agents = sorted((bundle / "agents").glob("*.md"))
    skills = sorted((bundle / "skills").glob("*/SKILL.md"))
    commands = sorted((bundle / "commands").rglob("*.md"))
    if len(agents) != expected_agents: errors.append(f"Agent count mismatch: expected {expected_agents}, got {len(agents)}")
    if len(skills) != expected_skills: errors.append(f"Skill count mismatch: expected {expected_skills}, got {len(skills)}")
    if len(commands) != expected_commands: errors.append(f"Command count mismatch: expected {expected_commands}, got {len(commands)}")
    for p in agents:
        s = p.read_text(encoding="utf-8"); fm, _ = parse_frontmatter(s)
        if not p.stem.startswith("maister-"): errors.append(f"Agent ID is missing maister- prefix: {p}")
        if not FM_RE.match(s): errors.append(f"Agent lacks frontmatter: {p}")
        if not fm.get("description"): errors.append(f"Agent lacks description: {p}")
        if fm.get("mode") != "subagent": errors.append(f"Agent mode is not subagent: {p}")
        if "color" in fm: errors.append(f"Agent color must be omitted so OpenCode uses its default: {p}")
        header = FM_RE.match(s).group(1) if FM_RE.match(s) else ""
        if re.search(r"^model:\s*inherit\s*$", header, re.M): errors.append(f"Source model: inherit should be omitted so OpenCode inherits active model: {p}")
    for p in skills:
        s = p.read_text(encoding="utf-8"); fm, _ = parse_frontmatter(s)
        if not p.parent.name.startswith("maister-"): errors.append(f"Skill ID is missing maister- prefix: {p}")
        if not FM_RE.match(s): errors.append(f"Skill lacks frontmatter: {p}")
        if fm.get("name") != p.parent.name: errors.append(f"Skill name must match directory: {p}")
        if not SKILL_RE.fullmatch(fm.get("name", "")): errors.append(f"Invalid skill name: {p}")
        if not 1 <= len(fm.get("description", "")) <= 1024: errors.append(f"Missing/invalid skill description: {p}")
    for p in commands:
        s = p.read_text(encoding="utf-8"); fm, body = parse_frontmatter(s)
        if not p.stem.startswith("maister-"): errors.append(f"Command ID is missing maister- prefix: {p}")
        if not FM_RE.match(s): errors.append(f"Command lacks frontmatter: {p}")
        if not fm.get("description"): errors.append(f"Command lacks description: {p}")
        if body.split("\n", 1)[0] != command_marker(p.stem):
            errors.append(f"Command text does not start with its version marker {command_marker(p.stem)}: {p}")
    try:
        config = json.loads((bundle / "opencode.json").read_text(encoding="utf-8"))
        if config.get("experimental", {}).get("todo") is not True:
            errors.append("V2 config must enable experimental.todo for Maister todowrite workflows")
        if config.get("experimental", {}).get("subagent_depth", 0) < 2:
            errors.append("V2 config must set experimental.subagent_depth >= 2 for nested Maister delegation")
        # The shape OpenCode 2.5.1 reads (probe P6): mcp.servers.<name>; the converter writes local servers only.
        if "mcpServers" in config:
            errors.append("V2 MCP servers must be nested under mcp.servers, not mcpServers")
        if "mcp" in config:
            mcp = config["mcp"]
            if not isinstance(mcp, dict) or not isinstance(mcp.get("servers"), dict) or set(mcp) - {"servers", "timeout"}:
                errors.append("V2 MCP servers must be nested under mcp.servers")
            else:
                for name, server in mcp["servers"].items():
                    command = server.get("command") if isinstance(server, dict) else None
                    if not (isinstance(command, list) and command and server.get("type") == "local"):
                        errors.append(f"V2 MCP server {name!r} must have type local and a command list")
    except Exception as e:
        errors.append(f"Invalid opencode.json: {e}")
    plugin = bundle / "plugins/maister-compatibility/index.ts"
    if not plugin.is_file():
        errors.append("Missing Maister V2 compatibility plugin")
    else:
        plugin_text = plugin.read_text(encoding="utf-8")
        if plugin_text.split("\n", 1)[0] != SIDE_BY_SIDE_MARKER:
            errors.append(f"V2 plugin does not start with its marker comment {SIDE_BY_SIDE_MARKER}: {plugin}")
        required_markers = [
            'import { Plugin } from "@opencode/plugin"',
            "Plugin.define({",
            'ctx.session.hook("context"',
            'ctx.session.hook("compaction"',
            'ctx.permission.hook("evaluate"',
            'shouldGuardAgent(event.agent)',
            'ctx.shell.hook("create.before"',
            'ctx.tool.hook("execute.after"',
            'event.action === "question"',
            'ctx.event.subscribe()',
            'DESTRUCTIVE_GUARD_EXEMPT_AGENTS',
            'FIRST action',
            'MANDATORY GATE',
        ]
        if AUTO_CONTINUE_BUILT:
            required_markers += [AUTO_CONTINUE_MARKER, "ctx.session.prompt(", '"session.execution.succeeded"']
        for marker in required_markers:
            if marker not in plugin_text:
                errors.append(f"V2 plugin missing required API marker {marker}: {plugin}")
        for marker in [
            "experimental.chat.system.transform",
            "tool.execute.before",
            "experimental.session.compacting",
            "@opencode-ai/plugin",
        ]:
            if marker in plugin_text:
                errors.append(f"V1 plugin API remains in V2 plugin ({marker}): {plugin}")
    # Known Claude-specific tool identifiers must not remain in active instructions (excluding report and installer).
    active = [*agents, *commands, *[p for p in (bundle / "skills").rglob("*") if p.is_file() and p.suffix.lower() in TEXT_EXTS], bundle / "AGENTS.md"]
    for p in active:
        txt = p.read_text(encoding="utf-8", errors="replace")
        for token in CLAUDE_TOOL_TOKENS:
            if re.search(r"\b" + token + r"\b", txt): errors.append(f"Unmapped Claude-only tool reference {token}: {p}")
        if re.search(r"CLAUDE\.md|claude-md", txt, re.IGNORECASE): errors.append(f"Stale Claude instruction filename reference; use AGENTS.md / agents-md-template.md: {p}")
        if "/maister:" in txt: errors.append(f"Unconverted Maister slash-command reference: {p}")
    # Known conversion defects, each reported at its file and line.
    known_ids = {p.parent.name for p in skills} | {p.stem for p in agents} | {p.stem for p in commands} | MAISTER_ID_ALLOWLIST
    line_checks = [
        (re.compile(r"maister-maister-"), "Doubled maister- prefix"),
        (re.compile(r"\bsubagent_type\b"), "Claude Task subagent_type field remains in V2 instructions"),
        (TASK_TOOL_WORDING_RE, "Claude Task tool wording remains in V2 instructions"),
        (re.compile(r"\brun_in_background\b"), "Claude run_in_background remains in V2 instructions"),
        (CLAUDE_VARIABLE_RE, "Claude Code variable remains in V2 instructions"),
    ]
    for p in active:
        where = p.relative_to(bundle)
        for no, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            for rx, message in line_checks:
                m = rx.search(line)
                if m: errors.append(f"{message} ({m.group(0)!r}): {where}:{no}")
            for m in MAISTER_ID_RE.finditer(line):
                if m.group(0) not in known_ids:
                    errors.append(f"Unknown Maister ID {m.group(0)!r} (no emitted skill, agent or command): {where}:{no}")
    for root in (bundle / "skills", bundle / "converted-source"):
        if not root.exists():
            continue
        for p in root.rglob("*"):
            if p.is_file() and p.suffix.lower() in TEXT_EXTS and p.name != Path(__file__).name:
                txt = p.read_text(encoding="utf-8", errors="replace")
                if re.search(r"CLAUDE\.md|claude-md", txt, re.IGNORECASE):
                    errors.append(f"Stale Claude instruction filename reference; use AGENTS.md / agents-md-template.md: {p}")
                if p.name.lower() == "claude.md" or "claude-md" in p.name.lower():
                    errors.append(f"Copied Claude instruction template was not renamed to AGENTS equivalent: {p}")
    known_agents = {p.stem for p in agents}
    for p in active:
        where = p.relative_to(bundle)
        for no, line in enumerate(p.read_text(encoding="utf-8", errors="replace").splitlines(), 1):
            # Case-sensitive: Claude's `Explore` is refused, OpenCode's built-in `explore` accepted.
            for match in re.finditer(r"\bagent\s*[:=]\s*[\"'`]?([A-Za-z][A-Za-z0-9_-]+)", line):
                agent_id = match.group(1)
                if agent_id in {"valid", "choose", "installed", "from", "the", "id", "selected"}: continue
                if agent_id not in known_agents | {"build", "plan", "general", "explore"}:
                    errors.append(f"Unknown agent {agent_id!r}: {where}:{no}")
    return errors

INSTALL_PS1 = r'''param([switch]$Force)
# Install the Maister bundle into the global OpenCode configuration (Windows PowerShell 5.1+ or PowerShell 7).
# Installed maister-* agents, skills, commands and the plugin are always replaced, after a dated backup
# under ~/.opencode-maister-backup-<yyyyMMdd-HHmmss>. -Force only replaces conflicting values in opencode.json.
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$token = '@MAISTER_PLACEHOLDER@'
$configBase = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $HOME '.config' }
$dst = [IO.Path]::GetFullPath((Join-Path $configBase 'opencode'))
if ($dst.IndexOfAny([char[]]@('"', '$', '`')) -ge 0) {
  throw "The OpenCode configuration folder '$dst' holds a double quote, a dollar sign or a backtick. Installed skills name this folder inside double-quoted shell commands, so set XDG_CONFIG_HOME to a folder without them. Nothing was changed."
}
# The configuration folder as installed skills name it: forward slashes work in every shell OpenCode runs.
$configForText = $dst.Replace([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar)
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = $null
$utf8 = [System.Text.UTF8Encoding]::new($false)

# Compatible with Windows PowerShell 5.1 and PowerShell 7.
function Get-RelativePathCompat([string]$basePath, [string]$targetPath) {
  $baseFull = [IO.Path]::GetFullPath($basePath).TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
  $targetFull = [IO.Path]::GetFullPath($targetPath)
  if (-not $targetFull.StartsWith($baseFull, [StringComparison]::OrdinalIgnoreCase)) {
    throw "Path '$targetFull' is not inside '$baseFull'."
  }
  return $targetFull.Substring($baseFull.Length)
}

function ConvertTo-HashtableCompat($value) {
  if ($null -eq $value) { return $null }
  if ($value -is [System.Collections.IDictionary]) {
    $result = [ordered]@{}
    foreach ($key in $value.Keys) { $result[$key] = ConvertTo-HashtableCompat $value[$key] }
    return $result
  }
  if ($value -is [PSCustomObject]) {
    $result = [ordered]@{}
    foreach ($property in $value.PSObject.Properties) { $result[$property.Name] = ConvertTo-HashtableCompat $property.Value }
    return $result
  }
  if (($value -is [System.Collections.IEnumerable]) -and -not ($value -is [string])) {
    $result = @()
    foreach ($item in $value) { $result += ,(ConvertTo-HashtableCompat $item) }
    return ,$result
  }
  return $value
}

# The JSON text with its // and /* */ comments blanked out, and whether it held any.
function Get-JsonWithoutComments([string]$text) {
  $out = New-Object System.Text.StringBuilder
  $inString = $false; $escaped = $false; $found = $false; $i = 0
  while ($i -lt $text.Length) {
    $c = $text[$i]
    $next = if ($i + 1 -lt $text.Length) { $text[$i + 1] } else { [char]0 }
    if ($inString) {
      if ($escaped) { $escaped = $false } elseif ($c -eq [char]92) { $escaped = $true } elseif ($c -eq [char]34) { $inString = $false }
      [void]$out.Append($c); $i++; continue
    }
    if ($c -eq [char]34) { $inString = $true; [void]$out.Append($c); $i++; continue }
    if ($c -eq [char]47 -and $next -eq [char]47) {
      $found = $true
      while ($i -lt $text.Length -and $text[$i] -ne [char]10) { $i++ }
      continue
    }
    if ($c -eq [char]47 -and $next -eq [char]42) {
      $found = $true
      $close = $text.IndexOf('*/', $i + 2)
      $i = if ($close -lt 0) { $text.Length } else { $close + 2 }
      [void]$out.Append(' '); continue
    }
    [void]$out.Append($c); $i++
  }
  return @{ Text = $out.ToString(); HadComments = $found }
}

function Test-ReparsePoint([string]$path) {
  if (-not (Test-Path -LiteralPath $path)) { return $false }
  return [bool]((Get-Item -LiteralPath $path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)
}

# Every path this installer removes or overwrites lies inside the configuration folder, reached through no link.
function Assert-Inside([string]$path, [switch]$Overwrite) {
  $null = Get-RelativePathCompat $dst $path
  $parent = Split-Path -Parent ([IO.Path]::GetFullPath($path))
  while ($parent -and $parent.Length -gt $dst.Length) {
    if (Test-ReparsePoint $parent) { throw "Refusing to change '$path': '$parent' is a link, so the path may lie outside '$dst'. Nothing was changed." }
    $parent = Split-Path -Parent $parent
  }
  if ($Overwrite -and (Test-ReparsePoint $path)) { throw "Refusing to overwrite '$path': it is a link, so it may lie outside '$dst'. Nothing was changed." }
}

function Backup-Path([string]$path) {
  if (Test-Path -LiteralPath $path) {
    if (-not $script:backup) {
      $base = Join-Path $HOME ".opencode-maister-backup-$stamp"
      $candidate = $base; $n = 0
      while (Test-Path -LiteralPath $candidate) { $n++; $candidate = "$base-$n" }
      New-Item -ItemType Directory -Path $candidate | Out-Null
      $script:backup = $candidate
    }
    $rel = Get-RelativePathCompat $dst $path
    $to = Join-Path $script:backup $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null
    Copy-Item -LiteralPath $path -Destination $to -Recurse -Force
  }
}

# Removes a link itself, never what it points to.
function Remove-Managed([string]$path) {
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
    if ($item.PSIsContainer) { [IO.Directory]::Delete($path, $false) } else { [IO.File]::Delete($path) }
  } elseif ($item.PSIsContainer) { Remove-Item -LiteralPath $path -Recurse -Force }
  else { Remove-Item -LiteralPath $path -Force }
}

# --- Checks. Nothing is changed until all of them pass. ---
foreach ($need in @('agents', 'skills', 'commands', 'AGENTS.md', 'opencode.json')) {
  if (-not (Test-Path -LiteralPath (Join-Path $src $need))) { throw "The bundle is incomplete: '$need' is missing in '$src'. Nothing was changed." }
}
$pluginFrom = Join-Path (Join-Path $src 'plugins') 'maister-compatibility'
if (-not (Test-Path -LiteralPath (Join-Path $pluginFrom 'index.ts'))) { throw "The bundle is incomplete: the maister-compatibility plugin is missing in '$src'. Nothing was changed." }
if ((Test-Path -LiteralPath $dst) -and -not (Test-Path -LiteralPath $dst -PathType Container)) { throw "'$dst' is not a folder. Nothing was changed." }

# The installed Maister set: backed up, then removed, before the new set is copied.
$agentsDir = Join-Path $dst 'agents'
$skillsDir = Join-Path $dst 'skills'
$commandsDir = Join-Path $dst 'commands'
$pluginsDir = Join-Path $dst 'plugins'
$managed = @()
if (Test-Path -LiteralPath $agentsDir) { $managed += @(Get-ChildItem -LiteralPath $agentsDir -Filter 'maister-*.md' -File -Force | ForEach-Object { $_.FullName }) }
if (Test-Path -LiteralPath $skillsDir) { $managed += @(Get-ChildItem -LiteralPath $skillsDir -Filter 'maister-*' -Directory -Force | ForEach-Object { $_.FullName }) }
if (Test-Path -LiteralPath $commandsDir) { $managed += @(Get-ChildItem -LiteralPath $commandsDir -Filter 'maister-*.md' -File -Recurse -Force | ForEach-Object { $_.FullName }) }
# plugins/maister-compatibility* also takes the flat-file plugin an earlier converter revision wrote.
if (Test-Path -LiteralPath $pluginsDir) { $managed += @(Get-ChildItem -LiteralPath $pluginsDir -Filter 'maister-compatibility*' -Force | ForEach-Object { $_.FullName }) }
foreach ($path in $managed) { Assert-Inside $path }

# The new set, with the place each part goes.
$copies = @()
Get-ChildItem -LiteralPath (Join-Path $src 'agents') -Filter '*.md' -File | ForEach-Object { $copies += ,@($_.FullName, (Join-Path $agentsDir $_.Name)) }
Get-ChildItem -LiteralPath (Join-Path $src 'skills') -Directory | ForEach-Object { $copies += ,@($_.FullName, (Join-Path $skillsDir $_.Name)) }
$commandsSource = Join-Path $src 'commands'
Get-ChildItem -LiteralPath $commandsSource -Filter '*.md' -File -Recurse | ForEach-Object {
  $copies += ,@($_.FullName, (Join-Path $commandsDir (Get-RelativePathCompat $commandsSource $_.FullName)))
}
$copies += ,@($pluginFrom, (Join-Path $pluginsDir 'maister-compatibility'))
foreach ($copy in $copies) {
  Assert-Inside $copy[1]
  if ((Test-Path -LiteralPath $copy[1]) -and ($managed -notcontains $copy[1])) { $managed += $copy[1] }
}

# Global AGENTS.md: the marked Maister section is replaced in place; the rest of the file is kept.
$agentsFrom = Join-Path $src 'AGENTS.md'
$agentsTo = Join-Path $dst 'AGENTS.md'
Assert-Inside $agentsTo -Overwrite
$markerStart = '<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->'
$markerEnd = '<!-- END MAISTER OPENCODE COMPATIBILITY -->'
$section = $markerStart + "`r`n" + ([IO.File]::ReadAllText($agentsFrom)).Trim() + "`r`n" + $markerEnd
$existing = if (Test-Path -LiteralPath $agentsTo) { [IO.File]::ReadAllText($agentsTo) } else { '' }
$starts = [regex]::Matches($existing, [regex]::Escape($markerStart)).Count
$ends = [regex]::Matches($existing, [regex]::Escape($markerEnd)).Count
$from = $existing.IndexOf($markerStart, [StringComparison]::Ordinal)
$to = if ($from -ge 0) { $existing.IndexOf($markerEnd, $from, [StringComparison]::Ordinal) } else { -1 }
if ($starts -ne $ends -or $starts -gt 1 -or ($starts -eq 1 -and $to -lt 0)) {
  throw "'$agentsTo' holds an incomplete or repeated Maister section. Fix its markers by hand, then run the installer again. Nothing was changed."
}
if ($starts -eq 1) { $mergedAgents = $existing.Substring(0, $from) + $section + $existing.Substring($to + $markerEnd.Length) }
elseif ($existing.Trim()) { $mergedAgents = $existing.TrimEnd() + "`r`n`r`n" + $section + "`r`n" }
else { $mergedAgents = $section + "`r`n" }

# The global configuration file, picked as OpenCode does: opencode.json, then opencode.jsonc.
$configTo = Join-Path $dst 'opencode.json'
$configJsonc = Join-Path $dst 'opencode.jsonc'
if (-not (Test-Path -LiteralPath $configTo) -and (Test-Path -LiteralPath $configJsonc)) { $configTo = $configJsonc }
Assert-Inside $configTo -Overwrite
$incomingConfig = ConvertTo-HashtableCompat ([IO.File]::ReadAllText((Join-Path $src 'opencode.json')) | ConvertFrom-Json)
$wanted = [ordered]@{}
if ($incomingConfig.Contains('mcp') -and $incomingConfig.mcp.Contains('servers')) { $wanted['mcp'] = [ordered]@{ servers = $incomingConfig.mcp.servers } }
$wanted['experimental'] = [ordered]@{ todo = $incomingConfig.experimental.todo; subagent_depth = $incomingConfig.experimental.subagent_depth }
$configExists = Test-Path -LiteralPath $configTo
$hadComments = $false
if ($configExists) {
  $parsed = Get-JsonWithoutComments ([IO.File]::ReadAllText($configTo))
  $hadComments = $parsed.HadComments
  try { $currentObject = $parsed.Text | ConvertFrom-Json }
  catch { throw "'$configTo' is not valid JSON ($($_.Exception.Message)). Fix it, then run the installer again. Nothing was changed." }
  if (-not ($currentObject -is [PSCustomObject])) { throw "'$configTo' must hold a JSON object. Nothing was changed." }
  $current = ConvertTo-HashtableCompat $currentObject
} else {
  $current = [ordered]@{ '$schema' = 'https://opencode.ai/config.json' }
}
$before = $current | ConvertTo-Json -Depth 50

# Merge only the MCP server entries and the two experimental settings; every other key stays as it is.
$conflicts = @()
if ($wanted.Contains('mcp')) {
  if (-not $current.Contains('mcp') -or -not ($current.mcp -is [System.Collections.IDictionary])) { $current['mcp'] = [ordered]@{} }
  if (-not $current.mcp.Contains('servers') -or -not ($current.mcp.servers -is [System.Collections.IDictionary])) { $current.mcp['servers'] = [ordered]@{} }
  foreach ($name in $wanted.mcp.servers.Keys) {
    if ($current.mcp.servers.Contains($name) -and ($current.mcp.servers[$name] | ConvertTo-Json -Depth 50 -Compress) -ne ($wanted.mcp.servers[$name] | ConvertTo-Json -Depth 50 -Compress) -and -not $Force) {
      $conflicts += "MCP server '$name' already exists with different settings"
    } else { $current.mcp.servers[$name] = $wanted.mcp.servers[$name] }
  }
}
# Maister requires V2's opt-in todo tool and nested subagent delegation depth.
if (-not $current.Contains('experimental') -or -not ($current.experimental -is [System.Collections.IDictionary])) { $current['experimental'] = [ordered]@{} }
$requiredTodo = $wanted.experimental.todo
if ($current.experimental.Contains('todo') -and $current.experimental.todo -ne $requiredTodo -and -not $Force) {
  $conflicts += "experimental.todo is '$($current.experimental.todo)' but Maister requires '$requiredTodo'"
} else { $current.experimental['todo'] = $requiredTodo }
$requiredDepth = [int]$wanted.experimental.subagent_depth
$currentDepth = if ($current.experimental.Contains('subagent_depth')) { [int]$current.experimental.subagent_depth } else { 0 }
if ($currentDepth -lt $requiredDepth) {
  if ($currentDepth -gt 0 -and -not $Force) {
    $conflicts += "experimental.subagent_depth is '$currentDepth' but Maister requires at least '$requiredDepth'"
  } else { $current.experimental['subagent_depth'] = $requiredDepth }
}
if ($conflicts.Count) {
  throw ("'$configTo' conflicts with Maister: " + ($conflicts -join '; ') + '. Review the settings, or run again with -Force to replace them (the file is backed up first). Nothing was changed.')
}
$after = $current | ConvertTo-Json -Depth 50
$configChanged = (-not $configExists) -or ($after -cne $before)
if ($configChanged -and $hadComments) {
  Write-Host ($wanted | ConvertTo-Json -Depth 50)
  throw "'$configTo' holds comments, which this installer does not rewrite. Add the keys printed above to it by hand, then run the installer again: it then leaves the file as it is. Nothing was changed."
}

# --- Changes. A failure part-way says where the backup is, as the bash manager does. ---
try {
  New-Item -ItemType Directory -Force -Path $dst, $agentsDir, $skillsDir, $commandsDir, $pluginsDir | Out-Null
  foreach ($path in $managed) { Backup-Path $path }
  $agentsChanged = $mergedAgents -cne $existing
  if ($agentsChanged) { Backup-Path $agentsTo }
  if ($configChanged) { Backup-Path $configTo }
  foreach ($path in $managed) { if (Test-Path -LiteralPath $path) { Remove-Managed $path } }

  foreach ($copy in $copies) {
    New-Item -ItemType Directory -Force -Path (Split-Path $copy[1] -Parent) | Out-Null
    Copy-Item -LiteralPath $copy[0] -Destination $copy[1] -Recurse -Force
  }
  # Name the configuration folder where the bundle holds the placeholder, then check that none is left.
  $installed = @($copies | ForEach-Object { Get-ChildItem -LiteralPath $_[1] -Recurse -File -Force })
  foreach ($file in $installed) {
    $text = [IO.File]::ReadAllText($file.FullName)
    if ($text.Contains($token)) { [IO.File]::WriteAllText($file.FullName, $text.Replace($token, $configForText), $utf8) }
  }
  $left = @($installed | Where-Object { ([IO.File]::ReadAllText($_.FullName)).Contains($token) })
  if ($left.Count) { throw "The placeholder $token remains in: $(($left | ForEach-Object { $_.FullName }) -join ', ')." }

  if ($agentsChanged) { [IO.File]::WriteAllText($agentsTo, $mergedAgents, $utf8) }
  if ($configChanged) { [IO.File]::WriteAllText($configTo, $after, $utf8) }
} catch {
  $where = if ($backup) { " The replaced files are backed up in $backup." } else { '' }
  [Console]::Error.WriteLine("ERROR: the install stopped part-way: $($_.Exception.Message).$where")
  exit 1
}

if ($backup) { Write-Host "Backup of the replaced files: $backup" }
else { Write-Host 'Nothing needed a backup: no Maister files or settings were installed before.' }
Write-Host "Maister installed in $dst"
Write-Host "Configuration file: $configTo"
Write-Host 'Next: close OpenCode, run `opencode service restart`, then start OpenCode.'
'''.replace("@MAISTER_PLACEHOLDER@", PLUGIN_ROOT_PLACEHOLDER)

# The bash installer for Linux and macOS: a python3 check, then the embedded Python 3 manager (standard
# library only), which does the same as INSTALL_PS1. The converter writes it with mode 0755.
INSTALL_SH = r'''#!/usr/bin/env bash
# Install the Maister bundle into the global OpenCode configuration on Linux and macOS.
# Usage: bash install-maister.sh [--force]
#   --force  replace conflicting MCP server and experimental values in opencode.json (backed up first).
# Installed maister-* agents, skills, commands and the plugin are always replaced, after a dated backup
# under ~/.opencode-maister-backup-<yyyyMMdd-HHmmss>. Nothing else in the configuration folder is touched.
set -euo pipefail
if ! command -v python3 >/dev/null 2>&1 \
   || ! python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)' >/dev/null 2>&1; then
  echo "ERROR: python3 (3.8 or later) is required and was not found. Nothing was changed." >&2
  echo "On macOS, install the Command Line Tools (xcode-select --install); on Linux, install python3." >&2
  exit 1
fi
case "${BASH_SOURCE[0]}" in
  */*) SCRIPT_DIR="${BASH_SOURCE[0]%/*}" ;;
  *) SCRIPT_DIR=. ;;
esac
SCRIPT_DIR="$(cd -- "$SCRIPT_DIR" && pwd)"
exec python3 -I - "$SCRIPT_DIR" ${1+"$@"} <<'MAISTER_INSTALLER_PY'
"""The Maister installer for OpenCode on Linux and macOS, run by install-maister.sh."""
import json
import os
import shutil
import sys
import time
from pathlib import Path

TOKEN = b"@MAISTER_PLACEHOLDER@"
START = "<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->"
END = "<!-- END MAISTER OPENCODE COMPATIBILITY -->"


class Refused(Exception):
    """A check failed before any change was made."""


def without_comments(text):
    """The JSON text with its // and /* */ comments blanked out, and whether it held any."""
    out, found, in_string, escaped, i = [], False, False, False, 0
    while i < len(text):
        ch, pair = text[i], text[i:i + 2]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            out.append(ch); i += 1
        elif ch == '"':
            in_string = True; out.append(ch); i += 1
        elif pair == "//":
            found = True
            while i < len(text) and text[i] != "\n":
                i += 1
        elif pair == "/*":
            found = True
            close = text.find("*/", i + 2)
            i = len(text) if close < 0 else close + 2
            out.append(" ")
        else:
            out.append(ch); i += 1
    return "".join(out), found


def checked(root, path, overwrite=False):
    """The path, once it is known to lie inside the configuration folder. A path that is removed may be a
    link itself (the link goes, never what it points to); a path that is overwritten is followed to its end."""
    real = path.resolve() if overwrite else path.parent.resolve() / path.name
    if real != root and root not in real.parents:
        raise Refused(f"refusing to change {path}: it lies outside the OpenCode configuration folder {root}")
    return path


def merge(current, wanted, force):
    """The configuration with the Maister keys merged in, and the conflicts --force would override."""
    cfg = json.loads(json.dumps(current))
    conflicts = []
    servers_in = wanted.get("mcp", {}).get("servers", {})
    if servers_in:
        if not isinstance(cfg.get("mcp"), dict):
            cfg["mcp"] = {}
        if not isinstance(cfg["mcp"].get("servers"), dict):
            cfg["mcp"]["servers"] = {}
        servers = cfg["mcp"]["servers"]
        for name, server in servers_in.items():
            if name in servers and servers[name] != server and not force:
                conflicts.append(f"MCP server {name!r} already exists with different settings")
            else:
                servers[name] = server
    if not isinstance(cfg.get("experimental"), dict):
        cfg["experimental"] = {}
    exp, todo, depth = cfg["experimental"], wanted["experimental"]["todo"], wanted["experimental"]["subagent_depth"]
    if "todo" in exp and exp["todo"] != todo and not force:
        conflicts.append(f"experimental.todo is {exp['todo']!r} but Maister requires {todo!r}")
    else:
        exp["todo"] = todo
    have = exp.get("subagent_depth", 0)
    have = have if isinstance(have, int) and not isinstance(have, bool) else -1
    if have < depth:
        if have != 0 and not force:
            conflicts.append(f"experimental.subagent_depth is {exp.get('subagent_depth')!r} but Maister requires at least {depth}")
        else:
            exp["subagent_depth"] = depth
    return cfg, conflicts


def copy_with_folder(src, to, folder, written):
    """Copies a file or a folder, naming the configuration folder where the bundle holds the placeholder."""
    files = [src] if src.is_file() else sorted(p for p in src.rglob("*") if p.is_file())
    for p in files:
        target = to if src.is_file() else to / p.relative_to(src)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(p.read_bytes().replace(TOKEN, folder))
        shutil.copymode(p, target)
        written.append(target)


def main(argv):
    bundle, force = Path(argv[0]).resolve(), False
    for arg in argv[1:]:
        if arg != "--force":
            raise Refused(f"unknown option {arg!r}; the only option is --force")
        force = True
    home = Path.home()
    if not home.is_dir():
        raise Refused(f"the home folder {home} does not exist")
    xdg = os.environ.get("XDG_CONFIG_HOME", "")
    dst = Path(os.path.abspath(Path(xdg) / "opencode" if xdg else home / ".config" / "opencode"))
    bad = [c for c in ('"', "$", "`") if c in str(dst)]
    if bad:
        raise Refused(f"the OpenCode configuration folder {dst} holds {' and '.join(bad)}. Installed skills name this "
                      "folder inside double-quoted shell commands, so set XDG_CONFIG_HOME to a folder without them")
    for need in ("agents", "skills", "commands", "plugins/maister-compatibility/index.ts", "AGENTS.md", "opencode.json"):
        if not (bundle / need).exists():
            raise Refused(f"the bundle is incomplete: {need} is missing in {bundle}")
    if dst.exists() and not dst.is_dir():
        raise Refused(f"{dst} is not a folder")
    root = dst.resolve()

    # The installed Maister set: backed up, then removed, before the new set is copied.
    managed = []
    if (dst / "agents").is_dir():
        managed += sorted(p for p in (dst / "agents").glob("maister-*.md") if p.is_file() or p.is_symlink())
    if (dst / "skills").is_dir():
        managed += sorted(p for p in (dst / "skills").glob("maister-*") if p.is_dir() or p.is_symlink())
    if (dst / "commands").is_dir():
        managed += sorted(p for p in (dst / "commands").rglob("maister-*.md") if p.is_file() or p.is_symlink())
    if (dst / "plugins").is_dir():
        # Also takes plugins/maister-compatibility.ts, the flat-file plugin of an earlier converter revision.
        managed += sorted((dst / "plugins").glob("maister-compatibility*"))
    for p in managed:
        checked(root, p)

    # The new set, with the place each part goes.
    copies = [(p, dst / "agents" / p.name) for p in sorted((bundle / "agents").glob("*.md"))]
    copies += [(p, dst / "skills" / p.name) for p in sorted((bundle / "skills").iterdir()) if p.is_dir()]
    copies += [(p, dst / "commands" / p.relative_to(bundle / "commands")) for p in sorted((bundle / "commands").rglob("*.md"))]
    copies.append((bundle / "plugins" / "maister-compatibility", dst / "plugins" / "maister-compatibility"))
    for _, to in copies:
        checked(root, to)
        if (to.exists() or to.is_symlink()) and to not in managed:
            managed.append(to)

    # Global AGENTS.md: the marked Maister section is replaced in place; the rest of the file is kept.
    agents_to = checked(root, dst / "AGENTS.md", overwrite=True)
    section = START + "\n" + (bundle / "AGENTS.md").read_text(encoding="utf-8-sig").strip() + "\n" + END
    existing = agents_to.read_text(encoding="utf-8-sig") if agents_to.exists() else ""
    starts, ends = existing.count(START), existing.count(END)
    a = existing.find(START)
    b = existing.find(END, a) if a >= 0 else -1
    if starts != ends or starts > 1 or (starts and b < 0):
        raise Refused(f"{agents_to} holds an incomplete or repeated Maister section; fix its markers by hand, then run the installer again")
    if starts:
        merged_agents = existing[:a] + section + existing[b + len(END):]
    elif existing.strip():
        merged_agents = existing.rstrip() + "\n\n" + section + "\n"
    else:
        merged_agents = section + "\n"

    # The global configuration file, picked as OpenCode does: opencode.json, then opencode.jsonc.
    config_to = dst / "opencode.json"
    if not config_to.exists() and (dst / "opencode.jsonc").exists():
        config_to = dst / "opencode.jsonc"
    checked(root, config_to, overwrite=True)
    incoming = json.loads((bundle / "opencode.json").read_text(encoding="utf-8-sig"))
    wanted = {}
    if incoming.get("mcp", {}).get("servers"):
        wanted["mcp"] = {"servers": incoming["mcp"]["servers"]}
    wanted["experimental"] = {k: incoming["experimental"][k] for k in ("todo", "subagent_depth")}
    had_comments = False
    if config_to.exists():
        text, had_comments = without_comments(config_to.read_text(encoding="utf-8-sig"))
        try:
            current = json.loads(text)
        except ValueError as e:
            raise Refused(f"{config_to} is not valid JSON ({e}); fix it, then run the installer again")
        if not isinstance(current, dict):
            raise Refused(f"{config_to} must hold a JSON object")
    else:
        current = {"$schema": "https://opencode.ai/config.json"}
    merged, conflicts = merge(current, wanted, force)
    if conflicts:
        raise Refused(f"{config_to} conflicts with Maister: " + "; ".join(conflicts)
                      + ". Review the settings, or run again with --force to replace them (the file is backed up first)")
    config_changed = not config_to.exists() or merged != current
    if config_changed and had_comments:
        raise Refused(f"{config_to} holds comments, which this installer does not rewrite. Add these keys to it by "
                      "hand, merged with what is there, then run the installer again: it then leaves the file as it is.\n"
                      + json.dumps(wanted, indent=2))

    # Changes, in this order: back up, remove, copy, then write AGENTS.md and the configuration file.
    backup = None

    def back_up(path):
        nonlocal backup
        if backup is None:
            base = home / (".opencode-maister-backup-" + time.strftime("%Y%m%d-%H%M%S"))
            backup, n = base, 0
            while True:
                try:
                    backup.mkdir()
                    break
                except FileExistsError:
                    n += 1
                    backup = Path(f"{base}-{n}")
        to = backup / path.relative_to(dst)
        to.parent.mkdir(parents=True, exist_ok=True)
        if path.is_dir() and not path.is_symlink():
            shutil.copytree(path, to, symlinks=True)
        else:
            shutil.copy2(path, to, follow_symlinks=False)

    agents_changed = merged_agents != existing
    try:
        for p in managed:
            back_up(p)
        if agents_changed and agents_to.exists():
            back_up(agents_to)
        if config_changed and config_to.exists():
            back_up(config_to)
        for p in managed:
            if p.is_dir() and not p.is_symlink():
                shutil.rmtree(p)
            else:
                p.unlink()
        written, folder = [], str(dst).encode("utf-8")
        for src, to in copies:
            copy_with_folder(src, to, folder, written)
        left = [str(p) for p in written if TOKEN in p.read_bytes()]
        if left:
            raise RuntimeError("the placeholder remains in " + ", ".join(left))
        if agents_changed:
            agents_to.write_text(merged_agents, encoding="utf-8")
        if config_changed:
            config_to.write_text(json.dumps(merged, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    except (OSError, RuntimeError) as e:
        where = f" The replaced files are backed up in {backup}." if backup else ""
        print(f"ERROR: the install stopped part-way: {e}.{where}", file=sys.stderr)
        return 1
    print(f"Backup of the replaced files: {backup}" if backup
          else "Nothing needed a backup: no Maister files or settings were installed before.")
    print(f"Maister installed in {dst}")
    print(f"Configuration file: {config_to}" + ("" if config_changed else " (already had the Maister settings)"))
    print("Next: close OpenCode, run `opencode service restart`, then start OpenCode.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Refused as e:
        print(f"ERROR: {e}\nNothing was changed.", file=sys.stderr)
        sys.exit(2)
MAISTER_INSTALLER_PY
'''.replace("@MAISTER_PLACEHOLDER@", PLUGIN_ROOT_PLACEHOLDER)

# What OpenCode 2.5.1 was found to do, probed on 2026-12-15 with opencode/big-pickle in an isolated
# configuration: (probe, behaviour, outcome, finding). VALIDATION-REPORT prints this table.
PROBE_OUTCOMES: list[tuple[str, str, str, str]] = [
    ("P1", "A subagent call returns at once and its result arrives later", "yes",
     "The `subagent` tool returns `status: \"running\"`; the result is a `<background-result kind=\"subagent\">` message. "
     "A child that moved its own command to the background sends `state=\"running\"` first and `state=\"completed\"` later."),
    ("P2", "Turn-end, message, shell and compaction events; a plugin can prompt a session", "yes",
     "`session.execution.succeeded` ends a turn (there is no `session.idle`); `session.execution.started`, "
     "`session.inbox.enqueued`, `shell.created`, `shell.exited` and `session.compaction.ended` arrive; "
     "`ctx.session.prompt` returns the new message's id."),
    ("P3", "Default foreground wait of a shell command and what sets it", "yes",
     "`timeout` of the `create.before` shell hook, in milliseconds, 120000 by default. A command past it moves to the "
     "background and keeps running. No configuration key sets it."),
    ("P4", "Permission action of the shell tool; the guard fires for a subagent", "yes",
     "The action is `shell`; a compound command arrives split into its parts; a deny stops the subagent's call."),
    ("P5", "The plugin folder loads without a configuration entry", "yes",
     "`plugins/maister-compatibility/index.ts` loads with no `package.json` and no `plugins` entry, "
     "also as the bash installer leaves it."),
    ("P6", "MCP server nesting in the configuration", "yes",
     "`mcp.servers.<name>`; a local server has `type: \"local\"` and a `command` list."),
    ("P7", "Playwright tools are named `browser_*`", "yes, with a caveat",
     "The names are kept. A session reaches them through the Code Mode `execute` tool as `tools.playwright.browser_<name>`."),
    ("P8", "A skill's relative asset path resolves from its base directory", "yes",
     "`../maister-orchestrator-framework/assets/dashboard.html` resolves. The read asks the `external_directory` "
     "permission: allowed by default, a prompt when your configuration sets it to `ask`."),
    ("P9", "The question permission fires with the subagent's session id", "yes",
     "The action is `question`; denying it makes the agent end with its question in its result."),
    ("P10", "Server API to answer question forms and to start a skill", "yes",
     "`GET /api/session/{sessionID}/form`, `POST /api/session/{sessionID}/form/{formID}/reply`, and "
     "`POST /api/session/{sessionID}/prompt` with `skills: [{\"id\": ...}]`."),
    ("P11", "A `&` process with redirected output outlives the shell call that started it", "yes",
     "It keeps running and writing its log, so the mockup server is started that way."),
]


def behaviour_report(auto_continue: bool = AUTO_CONTINUE_BUILT) -> list[str]:
    """VALIDATION-REPORT's sections on the probe outcomes, the shell ceiling and auto-continue."""
    lines = [
        "## OpenCode 2.5.1 probe outcomes", "",
        "Probed on 2026-12-15 with `opencode/big-pickle` in an isolated configuration; other versions are not covered.", "",
        "| Probe | Behaviour | Outcome | Found |",
        "|---|---|---|---|",
        *[f"| {probe} | {behaviour} | {outcome} | {finding} |" for probe, behaviour, outcome, finding in PROBE_OUTCOMES],
        "", "## Long test commands", "",
        f"The ceiling is applied (probe P3): the plugin raises OpenCode's foreground wait for a recognised test command to "
        f"{TEST_COMMAND_TIMEOUT_MINUTES} minutes, so the shell call returns the whole result. It is a ceiling, never a wait: "
        f"a command that ends sooner returns at once, and one still running after {TEST_COMMAND_TIMEOUT_MINUTES} minutes "
        "moves to the background (it is not stopped) and the session follows OpenCode's completion notice. A longer wait "
        "is never lowered, a timeout of 0 (no limit) is left unchanged, and every other command keeps OpenCode's default "
        "(120 seconds).", "",
        "Recognised test commands, as JavaScript regular expressions matched anywhere in a compound command:", "",
        *[f"- `{pattern}`" for pattern in TEST_COMMAND_PATTERNS],
        "", "A command that also matches one of these watch or interactive forms keeps the default:", "",
        *[f"- `{pattern}`" for pattern in TEST_COMMAND_WATCH_PATTERNS],
        "", "## Auto-continue", "",
    ]
    if auto_continue:
        lines += [
            "Built (probe P2). When a main session's turn ends normally in the middle of a workflow phase, with no open "
            f"question form, the plugin sends it a message that starts with `{AUTO_CONTINUE_MARKER}`. It sends nothing while "
            "you were the last to act: you answered or closed a question, wrote in the chat, or interrupted the turn. That "
            "ends when the main session itself starts new work: a subagent, a skill, a recognised test command, or a file "
            "written outside `.maister/`. The plugin sees these calls, not what your answer meant. It holds off while a "
            "subagent runs or a waited-on command has not finished, and then sends "
            f"{AUTO_CONTINUE_GRACE_SECONDS} seconds after the last of them ends. It sends at most {AUTO_CONTINUE_LIMIT} in "
            "a row, then waits for you. Your answer, closing a question, your message or new work starts the count again; "
            "loading a skill does not start the count again, and neither does a rewrite of the workflow's "
            "`orchestrator-state.yml`. It never prompts a subagent, and sends nothing after a turn that failed or was "
            "interrupted.", "",
            "A workflow belongs to the session that works on it: the main session that, itself or through a subagent, last "
            "wrote its `orchestrator-state.yml` since OpenCode started (seen through OpenCode's tool hooks). Only that "
            "session is continued, and reminded of a dashboard older than the state while the task is `pending` or "
            "`in_progress`. A session that has written no state gets neither; one that resumes a task in a new session, "
            "or after a restart, gets them from its first write of the state.", "",
        ]
    else:
        lines += [
            "Not built: it needs a turn-end event and a way for a plugin to prompt a session, which probe P2 looks for. "
            "The plugin carries no continuation code; if a run stops in the middle of a phase, type \"continue\".", "",
        ]
    return lines


def install_readme(auto_continue: bool = AUTO_CONTINUE_BUILT) -> str:
    """README-INSTALL.md: one section for each installer, and what the person can expect if a run stops."""
    restart = "Restart: close OpenCode, run `opencode service restart`, then start OpenCode."
    stopped = (
        "If the turn of a main session ends in the middle of a phase of the workflow it works on (it has written that "
        "task's `orchestrator-state.yml` since OpenCode started), the plugin continues it with a message that "
        f"starts with `{AUTO_CONTINUE_MARKER}`, at most {AUTO_CONTINUE_LIMIT} times in a row. When you answer or close a "
        "question, write in the chat or interrupt the turn, the plugin stops there and sends nothing until the session "
        "starts new work. If the run still stops, type \"continue\"."
        if auto_continue else
        "Auto-continue is not built: if a run stops in the middle of a phase, type \"continue\"."
    )
    backup_note = (
        "The installed `maister-*` agents, skills, commands and plugin are replaced. Before anything is removed or "
        "rewritten it is copied to `~/.opencode-maister-backup-<yyyyMMdd-HHmmss>` (with `-1`, `-2`, ... if that name "
        "exists), and the installer prints the path. When there is nothing to remove or rewrite, as on a first install into "
        "an empty configuration folder, no backup is made."
    )
    roll_back = """### Roll back

1. In the configuration folder, delete `agents/maister-*.md`, the `skills/maister-*` folders, every `maister-*.md` under `commands/`, and `plugins/maister-compatibility`.
2. Copy the contents of the backup folder the installer printed back over the configuration folder. This also puts `AGENTS.md` and the configuration file back as they were before the install.
3. Restart as above.

A file that the installer created, rather than changed, is not in the backup. If the backup holds no `AGENTS.md` or configuration file and yours had no Maister section or keys before, remove the marked Maister section from `AGENTS.md` and the Maister keys from `opencode.json` (or `opencode.jsonc`) by hand."""
    return f"""# Install Maister globally in OpenCode V2

Extract this bundle to a temporary folder, then follow the section for your platform. No project files need to be copied or modified.

Do not copy the bundle's `opencode.json` or `AGENTS.md` over your own: that replaces your settings and instructions. The installers merge them.

Both installers write to `$XDG_CONFIG_HOME/opencode`, or `~/.config/opencode` when that variable is not set. Besides the `maister-*` files they replace only the marked Maister section of `AGENTS.md`, and add the MCP server entries, `experimental.todo` and `experimental.subagent_depth` to `opencode.json` (or `opencode.jsonc`).

`--force` / `-Force` applies only to conflicting `opencode.json` values: an MCP server of the same name with different settings, `experimental.todo` set to something other than true, or an `experimental.subagent_depth` of 1. Without it the installer stops before changing anything. A configuration file with comments is never rewritten: the installer prints the keys to add by hand.

## Linux and macOS

Needs bash and `python3` 3.8 or later. macOS without the Command Line Tools has no `python3`: install them with `xcode-select --install`. On Linux, install `python3`. Without it the installer stops before changing anything.

1. In the extracted folder, run `bash install-maister.sh` (add `--force` to replace conflicting values).
2. {restart}

{backup_note}

{roll_back}

## Windows

Needs Windows PowerShell 5.1+ or PowerShell 7. This installer is checked statically only: it has not been run on Windows.

1. In the extracted folder, run `./Install-Global-Maister.ps1` (add `-Force` to replace conflicting values).
2. {restart}

{backup_note} Here `~` is your user profile folder.

{roll_back}

## After installing

Read `VALIDATION-REPORT.md` and run every runtime smoke test before trusting the workflow. {stopped}

The bundle prefixes every converted agent, skill, and command ID with `maister-`. Claude slash commands become native OpenCode commands (the source `work` command is intentionally excluded); known skill/agent references and slash-command references are rewritten in converted content. The `converted-source/<original-plugin-root>/` mirror preserves original source paths and filenames while storing converted content. The converter maps Claude-specific workflow tools to OpenCode V2 tools. It enables `experimental.todo` and `experimental.subagent_depth: 2` because Maister workflows depend on todo tracking and nested subagent delegation.
"""


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument(
        "source", nargs="?", type=Path,
        help="Optional Maister repository/plugin directory or ZIP. By default, searches the repository containing this script."
    )
    ap.add_argument(
        "--target", type=Path,
        default=Path(__file__).resolve().parent / "maister-opencode-v2",
        help="Output bundle directory (default: ./maister-opencode-v2 next to this script)"
    )
    ap.add_argument("--force", action="store_true", help="Allow overwriting generated files in output target")
    args = ap.parse_args()
    target = args.target.resolve()
    try:
        reader, source_description = open_source(args.source)
        with reader as z:
            bad = z.testzip()
            if bad: raise ValueError(f"ZIP integrity error: {bad}")
            names = [n for n in z.namelist() if safe_name(n) and not n.endswith("/")]
            root = find_root(z)
            rooted = [n for n in names if n.startswith(root)]
            agents_src = sorted(n for n in rooted if n.startswith(root + "agents/") and n.endswith(".md"))
            skills_src = sorted(n for n in rooted if n.startswith(root + "skills/") and n.endswith("/SKILL.md"))
            all_command_files = sorted(n for n in rooted if n.startswith(root + "commands/") and n.endswith(".md"))
            # The source /work command relies on numerous external references and is intentionally
            # excluded rather than emitting a partial or misleading OpenCode command.
            command_files = []
            excluded_commands = []
            for command_path in all_command_files:
                command_fm, _ = parse_frontmatter(z.read(command_path).decode("utf-8", errors="strict"))
                file_stem = PurePosixPath(command_path).stem.lower()
                declared_name = command_fm.get("name", "").strip().lower()
                source_name = declared_name.rsplit(":", 1)[-1] if declared_name else file_stem
                if file_stem == "work" or source_name == "work":
                    excluded_commands.append(command_path)
                    continue
                command_files.append(command_path)
            if not agents_src or not skills_src: raise ValueError("No agent or skill definitions found")
            command_map: dict[str, str] = {}
            command_names: dict[str, str] = {}
            for command_path in command_files:
                command_fm, _ = parse_frontmatter(z.read(command_path).decode("utf-8", errors="strict"))
                file_stem = PurePosixPath(command_path).stem.lower()
                declared_name = command_fm.get("name", "").strip().lower()
                source_name = declared_name.rsplit(":", 1)[-1] if declared_name else file_stem
                command_slug = source_name if source_name.startswith("maister-") else "maister-" + source_name
                if not AGENT_RE.fullmatch(command_slug):
                    raise ValueError(f"Invalid command name {declared_name or file_stem!r} in {command_path}")
                if command_slug in command_names.values():
                    raise ValueError(f"Duplicate converted command name: {command_slug}")
                command_names[command_path] = command_slug
                for alias in {file_stem, source_name, declared_name}:
                    if alias:
                        previous = command_map.get(alias)
                        if previous and previous != command_slug:
                            raise ValueError(f"Ambiguous command alias {alias!r}: {previous} vs {command_slug}")
                        command_map[alias] = command_slug
            if target.exists() and any(target.iterdir()) and not args.force:
                raise FileExistsError(f"Output target is not empty: {target}; use a clean target or --force")
            warnings: list[str] = []
            outputs: dict[Path, bytes] = {}
            # Converted mirror keyed by the ORIGINAL source-relative path. This preserves
            # original agent filenames and skill directory names so users can diff the
            # converted files against an unmodified extraction of the source ZIP.
            source_mirror: dict[Path, bytes] = {}
            source_root_path = Path(*PurePosixPath(root.rstrip("/")).parts)
            skill_prefix = root + "skills/"
            skill_map: dict[str, str] = {}
            skill_dirs: dict[str, str] = {}
            agent_names: set[str] = {PurePosixPath(n).stem.lower() for n in agents_src}
            for n in skills_src:
                src = z.read(n).decode("utf-8", errors="strict")
                fm, _ = parse_frontmatter(src)
                directory = PurePosixPath(n).parent.name
                new_name = skill_slug(fm.get("name", ""), directory)
                if new_name in skill_dirs.values() and skill_dirs.get(directory) != new_name:
                    raise ValueError(f"Duplicate normalized skill name: {new_name}")
                skill_dirs[directory] = new_name
                source_name = fm.get("name", "")
                if source_name: skill_map[source_name] = new_name
                skill_map["maister:" + directory] = new_name
                skill_map["maister:" + new_name] = new_name
            # Preserve all skill files and references/resources. Rewrite all text resources only.
            skill_line_audit: list[tuple[str, int, int]] = []
            passages_applied: set[int] = set()
            for n in rooted:
                if not n.startswith(skill_prefix): continue
                rel = PurePosixPath(n[len(skill_prefix):])
                if not rel.parts: continue
                old_dir = rel.parts[0]
                new_dir = skill_dirs.get(old_dir, old_dir)
                out = target / "skills" / Path(new_dir, *rel.parts[1:])
                raw = z.read(n)
                if rel.name == "SKILL.md":
                    src = raw.decode("utf-8", errors="strict"); fm, body = parse_frontmatter(src)
                    slug = skill_dirs[old_dir]
                    desc = fm.get("description", "").strip()
                    desc = adapt_skill_references(adapt_text(desc, skill_map, agent_names, warnings, n + " (description)", command_map), skill_dirs)
                    if not desc:
                        heading = re.search(r"^#\s+(.+)$", body, re.M)
                        desc = f"Maister {heading.group(1).strip()} workflow." if heading else f"Maister workflow for {slug.replace('-', ' ')}."
                    if len(desc) > 1024:
                        warnings.append(f"{n}: skill description truncated to 1024 characters")
                        desc = desc[:1024]
                    original_body = body
                    body = adapt_skill_references(adapt_text(body, skill_map, agent_names, warnings, n, command_map), skill_dirs)
                    body = apply_passage_rewrites(n[len(root):], body, passages_applied)
                    original_lines = len(original_body.splitlines())
                    converted_lines = len(body.splitlines())
                    skill_line_audit.append((n, original_lines, converted_lines))
                    if original_lines >= 40 and converted_lines < int(original_lines * 0.75):
                        raise ValueError(
                            f"Refusing lossy conversion of {n}: body shrank from {original_lines} to {converted_lines} lines. "
                            "Review transformation rules instead of dropping workflow content."
                        )
                    # OpenCode SKILL.md frontmatter: required name + description; omit Claude-only keys.
                    raw = (f"---\nname: {slug}\ndescription: {yaml_quote(desc)}\n---\n\n" + body.lstrip()).encode("utf-8")
                elif PurePosixPath(n).suffix.lower() in TEXT_EXTS:
                    raw = apply_passage_rewrites(n[len(root):], adapt_skill_references(adapt_text(raw.decode("utf-8", errors="replace"), skill_map, agent_names, warnings, n, command_map), skill_dirs), passages_applied).encode("utf-8")
                outputs[out] = raw
                original_rel = PurePosixPath(n[len(root):])
                mirror_path = target / "converted-source" / source_root_path / Path(*original_rel.parts)
                source_mirror[mirror_path] = raw
            # Agents: OpenCode uses filename as agent ID; do not pin inherited Claude model.
            for n in agents_src:
                src = z.read(n).decode("utf-8", errors="strict"); fm, body = parse_frontmatter(src)
                source_slug = PurePosixPath(n).stem.lower()
                if not AGENT_RE.fullmatch(source_slug): raise ValueError(f"Invalid agent filename: {n}")
                slug = source_slug if source_slug.startswith("maister-") else "maister-" + source_slug
                desc = fm.get("description", "").strip() or f"Maister {source_slug.replace('-', ' ')} specialist agent."
                desc = adapt_skill_references(adapt_text(desc, skill_map, agent_names, warnings, n + " (description)", command_map), skill_dirs)
                body = adapt_skill_references(adapt_text(body, skill_map, agent_names, warnings, n, command_map), skill_dirs)
                body = apply_passage_rewrites(n[len(root):], body, passages_applied)
                header = f"---\ndescription: {yaml_quote(desc)}\nmode: subagent\n"
                converted_agent = (header + "---\n\n" + body.lstrip()).encode("utf-8")
                outputs[target / "agents" / f"{slug}.md"] = converted_agent
                original_rel = PurePosixPath(n[len(root):])
                mirror_path = target / "converted-source" / source_root_path / Path(*original_rel.parts)
                source_mirror[mirror_path] = converted_agent

            check_passage_rewrites_applied(passages_applied)

            # Commands: convert Claude slash commands to native OpenCode Markdown commands.
            # The filename defines the OpenCode command ID; Claude's `name` key is not copied.
            for n in command_files:
                src = z.read(n).decode("utf-8", errors="strict")
                fm, body = parse_frontmatter(src)
                slug = command_names[n]
                desc = fm.get("description", "").strip() or f"Maister {slug.removeprefix('maister-').replace('-', ' ')} command."
                desc = adapt_skill_references(
                    adapt_text(desc, skill_map, agent_names, warnings, n + " (description)", command_map),
                    skill_dirs,
                )
                body = adapt_skill_references(
                    adapt_text(body, skill_map, agent_names, warnings, n, command_map),
                    skill_dirs,
                )
                # Claude's <command-name> is not an OpenCode template variable.
                body = body.replace("<command-name>", "/" + slug)
                command_rel = PurePosixPath(n[len(root + "commands/"):])
                command_output_rel = Path(*command_rel.parts[:-1], slug + ".md")
                command_frontmatter = [f"description: {yaml_quote(desc)}"]
                source_agent = fm.get("agent", "").strip()
                if source_agent:
                    if source_agent.startswith("maister:"):
                        source_agent = "maister-" + source_agent.split(":", 1)[1].lower()
                    elif source_agent.lower() in agent_names and not source_agent.lower().startswith("maister-"):
                        source_agent = "maister-" + source_agent.lower()
                    else:
                        # Map Claude built-in agent IDs to OpenCode V2 built-ins.
                        source_agent = {
                            "general-purpose": "general",
                            "explore": "explore",
                            "plan": "plan",
                            "build": "build",
                            "general": "general",
                        }.get(source_agent.lower(), source_agent)
                    command_frontmatter.append(f"agent: {yaml_quote(source_agent)}")

                command_model = fm.get("model", "").strip()
                command_variant = fm.get("variant", "").strip()
                if command_model:
                    if command_variant and "#" not in command_model:
                        command_model = f"{command_model}#{command_variant}"
                    command_frontmatter.append(f"model: {yaml_quote(command_model)}")
                elif command_variant:
                    warnings.append(f"{n}: command variant ignored because no model was specified")

                source_subagent = fm.get("subagent", fm.get("subtask", "")).strip().lower()
                if source_subagent in {"true", "false"}:
                    command_frontmatter.append(f"subagent: {source_subagent}")
                elif source_subagent:
                    warnings.append(f"{n}: unsupported subagent/subtask value {source_subagent!r}; omitted")

                supported_command_fields = {"name", "description", "agent", "model", "variant", "subagent", "subtask"}
                for field in sorted(set(fm) - supported_command_fields):
                    warnings.append(f"{n}: Claude command frontmatter field {field!r} has no direct V2 command equivalent and was omitted")

                converted_command = (
                    "---\n" + "\n".join(command_frontmatter) + "\n---\n" + command_marker(slug) + "\n\n" + body.lstrip()
                ).encode("utf-8")
                command_output = target / "commands" / command_output_rel
                outputs[command_output] = converted_command
                mirror_path = target / "converted-source" / source_root_path / Path(*PurePosixPath(n[len(root):]).parts)
                source_mirror[mirror_path] = converted_command

            mcp_path = root + ".mcp.json"
            mcp_cfg = convert_mcp(z.read(mcp_path)) if mcp_path in rooted else {}
            if mcp_path not in rooted: warnings.append("No .mcp.json found; no MCP servers configured by this conversion.")
            cfg = {"$schema": "https://opencode.ai/config.json"}
            if mcp_cfg: cfg["mcp"] = {"servers": mcp_cfg}
            cfg["experimental"] = {"todo": True, "subagent_depth": 2}
            outputs[target / "opencode.json"] = (json.dumps(cfg, indent=2, ensure_ascii=False) + "\n").encode("utf-8")
            outputs[target / "plugins/maister-compatibility/index.ts"] = PLUGIN_TS.encode("utf-8")

            guidance = """# Global Maister compatibility instructions for OpenCode V2

This section applies to `maister-*` commands, skills and agents only. Work under any other name, `maister3-*` included, does not follow it.

This section adapts the Maister workflow to OpenCode. Keep the original workflow gates and verification standards wherever possible.

## Tool mapping and behavior
- Questions: the main session always asks with OpenCode's `question` tool, with explicit choices, and waits for the answer; it never asks a gate's question in chat. A subagent never uses the `question` tool: it returns its question in its result, and the session that dispatched it asks the person. Never continue past mandatory approval gates without an answer.
- Skill loading: use the OpenCode `skill` tool with the exact skill ID from the available skill list. Skill IDs are the directory names under the global `skills/` directory (converted Maister IDs start with `maister-`); do not use the source plugin's colon-prefixed skill namespace.
- Delegation: use OpenCode's `subagent` tool with an exact installed agent ID from the global `agents/` directory (converted Maister agent IDs start with `maister-`). For read-only codebase exploration, use the built-in `explore` subagent; for other work, choose the closest available Maister agent by its description. The V2 subagent tool input uses `agent`, `description`, and `prompt`. If no suitable agent exists, state the limitation.
- Task tracking: OpenCode V2 provides `todowrite`, which replaces the entire list. Every todo requires `content`, `status`, and `priority` (`low`, `medium`, or `high`). There is no native `todoread` tool in this release; read durable state files and markdown checkboxes to inspect prior progress. Store metadata, ownership, active-form labels, and dependency edges in orchestrator-state.yml. The primary agent owns the todo list; subagents report results to the parent.
- Planning: use Maister's written planning workflow. Present the plan and wait for explicit user approval before implementation; do not depend on a V1 plan-exit hook.
- File and shell tools: use OpenCode's native `read`, `write`, `edit`, `shell`, `glob`, and `grep` tools when available. Do not claim that a tool was called, a test passed, or an agent ran unless it actually happened.
- Never silently skip a required workflow phase. If an operation depends on a Claude Code-only feature with no equivalent, explain the limitation and ask the user before substituting a material step.

## Commands and hooks
Supported Maister slash commands are converted to native OpenCode Markdown commands under commands/ with maister- prefixed IDs. The source work command is intentionally excluded. Invoke converted commands from the OpenCode command menu. Destructive-command blocking is a best-effort plugin guard, not a security boundary. Keep native OpenCode permissions enabled.
"""
            outputs[target / "AGENTS.md"] = guidance.encode("utf-8")
            outputs[target / "Install-Global-Maister.ps1"] = INSTALL_PS1.encode("utf-8")
            outputs[target / "install-maister.sh"] = INSTALL_SH.encode("utf-8")
            outputs[target / Path(__file__).name] = Path(__file__).read_bytes()
            hook_files = [n for n in rooted if n.startswith(root + "hooks/") and not n.endswith("/")]
            # scan all active text outputs for unported Claude tool tokens, skill namespaces and invalid Explore subagent refs
            report = [
                "# Maister → OpenCode V2 conversion report", "",
                f"- Source: `{source_description}`", f"- Detected Claude plugin root: `{root}`",
                f"- Agents converted: {len(agents_src)}", f"- Skills converted: {len(skills_src)}",
                f"- Slash commands converted: {len(command_files)}",
                "- Slash commands intentionally excluded: " + (", ".join(PurePosixPath(n).name for n in excluded_commands) if excluded_commands else "none"),
                f"- Source hook files inspected but never executed/copied: {len(hook_files)}",
                f"- MCP servers mapped: {len(mcp_cfg)}", f"- Generated files: {len(outputs) + len(source_mirror) + 1}", f"- Diff mirror: `converted-source/{root.rstrip('/')}/` preserves original source paths and filenames; file contents are converted, not pristine originals.", "",
                "## Claude-to-OpenCode semantic mappings", "",
                "- Claude slash commands → native OpenCode Markdown commands in `commands/`, named with the `maister-` prefix.",
                "- `AskUserQuestion` → the main session always asks with OpenCode's `question` tool, with explicit choices, and waits for the answer. A subagent returns its question in its result instead, and the plugin denies it the tool.",
                "- `TaskCreate` / `TaskUpdate` → `todowrite`; send the complete list on every update. Native todo fields are `content`, `status`, and `priority` only; all three are required.",
                "- `TaskList` / `TaskGet` → read the durable workflow state file and markdown plan checkboxes; OpenCode V2 has no native `todoread` tool.",
                "- `TaskUpdate addBlockedBy` → persist dependency edges in `orchestrator-state.yml` and refresh the full todo list; native todos do not model dependency edges.",
                "- `EnterPlanMode` / `ExitPlanMode` → Maister written planning workflow and explicit user approval; no V1 plan-exit hook is assumed.",
                "- Claude `Read`/`Write`/`Edit`/`Bash`/`Glob`/`Grep`/`Skill`/`Task` references → OpenCode V2 tools; `Task` becomes `subagent` with `agent`, `description`, and `prompt`.",
                "- `subagent_type` → `agent`; Claude's built-in `Explore` → OpenCode's `explore`, and `general-purpose` → `general`.",
                "- Claude Code's plugin-root variable → a placeholder that both installers replace with the absolute OpenCode configuration folder; its project-directory variable → the words \"the project root\".",
                "- Claude's background flag on a shell command → \"in the background (see the long-command rule)\".",
                "- Skill, agent and command IDs carry one `maister-` prefix.",
                "- Session rules (plugin): every subagent runs in the background and its completed `<background-result>` is awaited; the main session does not end its turn in the middle of a phase; after a compaction it loads the skill and re-reads the state; the session that works on a workflow is reminded of a dashboard older than its state.",
                "- Beside Maister 3.x (plugin): a session belongs to the version it used last, by its skills, agents, commands or, for 2.x, a state file it wrote, and its subagents follow it. Only a 2.x session gets the session rules, the compaction text, the dashboard reminder and auto-continue; a session with no sign of either version gets one short note on `/maister-<name>`, and a 3.x session gets none of these texts. In a 3.x session the plugin also leaves questions, the foreground wait of test commands, and the shell commands of `general` and `explore` alone. `maister-*` agents are guarded in every session, and a state file with a top-level `workflow:` block (Maister 3.x's) is never continued.",
                "- Passages rewritten for OpenCode (waiting for `<background-result>`, the test-suite runner's timeout rules, loading the docs-manager skill, starting the mockup server, the plugin-root note, scope values, the project's `AGENTS.md` sections) in: " + ", ".join(f"`{name}`" for name in dict.fromkeys(row[0] for row in PASSAGE_REWRITES)) + ".",
                "- Source hook scripts are never executed. Their workflow-bootstrap and gate-reminder semantics are carried by the V2 `context` / `compaction` hooks; the destructive-command policy is ported to `permission.evaluate` with the source whitelist semantics. The shell guard is best-effort, not a security boundary.", "",
                *behaviour_report(),
                "## Content-preservation audit", "",
                "The converter records original vs converted body line counts for each SKILL.md and fails if a skill body of at least 40 lines shrinks below 75% of its original line count. Multi-line workflow sections are not replaced wholesale. Line counts are a regression guard, not proof of semantic equivalence.",
                *[f"- `{name}`: {before} source body lines → {after} converted body lines" for name, before, after in skill_line_audit],
                "", "## Static validation", "",
                "The converter validates output counts, agent/skill/command frontmatter, prefixed IDs, skill slug matching, V2 config shape (local MCP servers under `mcp.servers`), required V2 plugin hook registrations, absence of V1 plugin API markers, known `maister-` IDs with one prefix, namespaced references, and absence of known Claude-only workflow tool identifiers, fields, variables and wording in active converted instructions. The conversion stops if a passage rewrite's anchor is not found exactly once. The diff mirror preserves original source-relative paths and filenames under `converted-source/<original-plugin-root>/`, but contains converted content.",
                "Static validation does not launch OpenCode, type-check against the installed SDK, test the runtime hook, or prove that Qwen follows every workflow.",
                "`Install-Global-Maister.ps1` is only read statically by the converter's tests, never run: run it once on Windows before relying on it.", "",
                "## Warnings / unresolved references", "",
            ]
            report += ["- " + w for w in sorted(set(warnings))] if warnings else ["- No unresolved Maister slash-command references were found by the converter."]
            report += ["", "## Required runtime smoke tests", "",
                "1. Confirm `opencode --version` reports V2 (2.x).",
                "2. Bash installer (Linux, macOS): run `bash install-maister.sh`; `maister-*` files are replaced with a dated backup, so check the printed backup path (or that nothing needed one) and that your own agents, skills and configuration keys are unchanged.",
                "3. PowerShell installer (Windows): run `Install-Global-Maister.ps1` from Windows PowerShell 5.1+ or PowerShell 7; `maister-*` files are replaced with a dated backup, so check the printed backup path and the same points.",
                "4. Restart: close OpenCode, run `opencode service restart`, then start OpenCode, and inspect startup logs for plugin/config errors (a plugin hook that fails to set up logs a `maister:` line).",
                "5. Confirm `maister-*` agents are available, `maister-*` skills can be loaded with the `skill` tool, and `/maister-reviews-code` appears in the command menu. The source `work` command is intentionally not converted.",
                "6. In a disposable repository, test the permission hook in a disposable repository by submitting a blocked command and confirming OpenCode denies it before execution; never execute destructive commands as a test.",
                "7. Long test: in a project whose test suite runs longer than 2 minutes, have `maister-test-suite-runner` run it; the shell call returns in the foreground, no command is moved to the background, and the results report the whole suite.",
                "8. Compaction: compact a session in the middle of a workflow; confirm it loads the skill and `orchestrator-state.yml` again and carries on at the same phase and wave.",
                "9. Test `question`, todo updates, plan approval, and delegation with the exact Qwen model/client you use.",
                "10. Verify Playwright MCP separately if needed; its source command uses `npx` and may require Node/npm and network access.", ""]
            outputs[target / "VALIDATION-REPORT.md"] = ("\n".join(report)).encode("utf-8")
            outputs[target / "README-INSTALL.md"] = install_readme().encode("utf-8")

            # Mirror files at their original source-relative paths and names, but with converted contents.
            # This lets users diff converted-source/<original-root>/ against a pristine extraction.
            outputs.update(source_mirror)

            # Rewrite every textual artifact, including copied skill resources and the
            # converted-source mirror. Rename any copied CLAUDE.md resource to AGENTS.md.
            outputs = normalize_claude_md_paths(outputs)

            # Add a report of source tool references transformed (counts aid auditability).
            # Avoid touching pre-existing target files unless --force.
            collisions = [str(p) for p in outputs if p.exists() and not args.force]
            if collisions: raise FileExistsError("Output target already contains generated files; use an empty target or --force. First collisions: " + ", ".join(collisions[:8]))
            if args.force:
                # Remove obsolete outputs from earlier conversions so excluded/renamed
                # resources do not survive merely because the new bundle no longer emits them.
                legacy_plugin = target / "plugins/maister-compatibility.ts"
                if legacy_plugin.exists(): legacy_plugin.unlink()
                commands_dir = target / "commands"
                if commands_dir.exists():
                    for stale in commands_dir.rglob("maister-work.md"):
                        stale.unlink()
                for excluded in excluded_commands:
                    rel = PurePosixPath(excluded[len(root):])
                    stale_mirror = target / "converted-source" / source_root_path / Path(*rel.parts)
                    if stale_mirror.exists(): stale_mirror.unlink()
                for scan_root in (target / "skills", target / "converted-source"):
                    if scan_root.exists():
                        for stale in list(scan_root.rglob("*")):
                            if stale.is_file() and any(
                                part.lower() == "claude.md" or "claude-md" in part.lower()
                                for part in stale.parts
                            ):
                                stale.unlink()
            for p, data in outputs.items():
                p.parent.mkdir(parents=True, exist_ok=True); p.write_bytes(data)
            (target / "install-maister.sh").chmod(0o755)
            errors = validate(target, len(agents_src), len(skills_src), len(command_files))
            if errors:
                print("STATIC VALIDATION FAIL", file=sys.stderr)
                for e in errors: print(" - " + e, file=sys.stderr)
                return 2
            print(f"Static conversion and validation PASS ({VERSION}).")
            print(f"Agents: {len(agents_src)}; skills: {len(skills_src)}; commands: {len(command_files)}; MCP servers: {len(mcp_cfg)}")
            print(f"Global bundle: {target}")
            print(f"Report: {target / 'VALIDATION-REPORT.md'}")
            print("Runtime compatibility is not certified; run the smoke tests in VALIDATION-REPORT.md.")
            return 0
    except (OSError, ValueError, zipfile.BadZipFile, UnicodeError, json.JSONDecodeError) as e:
        print(f"ERROR: {e}", file=sys.stderr); return 2

if __name__ == "__main__":
    raise SystemExit(main())
