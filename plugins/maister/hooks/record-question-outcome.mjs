/**
 * PostToolUse and PostToolUseFailure (ask_user): record who answered the question.
 *
 * Under autopilot the question tool does not ask anyone: it answers "The user
 * is not available to respond ..." and the session then picks an option on its
 * own. The workflow engine must not record that pick as a person's answer. After
 * each question this hook reads the tool's result and leaves one note in the
 * run's directory, `.ask.result.json`, saying who answered the last question:
 *   - `person`: the result text opens with `User responded:` (or the older
 *     `User selected:`) and something follows it, with the parsed `answers`
 *     when they can be told apart and `typed`, the properties the person
 *     answered in their own words; a property left empty is neither answered
 *     nor listed;
 *   - `host`: the tool found nobody there to answer;
 *   - `none`: anything else — an empty answer, skipped, cancelled, accepted
 *     with no values, a failed call, a text it does not know.
 * The engine's state writer reads the note; this hook only writes it.
 *
 * It looks for runs under the project root — the nearest folder at or above
 * the session's working directory that holds `.maister/tasks` — and ties the
 * call to a run in this order:
 *   - a run whose `.ask.used.json` or `.ask.json` asks the same questions with
 *     the same option ids, at any age (of several, the state written last);
 *   - otherwise the run that is fresh (state or `display/next.json` within
 *     FRESH_MS) and active (a checkpoint or question set waiting, or a node
 *     running);
 *   - whenever the first rule found no run, every active run whose note still
 *     says `person` as well, so an unused `person` note never outlives a
 *     question this hook saw;
 *   - otherwise nothing is written.
 * Every tied result replaces the earlier note, written to a temporary file and
 * renamed into place. Set-aside copies of a run are never tied.
 *
 * It acts for the main session only, prints nothing, never blocks and fails
 * open: input it cannot read, no run, or any error, and it writes nothing.
 * Registered for the Copilot variant only (`platforms/copilot-cli/hooks.json`).
 *
 * On OpenCode the same record is kept in-process by the plugin
 * (`recordOpencodeAnswer`), from the question tool's result or from the
 * `form.cancelled` event a dismissal gives instead (`opencodeAnswers`). There
 * the record is `{calls: [{call, ids, options, used}]}`, and a result is tied
 * to the run whose record holds a call with the same question texts — after a
 * hand-over the call is the record's own. The chosen labels are mapped back
 * through that call's ids and option ids into the same note, and the notes of
 * one record's calls merge (`mergeNote`): a later note for a call replaces that
 * call's part, and the note says `person` only while every call of the record
 * has a part and every call's latest part is a person's: a call not asked yet
 * has no person's part, so a set answered in part is `none`. OpenCode has no
 * "nobody there" result, so `host` is never written there.
 *
 * Registered in the exec form, zero dependencies, Node >= 20. The stdin entry
 * runs only when Node was started on this script (`isMainModule`).
 */

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { isMainModule } from '../lib/stdin.mjs';

const HOOK_SHAPE = 'claude';

/** How long a run's state or checkpoint stays the question being asked. */
const FRESH_MS = 10 * 60 * 1000;
const RECORD = '.ask.json';
const USED = '.ask.used.json';
const NOTE = '.ask.result.json';
const STATE = 'orchestrator-state.yml';
const SET_ASIDE = /\.(moved|failed)-\d+$/;

/** The tool's arguments, as either host spells them. */
function argumentsOf(input) {
  const args = input?.tool_input ?? input?.toolArgs;
  if (typeof args === 'string') return JSON.parse(args);
  return args;
}

/** The options a property offers, as ids. */
function optionsOf(field) {
  return [
    ...(field?.oneOf || []).map(option => option?.const),
    ...(field?.enum || []),
    ...(field?.items?.enum || []),
    ...(field?.items?.anyOf || []).map(option => option?.const),
  ].filter(id => id !== undefined).map(String);
}

/** The ids that make a call the same question: each property's id and its option ids. */
function signature(call) {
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

/** The result's text and type, as either host spells them. */
function resultOf(input) {
  const result = input?.tool_result ?? input?.toolResult;
  const text = typeof result === 'string' ? result
    : result?.text_result_for_llm ?? result?.textResultForLlm;
  const type = result?.result_type ?? result?.resultType;
  return { text: typeof text === 'string' ? text : '', type: typeof type === 'string' ? type : null };
}

/** The person's value(s) from the text after the prefix: a string, a key → value map, or undefined. */
function answersOf(rest, keys) {
  if (keys.length === 0) return undefined;
  if (keys.length === 1) return rest;
  const map = {};
  let current = null;
  for (const part of rest.split(', ')) {
    const key = keys.find(name => part.startsWith(`${name}=`));
    if (key !== undefined) {
      current = key;
      map[key] = part.slice(key.length + 1);
    } else if (current !== null) {
      map[current] += `, ${part}`;
    } else {
      return undefined;
    }
  }
  return map;
}

/** The properties whose value is not among the options the call offered for them. */
export function typedOf(answers, properties) {
  const typed = [];
  for (const [key, field] of Object.entries(properties)) {
    const options = optionsOf(field);
    if (options.length === 0) continue;
    const value = typeof answers === 'string' ? answers : answers?.[key];
    if (typeof value !== 'string') continue;
    const offered = options.includes(value) || (value !== '' && value.split(', ').every(piece => options.includes(piece)));
    if (!offered) typed.push(key);
  }
  return typed;
}

/** The note for this result: Claude Code's or Copilot's hook input, and the call it answered. */
export function noteOf(input, call) {
  const properties = call?.requestedSchema?.properties;
  const keys = properties && typeof properties === 'object' ? Object.keys(properties) : [];
  const note = { outcome: 'none', at: new Date().toISOString(), questions: keys };
  const { text, type } = resultOf(input);
  if (input?.hook_event_name === 'PostToolUseFailure' || (type !== null && type !== 'success') || input?.error) return note;
  if (/\bnot available to respond\b/i.test(text)) {
    note.outcome = 'host';
    return note;
  }
  const prefix = text.match(/^\s*user (responded|selected)\s*:\s*/i);
  if (!prefix) return note;
  const rest = text.slice(prefix[0].length).trim();
  // An empty answer is never a person's: the form came back with nothing in it.
  if (rest === '') return note;
  let answers = answersOf(rest, keys);
  if (answers !== undefined && typeof answers !== 'string') {
    // A property left empty was not answered: the note neither lists nor covers it.
    answers = Object.fromEntries(Object.entries(answers).filter(([, value]) => value.trim() !== ''));
    if (Object.keys(answers).length === 0) return note;
    note.questions = keys.filter(key => Object.hasOwn(answers, key));
  }
  note.outcome = 'person';
  if (answers !== undefined) {
    note.answers = answers;
    const typed = typedOf(answers, properties);
    if (typed.length > 0) note.typed = typed;
  }
  return note;
}

const mtime = file => { try { return fs.statSync(file).mtimeMs; } catch { return null; } };
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

/** A run is active when a checkpoint or set waits, or a node runs. */
function isActive(dir) {
  if (mtime(path.join(dir, 'display', 'next.json')) !== null) return true;
  const nodes = readJson(path.join(dir, 'display', 'status.json'))?.nodes;
  const list = Array.isArray(nodes) ? nodes : nodes && typeof nodes === 'object' ? Object.values(nodes) : [];
  return list.some(node => node?.status === 'running');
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

/** Every run directory under the project's tasks, set-aside copies left out. */
function runsOf(root, now) {
  const tasks = path.join(root, '.maister', 'tasks');
  const runs = [];
  for (const type of fs.readdirSync(tasks, { withFileTypes: true })) {
    if (!type.isDirectory()) continue;
    for (const run of fs.readdirSync(path.join(tasks, type.name), { withFileTypes: true })) {
      if (!run.isDirectory() || SET_ASIDE.test(run.name)) continue;
      const dir = path.join(tasks, type.name, run.name);
      const state = mtime(path.join(dir, STATE)) ?? 0;
      const next = mtime(path.join(dir, 'display', 'next.json')) ?? 0;
      runs.push({ dir, state, fresh: now - Math.max(state, next) <= FRESH_MS && Math.max(state, next) > 0 });
    }
  }
  return runs.sort((a, b) => b.state - a.state);
}

/** A call's question texts, trimmed, or null for a call that is not OpenCode's. */
function questionTexts(call) {
  const questions = call?.questions;
  if (!Array.isArray(questions) || questions.length === 0) return null;
  return JSON.stringify(questions.map(question => String(question?.question ?? '').trim()));
}

/** What tells one OpenCode record from another: a hash of its calls, the `used` marks left out. */
function recordOf(calls) {
  return createHash('sha256').update(JSON.stringify(calls.map(entry => entry?.call ?? null))).digest('hex').slice(0, 16);
}

/**
 * The runs this question is tied to, each `{dir, state, fresh}`. `shape` is the
 * call's shape: `schema` (a `requestedSchema` form, the default) ties by the
 * question and option ids of a run's `.ask.json` or `.ask.used.json`;
 * `questions` (OpenCode's) ties by the question texts of one of its calls, and
 * the tied run then also carries `index` and `entry`, the call's place and
 * entry in the record, `record` (`recordOf`) and `calls`, how many calls the
 * record holds. With no tie by record, the
 * fresh active run and every active run whose note still says `person`.
 */
export function tiedRuns(root, call, now, { shape = 'schema' } = {}) {
  const runs = runsOf(root, now);
  if (shape === 'questions') {
    const texts = questionTexts(call);
    for (const run of texts ? runs : []) {
      for (const name of [RECORD, USED]) {
        const calls = readJson(path.join(run.dir, name))?.calls;
        if (!Array.isArray(calls)) continue;
        const index = calls.findIndex(entry => questionTexts(entry?.call) === texts);
        if (index >= 0) return [{ ...run, index, entry: calls[index], record: recordOf(calls), calls: calls.length }];
      }
    }
  } else {
    const wanted = signature(call);
    if (wanted) {
      const matching = runs.filter(run => [USED, RECORD].some(name => {
        const printed = readJson(path.join(run.dir, name));
        return printed && signature(printed) === wanted;
      }));
      if (matching.length > 0) return [matching[0]];
    }
  }
  const tied = [];
  const current = runs.find(run => run.fresh && isActive(run.dir));
  if (current) tied.push(current);
  for (const run of runs) {
    if (tied.includes(run)) continue;
    if (readJson(path.join(run.dir, NOTE))?.outcome === 'person' && isActive(run.dir)) tied.push(run);
  }
  return tied;
}

/** A temporary file's name beside `file`, unique within this process. */
let temporaries = 0;
const temporaryOf = file => `${file}.${process.pid}.${++temporaries}.tmp`;

/** Write the run's note, through a temporary file and a rename. Throws when it cannot. */
export function writeNote(dir, note) {
  const target = path.join(dir, NOTE);
  const temporary = temporaryOf(target);
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(note, null, 2)}\n`);
    fs.renameSync(temporary, target);
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch { /* nothing to clean */ }
    throw error;
  }
}

const NO_ANSWER = Object.freeze({ outcome: 'none', answers: null });

/**
 * Who answered an OpenCode question, read from what the plugin saw:
 * `{outcome: 'person', answers}` — one array of the chosen labels (or the
 * person's own words) per question, in the call's order, a question left
 * unanswered an empty array — or `{outcome: 'none', answers: null}`.
 *
 * It reads the question tool's `execute.after` payload: `status: "completed"`
 * with `result.output.answers` (or `result.metadata.answers`) holding at least
 * one answer is a person's; an error (`status: "error"`, `error: {_tag,
 * message}`) — the cancellation `opencode run` gives every question among them —
 * and a completed call with no answer are not. A `form.cancelled` event
 * (`{type: "form.cancelled", data: {id, sessionID}}`), which is all a dismissal
 * gives, is not either. Anything else is read as no answer.
 */
export function opencodeAnswers(result) {
  if (result === null || typeof result !== 'object') return NO_ANSWER;
  if (result.type === 'form.cancelled' || result.error) return NO_ANSWER;
  if (typeof result.status === 'string' && result.status !== 'completed') return NO_ANSWER;
  const raw = result.result?.output?.answers ?? result.result?.metadata?.answers;
  if (!Array.isArray(raw)) return NO_ANSWER;
  const answers = raw.map(answer => (Array.isArray(answer) ? answer : [answer])
    .filter(label => typeof label === 'string' && label.trim() !== ''));
  if (answers.every(labels => labels.length === 0)) return NO_ANSWER;
  return { outcome: 'person', answers };
}

/** Where `label` stands among a question's options: an exact label first, then one equal trimmed and case-folded. */
function labelIndex(options, label) {
  const labels = options.map(option => String(option?.label ?? ''));
  const exact = labels.indexOf(label);
  if (exact >= 0) return exact;
  const fold = text => text.trim().toLowerCase();
  return labels.findIndex(each => fold(each) === fold(label));
}

/**
 * One call's part of the note: `{call, outcome, questions, answers?, typed?}`.
 * Each answered question's labels become its option ids, several joined by
 * `, ` as Copilot's note gives a multi-select; a value that is no option's
 * label is the person's own words, kept as typed and listed under `typed`. A
 * question left unanswered is neither answered nor listed, and a call with no
 * answered question is not a person's.
 */
function partOf(entry, index, read) {
  const ids = Array.isArray(entry?.ids) ? entry.ids.map(String) : [];
  const none = { call: index, outcome: 'none', questions: ids };
  if (read.outcome !== 'person') return none;
  const part = { call: index, outcome: 'person', questions: [], answers: {}, typed: [] };
  ids.forEach((id, at) => {
    const labels = read.answers[at] ?? [];
    if (labels.length === 0) return;
    const options = entry.call?.questions?.[at]?.options ?? [];
    const optionIds = entry.options?.[at] ?? [];
    let ownWords = false;
    const values = labels.map(label => {
      const found = labelIndex(options, label);
      if (found >= 0 && optionIds[found] !== undefined) return String(optionIds[found]);
      ownWords = true;
      return label;
    });
    part.questions.push(id);
    part.answers[id] = values.join(', ');
    if (ownWords) part.typed.push(id);
  });
  return part.questions.length === 0 ? none : part;
}

/**
 * The note after one call's `part`, merged with the run's `current` note when
 * that note is of the same `record` and no write has used it yet (`bound`): a
 * part for the same call replaces the earlier one, and the parts of different
 * calls are unioned. `calls` is how many calls the record holds. The outcome
 * is `person` only while each of those calls has a part and every call's
 * latest part is a person's: a call never asked has no part, and it counts
 * against the note, so answers to a later call the session never asked are not
 * covered by the person's answer to an earlier one. A record of one call — the
 * only kind Claude Code and Copilot know — is `person` on its one person's
 * part. The note is the one Copilot's hook writes — `outcome`,
 * `at`, `questions`, and for a person `answers` (one question's value alone, a
 * map for several) and `typed` — plus `record` and `parts`, which the next
 * merge reads.
 */
export function mergeNote(current, part, record, at, calls = 1) {
  const mergeable = current !== null && typeof current === 'object' && current.record === record
    && current.bound !== true && Array.isArray(current.parts);
  const parts = [...(mergeable ? current.parts.filter(each => each?.call !== part.call) : []), part]
    .sort((a, b) => a.call - b.call);
  const unique = list => [...new Set(list)];
  const complete = parts.length >= calls;
  const note = { outcome: complete && parts.every(each => each.outcome === 'person') ? 'person' : 'none', at, questions: unique(parts.flatMap(each => each.questions ?? [])) };
  if (note.outcome === 'person') {
    const answers = Object.assign({}, ...parts.map(each => each.answers ?? {}));
    note.answers = note.questions.length === 1 ? answers[note.questions[0]] : answers;
    const typed = unique(parts.flatMap(each => each.typed ?? []));
    if (typed.length > 0) note.typed = typed;
  }
  note.record = record;
  note.parts = parts;
  return note;
}

/**
 * Record who answered one OpenCode question call: `root` is the project root,
 * `call` the question tool's arguments as they ran (after any hand-over),
 * `result` its `execute.after` payload or the `form.cancelled` event of its
 * form (`opencodeAnswers`), `now` the time in milliseconds. A run tied by its
 * record gets the merged note (`mergeNote`); a run tied without one (a question
 * the engine did not print) gets the outcome alone, its earlier parts and
 * answers dropped. Such a note lists the questions its run's earlier note
 * listed when the outcome is `none`, so what was asked stays on record, and no
 * question when it is `person`, so that answer covers no checkpoint. Returns
 * the run directories written. Never throws: what it cannot read or write is skipped.
 */
export function recordOpencodeAnswer({ root, call, result, now = Date.now() }) {
  const read = opencodeAnswers(result);
  const at = new Date(now).toISOString();
  const written = [];
  let runs;
  try { runs = tiedRuns(root, call, now, { shape: 'questions' }); } catch { return written; }
  for (const run of runs) {
    try {
      let note;
      if (run.entry) {
        note = mergeNote(readJson(path.join(run.dir, NOTE)), partOf(run.entry, run.index, read), run.record, at, run.calls);
      } else {
        const asked = read.outcome === 'none' ? readJson(path.join(run.dir, NOTE))?.questions : null;
        note = { outcome: read.outcome, at, questions: Array.isArray(asked) ? asked : [] };
      }
      writeNote(run.dir, note);
      written.push(run.dir);
    } catch { /* one run's failure leaves the others */ }
  }
  return written;
}

/** The stdin entry: the main session's result, noted in every run it is tied to. */
function main() {
  try {
    const input = JSON.parse(fs.readFileSync(0, 'utf8'));
    const agentType = typeof input?.agent_type === 'string' ? input.agent_type : '';
    if (agentType === '') {
      let call = null;
      try { call = argumentsOf(input); } catch { /* a call it cannot read is a free-form one */ }
      const root = projectRoot(typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd());
      const note = noteOf(input, call);
      for (const run of tiedRuns(root, call, Date.now())) {
        try { writeNote(run.dir, note); } catch { /* one run's failure leaves the others */ }
      }
    }
  } catch {
    // Fail open: nothing is recorded.
  }
  process.exitCode = 0;
}

if (isMainModule(import.meta.url)) main();
