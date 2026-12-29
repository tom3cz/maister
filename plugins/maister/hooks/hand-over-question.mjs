/**
 * PreToolUse (ask_user): hand the question tool the call the engine printed.
 *
 * At a gate, and for a question set, the workflow engine prints the question
 * tool's whole call (`gate-brief --ask`, `area-brief --ask`) and the session is
 * told to pass it unchanged. The session still retypes it into the tool, and
 * a session retyping a long brief rewords and shortens it on the way: the
 * decisions the run made, the steps it skips and the counts drop out of the
 * question the person reads. The engine also records each printed call as
 * `.ask.json` in the run's directory; this hook puts that record in place of
 * the call's arguments, so what the person reads is what the engine built.
 *
 * It looks for records under the project root — the nearest folder at or
 * above the session's working directory that holds `.maister/tasks`, as the
 * after-question hook does — and hands one over only when the record is the
 * call being made:
 *   - the call is the main session's (an agent never asks the person);
 *   - the record is younger than FRESH_MS, since a gate's ids repeat in every
 *     run of a workflow and an old record can match a later question;
 *   - the record asks the same questions with the same option ids as the call.
 * Of several matching records it takes the one whose run wrote its state last.
 * A record is used once: after it is handed over, or found equal to the call,
 * it is renamed to `.ask.used.json`, so a question asked again without a new
 * `--ask` goes through as the session wrote it.
 *
 * It fails open and never blocks: input it cannot read, no record, a stale or
 * a different one, or any error, and the call goes through as written. It
 * never denies a call and never asks one. Registered for the Copilot variant
 * only (`platforms/copilot-cli/hooks.json`), where the engine's `--ask` form is
 * the question tool's call; the output goes out under the HOOK_SHAPE line the
 * build switches to Copilot's top-level `modifiedArgs`.
 *
 * On OpenCode the same logic runs in-process in the plugin (`handOver` with
 * the `questions` shape): the record there is `{calls: [{call, ids, options,
 * used}]}`, a question set split over several calls. A call matches an unused
 * entry with the same number of questions and the same option labels per
 * question, trimmed and case-folded; entries of one signature are handed over
 * in set order, first unused first. The entry handed over is marked `used:
 * true`, the record written through a temporary file and a rename, and the
 * record is renamed to `.ask.used.json` once every entry is used.
 *
 * Registered in the exec form, zero dependencies, Node >= 20. The stdin entry
 * runs only when Node was started on this script (`isMainModule`).
 */

import fs from 'node:fs';
import path from 'node:path';

import { isMainModule } from '../lib/stdin.mjs';

const HOOK_SHAPE = 'claude';

/** How long a printed call stays the call being made. */
const FRESH_MS = 10 * 60 * 1000;
const RECORD = '.ask.json';
const USED = '.ask.used.json';
const STATE = 'orchestrator-state.yml';

/** The tool's arguments, as either host spells them. */
function argumentsOf(input) {
  const args = input?.tool_input ?? input?.toolArgs;
  if (typeof args === 'string') return JSON.parse(args);
  return args;
}

/**
 * What makes a call the same question, as a string; null for a call of
 * another shape. `shape` is the call's shape: `schema` (a `requestedSchema`
 * form, the default) gives each property's id and its option ids; `questions`
 * (OpenCode's question tool) gives the number of questions and each question's
 * option labels, trimmed and case-folded.
 */
export function signature(call, shape = 'schema') {
  if (shape === 'questions') {
    const questions = call?.questions;
    if (!Array.isArray(questions) || questions.length === 0) return null;
    return JSON.stringify(questions.map(question => (Array.isArray(question?.options) ? question.options : [])
      .map(option => String(option?.label ?? '').trim().toLowerCase()).sort()));
  }
  const properties = call?.requestedSchema?.properties;
  if (!properties || typeof properties !== 'object') return null;
  const ids = Object.keys(properties).sort().map(key => {
    const field = properties[key] || {};
    const options = [
      ...(field.oneOf || []).map(option => option?.const),
      ...(field.enum || []),
      ...(field.items?.enum || []),
      ...(field.items?.anyOf || []).map(option => option?.const),
    ].map(String).sort();
    return [key, options];
  });
  return JSON.stringify(ids);
}

/**
 * The project root for a session started in `dir`: the nearest folder, `dir`
 * itself or one above it, that holds `.maister/tasks`, so a session started in
 * a subfolder of the project still finds its runs. `dir` when none does.
 */
function projectRoot(dir) {
  let current = path.resolve(dir);
  for (;;) {
    try {
      if (fs.statSync(path.join(current, '.maister', 'tasks')).isDirectory()) return current;
    } catch { /* not here; look one level up */ }
    const parent = path.dirname(current);
    if (parent === current) return dir;
    current = parent;
  }
}

/**
 * Each run directory's fresh record under the project's tasks, as `{dir, file,
 * written, stateWritten}`: the run whose state was written last first.
 */
export function freshRecords(root, now) {
  const tasks = path.join(root, '.maister', 'tasks');
  const records = [];
  for (const type of fs.readdirSync(tasks, { withFileTypes: true })) {
    if (!type.isDirectory()) continue;
    for (const run of fs.readdirSync(path.join(tasks, type.name), { withFileTypes: true })) {
      if (!run.isDirectory()) continue;
      const dir = path.join(tasks, type.name, run.name);
      const file = path.join(dir, RECORD);
      let written;
      try { written = fs.statSync(file).mtimeMs; } catch { continue; }
      if (now - written > FRESH_MS) continue;
      let stateWritten = 0;
      try { stateWritten = fs.statSync(path.join(dir, STATE)).mtimeMs; } catch { /* a run with no state yet ranks last */ }
      records.push({ dir, file, written, stateWritten });
    }
  }
  return records.sort((a, b) => b.stateWritten - a.stateWritten || b.written - a.written);
}

/** A temporary file's name beside `file`, unique within this process. */
let temporaries = 0;
const temporaryOf = file => `${file}.${process.pid}.${++temporaries}.tmp`;

/** Write `value` to `file` as the engine writes a record, through a temporary file and a rename. */
function writeAtomically(file, value) {
  const temporary = temporaryOf(file);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* nothing to clean */ }
    throw error;
  }
}

/**
 * The call to put in place of `call`, or null to let it through as written.
 * `root` is the project root (the folder holding `.maister/tasks`), `now` the
 * time in milliseconds and `shape` the call's shape (`signature`). It uses up
 * what it hands over: on the `schema` shape the matching record is renamed to
 * `.ask.used.json`, also when it equals `call`; on the `questions` shape the
 * matching entry is marked used, and the record renamed once every entry is.
 * Never throws: anything it cannot read or write leaves the call as written.
 */
export function handOver(call, { root, now = Date.now(), shape = 'schema' } = {}) {
  try {
    const wanted = signature(call, shape);
    if (!wanted) return null;
    for (const record of freshRecords(root, now)) {
      let printed;
      try { printed = JSON.parse(fs.readFileSync(record.file, 'utf8')); } catch { continue; }
      if (shape === 'questions') {
        const calls = Array.isArray(printed?.calls) ? printed.calls : [];
        const entry = calls.find(each => each?.used !== true && signature(each?.call, shape) === wanted);
        if (!entry) continue;
        entry.used = true;
        writeAtomically(record.file, printed);
        if (calls.every(each => each?.used === true)) fs.renameSync(record.file, path.join(record.dir, USED));
        return entry.call;
      }
      if (signature(printed) !== wanted) continue;
      fs.renameSync(record.file, path.join(record.dir, USED));
      return printed;
    }
  } catch {
    // Fail open: the call goes through as the session wrote it.
  }
  return null;
}

/** The output that puts `call` in place, in the host's shape. */
function outputOf(call) {
  return JSON.stringify(HOOK_SHAPE === 'copilot'
    ? { modifiedArgs: call }
    : { hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: call } });
}

/** The stdin entry: the main session's call, and the record put in its place when it differs. */
function main() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    const agentType = typeof input?.agent_type === 'string' ? input.agent_type : '';
    const call = argumentsOf(input);
    if (agentType === '') {
      const root = projectRoot(typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd());
      const printed = handOver(call, { root });
      if (printed !== null && JSON.stringify(printed) !== JSON.stringify(call)) process.stdout.write(`${outputOf(printed)}\n`);
    }
  } catch {
    // Fail open: the call goes through as the session wrote it.
  }
  process.exitCode = 0;
}

if (isMainModule(import.meta.url)) main();
