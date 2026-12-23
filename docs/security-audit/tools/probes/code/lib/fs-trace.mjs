/**
 * Preload for the code probes (`node --import=<this file> ...`): records every
 * path the process opens, reads, stats or lists through `node:fs`, one JSON
 * line per distinct (call, path) in the file PROBE_FS_TRACE names. Used inside
 * the probe containers only, to show which files under the home folder a
 * plugin script reads (lead B11). It changes no result: each wrapped call
 * returns what the original returns.
 */

import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

const LOG = process.env.PROBE_FS_TRACE;
const append = fs.appendFileSync;
const seen = new Set();
let inside = false;

function note(call, target) {
  if (!LOG || inside) return;
  let text = null;
  if (typeof target === 'string') text = target;
  else if (target instanceof URL) text = target.pathname;
  else if (Buffer.isBuffer(target)) text = target.toString('utf8');
  if (text === null) return;
  const key = `${call} ${text}`;
  if (seen.has(key)) return;
  seen.add(key);
  inside = true;
  try {
    append(LOG, `${JSON.stringify({ pid: process.pid, call, path: text })}\n`);
  } catch {
    // a trace that cannot be written changes nothing
  } finally {
    inside = false;
  }
}

const SYNC = ['readFileSync', 'openSync', 'statSync', 'lstatSync', 'existsSync', 'readdirSync', 'accessSync', 'realpathSync', 'opendirSync'];
for (const name of SYNC) {
  const original = fs[name];
  if (typeof original !== 'function') continue;
  const wrapped = function (target, ...rest) {
    note(name, target);
    return original.call(this, target, ...rest);
  };
  if (original.native) wrapped.native = original.native;
  fs[name] = wrapped;
}
for (const name of ['readFile', 'open', 'stat', 'lstat', 'readdir', 'access']) {
  const original = fs.promises[name];
  fs.promises[name] = function (target, ...rest) {
    note(`promises.${name}`, target);
    return original.call(this, target, ...rest);
  };
}
syncBuiltinESMExports();
