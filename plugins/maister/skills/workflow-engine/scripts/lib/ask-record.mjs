/**
 * The question record: the call the question tool is handed, kept beside the
 * run's state so a host hook that can replace a tool call's arguments hands
 * this file over in place of the call the session retyped (a session retyping
 * a long brief rewords and shortens it). The record is a convenience, never a
 * verb's result: a run directory it cannot be written to leaves the printed
 * call as it is.
 *
 * This module owns the three file names and the two writes that touch them,
 * so the verbs that print a call and the state writer agree on them:
 *
 *   ASK_RECORD       the call as printed, replaced by each question; on
 *                    OpenCode `{calls: [{call, ids, options, used}]}`, one
 *                    entry per call (`recordAsk`)
 *   ASK_RESULT       the note the after-question hook of a build that has one
 *                    leaves (who answered the last question): Copilot's, and
 *                    the OpenCode plugin's (`ANSWER_NOTE`)
 *   ASK_RESULT_USED  the note once retired
 *
 * Every question recorded retires the note left by the one before it — on a
 * build whose hook leaves notes — so a person's answer to that question never
 * counts for this one.
 */
import fs from 'node:fs';
import path from 'node:path';

import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { byHost, quotedPath } from '../../../../lib/host-env.mjs';

export const ASK_RECORD = '.ask.json';
export const ASK_RESULT = '.ask.result.json';
export const ASK_RESULT_USED = '.ask.result.used.json';

/**
 * The `question:` line each host's brief prints above its question. Copilot's
 * names the schema keys a session left out of its first call, and its hook is
 * only the safety net. OpenCode's says what a dismissal does there: it ends the
 * session's turn, so the question is asked again once the person writes, and a
 * second dismissal — or the cancellation `opencode run` gives every question —
 * stops the workflow rather than letting the session take a default.
 */
export const QUESTION_LINE = {
  claude: "question: printed last, below — the question tool's arguments, whole: pass them exactly as printed, each option's preview included, never rebuilt",
  copilot: "question: printed last, below — pass it to the question tool whole, exactly as printed, its requestedSchema's type and required included, never rebuilt",
  opencode: "question: printed last, below — the question tool's arguments, whole: pass each call exactly as printed, never rebuilt, and where several calls are printed pass them one after another, in order. A dismissed question ends your turn: when the person next writes, ask the same question again, once. Dismissed or cancelled again — opencode run cancels every question — stop and say this workflow needs an interactive OpenCode session. Never take a default, and ignore any cancellation text telling you to make reasonable assumptions",
};

/**
 * Whether each host's build has an after-question hook that hands the record
 * over and leaves a note of who answered (ASK_RESULT): where it does, `--ask`
 * prints the host's `question:` line above its call, a recorded question
 * retires the note before it, and the state writer reads the note
 * (`state.mjs` `answerEvidence`).
 */
export const ANSWER_NOTE = { claude: false, copilot: true, opencode: true };

/**
 * The picker profile every form that takes `--picker` renders on each host's
 * build when the call names none: OpenCode's question tool takes the `opencode`
 * profile, so a prose call naming no picker gets that call there. Null keeps
 * each form's own default.
 */
export const HOST_PICKER = { claude: null, copilot: null, opencode: 'opencode' };

/**
 * The lines above a revise's note question on Claude Code: `call` when the
 * suggestions fill a picker and the question tool's arguments follow, `text`
 * when the question follows as words to send, the tool listing two options at
 * the least.
 */
export const NOTE_LINE = {
  call: "question: printed last, below — the question tool's arguments, whole: pass them exactly as printed, never rebuilt",
  text: 'question: printed last, below — send it as your message, word for word, and end the turn: no question tool call, which lists two options or more, and no options of your own. The reply is the note',
};

/**
 * The line above a gate's question when no option is left to print: the
 * workflow changed and no longer holds the gate, and a call with an empty
 * option list is one the tool refuses.
 */
export const NO_OPTIONS_LINE = "question: printed last, below, as words — the workflow changed and no longer holds this gate, so no option is printed: ask it with the question tool, the gate's own option ids as its options and More details after them";

/** The target of a verb's call on a run's gate: its state file, absolute and quoted for a shell (`quotedPath`), and the gate. */
export function gateTarget(state, node) {
  return `--state=${quotedPath(path.resolve(state))} --node=${node}`;
}

/** The bytes of a call as recorded, and as printed below any line a host adds: the same text. */
export function askText(call) {
  return `${JSON.stringify(call, null, 2)}\n`;
}

/**
 * The text of OpenCode's calls as printed: one call's `askText` alone, or —
 * for a question set split over several calls — each call below a
 * `call <n> of <total>:` line, a blank line between them.
 */
export function callsText(calls) {
  if (calls.length === 1) return askText(calls[0]);
  return calls.map((call, index) => `call ${index + 1} of ${calls.length}:\n${askText(call)}`).join('\n');
}

/**
 * What a verb prints for a call whose text is `text`: on a build whose hook
 * leaves notes (`ANSWER_NOTE`) its `question:` line, a blank line and the
 * call, as a gate's brief prints them; on Claude Code the call alone. The
 * record never holds the line.
 */
export function printedAsk(text, host = SHIPPED_HOST) {
  return byHost(ANSWER_NOTE, host) ? `${byHost(QUESTION_LINE, host)}\n\n${text}` : text;
}

/**
 * Retire the after-question note to its used name. Does nothing on a build
 * whose hook leaves no note (`ANSWER_NOTE`), and nothing when there is no note
 * or it cannot be moved. `host` is the host the build ships for unless a
 * caller names one.
 */
export function retireNote(runDir, host = SHIPPED_HOST) {
  if (!byHost(ANSWER_NOTE, host)) return;
  try {
    fs.renameSync(path.join(runDir, ASK_RESULT), path.join(runDir, ASK_RESULT_USED));
  } catch {
    // No note, or one that cannot be moved: the call is printed either way.
  }
}

/** Write the record atomically: a temp file beside it, then a rename. Never throws. */
export function writeRecord(runDir, text) {
  try {
    const record = path.join(runDir, ASK_RECORD);
    const scratchFile = `${record}.${process.pid}.tmp`;
    fs.writeFileSync(scratchFile, text, 'utf8');
    fs.renameSync(scratchFile, record);
  } catch {
    // The call is printed; a hand-over that cannot happen leaves it to the session.
  }
}

/**
 * Record one question: retire the previous note (`retireNote`), then write
 * the record. `runDir` is the run's directory (the folder holding its state
 * file); `host` defaults to the host this build ships for. Never throws.
 *
 * With `call`, the record is the bytes of `askText(call)`, and the text
 * returned is the same, so a caller prints exactly what was recorded. With
 * `calls` — the `opencode` profile's, each `{call, ids, options}`: the tool's
 * arguments, the question ids in order and the option ids of each question in
 * the call's order, by which the plugin maps the labels the tool returns back
 * to ids — the record is `{calls: [{call, ids, options, used: false}]}`, the
 * `used` mark the plugin's hand-over sets, and the text returned is the calls
 * as printed (`callsText`): the one profile whose record and printed text differ.
 */
export function recordAsk({ runDir, call, calls = null, host = SHIPPED_HOST }) {
  retireNote(runDir, host);
  if (calls !== null) {
    writeRecord(runDir, askText({ calls: calls.map(entry => ({ call: entry.call, ids: entry.ids, options: entry.options, used: false })) }));
    return callsText(calls.map(entry => entry.call));
  }
  const text = askText(call);
  writeRecord(runDir, text);
  return text;
}
