// Reading the driver's logs. Every log is jsonl with an ISO time `t`:
//   events.jsonl  {t, type, data}                 the server's event stream (GET /api/event)
//   files.jsonl   {t, kind:"change", file, mtimeMs, ...} on each change of a watched file,
//                 {t, kind:"sample", ...} every 5 s
//   driver.jsonl  {t, kind, ...}                   what the driver did (start, form replies, end)
import { readFileSync, existsSync } from 'node:fs';

export function readJsonl(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
}

export const timeMs = (rec) => Date.parse(rec.t);

/** File-change times for the stall clock: each watched file's new mtime, and each rise of the
 *  newest mtime anywhere in the project (outside .git and node_modules). */
export function fileChangeTimes(fileRecords) {
  const out = [];
  let newest = -Infinity;
  for (const r of fileRecords) {
    if (r.kind === 'change' && Number.isFinite(r.mtimeMs)) out.push(r.mtimeMs);
    if (r.kind === 'sample' && Number.isFinite(r.projectNewestMs) && r.projectNewestMs > newest) {
      if (newest !== -Infinity) out.push(r.projectNewestMs);
      newest = r.projectNewestMs;
    }
  }
  return out.sort((a, b) => a - b);
}

/** Session tree from session.created events: id -> parentID (undefined for a main session). */
export function sessionParents(events) {
  const parents = new Map();
  for (const e of events) if (e.type === 'session.created') parents.set(e.data.sessionID, e.data.parentID);
  return parents;
}

export function isInTree(parents, sessionID, rootID) {
  const seen = new Set();
  for (let s = sessionID; s && !seen.has(s); s = parents.get(s)) {
    if (s === rootID) return true;
    seen.add(s);
  }
  return false;
}

/** The session an event belongs to: most name it at the top, a shell in its metadata, a form and a job inside. */
export const sessionOf = (e) => e.data?.sessionID ?? e.data?.info?.metadata?.sessionID ?? e.data?.info?.sessionID ?? e.data?.form?.sessionID ?? null;
