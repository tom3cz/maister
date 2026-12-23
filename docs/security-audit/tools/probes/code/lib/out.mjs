/**
 * Shared by the code probes that run inside the probe containers: the one output
 * folder, and the shape every probe's lead record takes.
 *
 * A probe writes only under OUT (the container's one writable output mount), under
 * PROJECT (its throwaway project mount) and under /tmp (a tmpfs). Each probe ends
 * by writing `result.json`: per lead, a status and the steps of its attack path,
 * each marked shown or not, with the evidence that shows it. A lead is
 * `confirmed` only when every step is shown; otherwise it is `theoretical` and
 * the unshown steps are named; `rejected` carries the evidence against it.
 */

import fs from 'node:fs';
import path from 'node:path';

export const OUT = process.env.PROBE_OUT || '/out';
export const PROJECT = process.env.PROBE_PROJECT || '/project';
export const PLUGIN = process.env.PROBE_PLUGIN || '/plugin';

/** Write one JSON file under the output folder. */
export function writeJson(name, data) {
  const file = path.join(OUT, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
  return name;
}

/** Write one text file under the output folder. */
export function writeText(name, text) {
  const file = path.join(OUT, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  return name;
}

/** One step of an attack path: what it claims, whether this probe (or a cited line) shows it, and where. */
export function step(claim, shown, evidence, by = 'probe') {
  return { claim, shown: Boolean(shown), by, evidence };
}

/**
 * A lead's record from its steps. `rejectedBy` (a sentence) makes it rejected
 * whatever the steps say; otherwise every step shown is confirmed, and any step
 * not shown makes it theoretical with that step named.
 */
export function lead(id, summary, steps, { rejectedBy = null, notes = [] } = {}) {
  const unshown = steps.filter(each => !each.shown).map(each => each.claim);
  const status = rejectedBy ? 'rejected' : unshown.length ? 'theoretical' : 'confirmed';
  return { id, status, summary, steps, unshown, ...(rejectedBy ? { rejected_by: rejectedBy } : {}), notes };
}

/** Run `fn`, returning its value or the error message as `{error}`; a probe step never ends the probe. */
export async function attempt(fn) {
  try {
    return await fn();
  } catch (error) {
    return { error: String(error?.stack ?? error) };
  }
}
