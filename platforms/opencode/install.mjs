#!/usr/bin/env node
/**
 * Installs, updates or removes Maister in OpenCode's global configuration:
 * `node install.mjs [install|update|remove] [--config-dir=<dir>]`.
 *
 * The entry is the folder that holds this script (the build folder), written
 * under the `plugins` key; OpenCode 2.5.1 drops an entry that names a file, and
 * the build's `package.json` is what makes the folder loadable. An earlier
 * OpenCode Maister is an entry, under `plugins` or the old `plugin`, whose
 * folder holds a `.claude-plugin/plugin.json` named `maister` and a
 * `lib/host.mjs` reading `opencode`; the new entry takes the first one's place
 * and the others go. The edit is on the file's text, so comments and layout
 * survive, and it is written through a temporary file and a rename that keeps
 * the file's mode; a symlinked file is written through to its target, so the
 * link stays. A shape the script cannot edit safely changes nothing and prints
 * the line to add by hand.
 *
 * The only process it starts is `<MAISTER_OPENCODE_BIN or opencode> debug paths`,
 * without a shell; a binary that cannot run falls through to the next source of
 * the configuration folder. It touches that one file and nothing else.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const MODES = ['install', 'update', 'remove'];
const KEYS = ['plugins', 'plugin'];

class Unsafe extends Error {}

// --- A scanner for JSON with comments: positions only, nothing is rewritten ---

function skipTrivia(text, i) {
  for (;;) {
    const c = text[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '﻿') i++;
    else if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; }
    else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new Unsafe('unterminated comment');
      i = end + 2;
    } else return i;
  }
}

function scanString(text, i) {
  let j = i + 1;
  while (j < text.length && text[j] !== '"') {
    if (text[j] === '\n') throw new Unsafe('unterminated string');
    j += text[j] === '\\' ? 2 : 1;
  }
  if (j >= text.length) throw new Unsafe('unterminated string');
  let value;
  try { value = JSON.parse(text.slice(i, j + 1)); } catch { throw new Unsafe('bad string'); }
  return { kind: 'string', start: i, end: j + 1, value };
}

function scanValue(text, at) {
  const i = skipTrivia(text, at);
  const c = text[i];
  if (c === '"') return scanString(text, i);
  if (c === '[' || c === '{') {
    const isArray = c === '[';
    const close = isArray ? ']' : '}';
    const node = { kind: isArray ? 'array' : 'object', start: i, items: [] };
    let j = skipTrivia(text, i + 1);
    while (text[j] !== close) {
      if (j >= text.length) throw new Unsafe('unterminated value');
      const item = {};
      if (!isArray) {
        if (text[j] !== '"') throw new Unsafe('bad key');
        const key = scanString(text, j);
        item.key = key.value;
        j = skipTrivia(text, key.end);
        if (text[j] !== ':') throw new Unsafe('missing colon');
        j++;
      }
      item.node = scanValue(text, j);
      item.start = item.node.start;
      item.end = item.node.end;
      j = skipTrivia(text, item.end);
      item.comma = -1;
      if (text[j] === ',') { item.comma = j; j = skipTrivia(text, j + 1); }
      else if (text[j] !== close) throw new Unsafe('missing comma');
      node.items.push(item);
    }
    node.close = j;
    node.end = j + 1;
    return node;
  }
  if (c === undefined) throw new Unsafe('missing value');
  let j = i;
  while (j < text.length && !/[\s,\]}/]/.test(text[j])) j++;
  if (j === i) throw new Unsafe('bad value');
  return { kind: 'other', start: i, end: j };
}

function parseConfig(text) {
  const root = scanValue(text, 0);
  if (skipTrivia(text, root.end) !== text.length) throw new Unsafe('text after the value');
  if (root.kind !== 'object') throw new Unsafe('the top level is not an object');
  return root;
}

// --- Entries ---

const slashes = (p) => p.split(path.sep).join('/').replace(/\\/g, '/');
const normalized = (p) => slashes(p).replace(/\/+$/, '');

function entryFolder(entry, configDir) {
  let p = entry;
  if (p.startsWith('file://')) {
    try { p = fileURLToPath(p); } catch { return null; }
  } else if (!(path.isAbsolute(p) || /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('./') || p.startsWith('../') || p.startsWith('.\\') || p.startsWith('..\\'))) {
    return null; // a package specifier, not a folder
  }
  p = path.resolve(configDir, p);
  if (/(^|[\\/])plugin\.mjs$/.test(p)) p = path.dirname(p);
  return p;
}

/** 'maister' when the folder is an OpenCode Maister, 'gone' when it is missing but looks like one, else null. */
function classify(entry, configDir, newEntry) {
  if (normalized(entry) === newEntry) return 'maister';
  const folder = entryFolder(entry, configDir);
  if (!folder) return null;
  if (!fs.existsSync(folder)) {
    return /maister/i.test(entry) || /(^|\/)dist\/opencode(\/plugin\.mjs)?$/.test(normalized(entry)) ? 'gone' : null;
  }
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(folder, '.claude-plugin/plugin.json'), 'utf8'));
    if (manifest?.name !== 'maister') return null;
    const host = fs.readFileSync(path.join(folder, 'lib/host.mjs'), 'utf8');
    return /SHIPPED_HOST\s*=\s*['"]opencode['"]/.test(host) ? 'maister' : null;
  } catch {
    return null;
  }
}

// --- Text edits ---

const lineIndent = (text, pos) => {
  const start = text.lastIndexOf('\n', pos - 1) + 1;
  return /^[ \t]*/.exec(text.slice(start, pos))[0];
};
const skipSpace = (text, i) => { while (/\s/.test(text[i] ?? '')) i++; return i; };

/** Edits that remove the items of `array` at the indexes in `drop`, keeping commas valid. */
function removalEdits(text, array, drop) {
  const items = array.items;
  const edits = [];
  const kept = items.map((_, i) => i).filter((i) => !drop.has(i));
  const lastKept = kept.length ? kept[kept.length - 1] : -1;
  let i = 0;
  while (i < items.length) {
    if (!drop.has(i)) { i++; continue; }
    let j = i;
    while (j + 1 < items.length && drop.has(j + 1)) j++;
    const first = items[i];
    const last = items[j];
    if (j === items.length - 1 && lastKept >= 0) {
      // A run at the end: the comma of the last kept item goes with it.
      const prev = items[lastKept];
      const tail = last.comma >= 0 ? last.comma + 1 : last.end;
      edits.push({ from: prev.comma, to: tail, text: '' });
    } else if (j === items.length - 1) {
      edits.push({ from: first.start, to: last.comma >= 0 ? last.comma + 1 : last.end, text: '' });
    } else {
      edits.push({ from: first.start, to: skipSpace(text, last.comma + 1), text: '' });
    }
    i = j + 1;
  }
  return edits;
}

/** The edit that adds `value` (a JSON string literal) at the end of the array. */
function appendEdit(text, array, value) {
  const items = array.items;
  if (items.length) {
    const last = items[items.length - 1];
    const multiline = text.slice(items[0].start - 1, last.start).includes('\n') || /\n/.test(text.slice(array.start, items[0].start));
    const sep = multiline ? `,\n${lineIndent(text, last.start)}` : ', ';
    return { from: last.end, to: last.end, text: `${sep}${value}` };
  }
  const inner = text.slice(array.start + 1, array.close);
  if (inner.includes('\n')) {
    const indent = lineIndent(text, array.start);
    return { from: array.start + 1, to: array.close, text: `\n${indent}  ${value}\n${indent}` };
  }
  return { from: array.start + 1, to: array.close, text: value };
}

/** The edit that adds a `plugins` key holding `value` to the top-level object. */
function addKeyEdit(text, root, value) {
  const items = root.items;
  if (items.length) {
    const last = items[items.length - 1];
    const multiline = text.slice(root.start, last.start).includes('\n');
    if (multiline) {
      const indent = lineIndent(text, last.start);
      return { from: last.end, to: last.end, text: `,\n${indent}"plugins": [\n${indent}  ${value}\n${indent}]` };
    }
    return { from: last.end, to: last.end, text: `, "plugins": [${value}]` };
  }
  return { from: root.start + 1, to: root.close, text: `\n  "plugins": [\n    ${value}\n  ]\n` };
}

function applyEdits(text, edits) {
  const sorted = [...edits].sort((a, b) => b.from - a.from || b.to - a.to);
  let out = text;
  for (const e of sorted) out = out.slice(0, e.from) + e.text + out.slice(e.to);
  return out;
}

// --- The plan ---

/**
 * What to do to `text` for a mode. Returns {text, removed, added, gone}; throws Unsafe
 * when the shape cannot be edited safely.
 */
function plan(text, mode, newEntry, configDir) {
  const root = parseConfig(text);
  const arrays = {};
  for (const key of KEYS) {
    const found = root.items.filter((p) => p.key === key);
    if (found.length > 1) throw new Unsafe(`"${key}" appears twice`);
    if (found[0]) {
      if (found[0].node.kind !== 'array') throw new Unsafe(`"${key}" is not a list`);
      arrays[key] = found[0].node;
    }
  }
  const earlier = [];
  const gone = [];
  for (const key of KEYS) {
    (arrays[key]?.items ?? []).forEach((item, index) => {
      if (item.node.kind !== 'string') return;
      const kind = classify(item.node.value, configDir, newEntry);
      if (kind === 'maister') earlier.push({ key, index, value: item.node.value });
      else if (kind === 'gone') gone.push(item.node.value);
    });
  }
  const edits = [];
  const drop = { plugins: new Set(), plugin: new Set() };
  const removed = [];
  let added = false;
  const value = JSON.stringify(newEntry);

  if (mode === 'remove') {
    for (const e of earlier) { drop[e.key].add(e.index); removed.push(e.value); }
  } else {
    const first = earlier[0];
    for (const e of earlier) {
      if (e === first && e.key === 'plugins') {
        if (e.value !== newEntry) {
          const item = arrays.plugins.items[e.index];
          edits.push({ from: item.start, to: item.end, text: value });
          removed.push(e.value);
          added = true;
        }
      } else {
        drop[e.key].add(e.index);
        removed.push(e.value);
      }
    }
    if (!first || first.key !== 'plugins') {
      edits.push(arrays.plugins ? appendEdit(text, arrays.plugins, value) : addKeyEdit(text, root, value));
      added = true;
    }
  }
  for (const key of KEYS) {
    if (drop[key].size) edits.push(...removalEdits(text, arrays[key], drop[key]));
  }
  return { text: applyEdits(text, edits), removed, added, gone };
}

// --- Where the configuration lives ---

function configDirectory(args, env) {
  const flag = args.find((a) => a.startsWith('--config-dir='));
  if (flag) return path.resolve(flag.slice('--config-dir='.length));
  try {
    const bin = env.MAISTER_OPENCODE_BIN || 'opencode';
    const printed = execFileSync(bin, ['debug', 'paths'], { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'], env });
    const line = /^config[ \t]+(.+?)\s*$/m.exec(printed);
    if (line) return path.resolve(line[1]);
  } catch { /* falls through to the next source */ }
  if (env.XDG_CONFIG_HOME) return path.join(env.XDG_CONFIG_HOME, 'opencode');
  return path.join(os.homedir(), '.config', 'opencode');
}

function configFile(dir) {
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
  }
  return path.join(dir, 'opencode.json');
}

/** The file a write lands in: a symlinked configuration (a dotfile manager's link) is written through to its target. */
function writeTarget(file) {
  let link;
  try { link = fs.lstatSync(file); } catch { return file; }
  if (!link.isSymbolicLink()) return file;
  try { return fs.realpathSync(file); } catch { return path.resolve(path.dirname(file), fs.readlinkSync(file)); }
}

function writeAtomically(file, text) {
  const target = writeTarget(file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  // An existing file keeps its mode (it may hold provider keys at 600); a new one takes the default.
  let mode;
  try { mode = fs.statSync(target).mode & 0o777; } catch { mode = undefined; }
  const tmp = `${target}.maister-${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, mode === undefined ? undefined : { mode });
    if (mode !== undefined) fs.chmodSync(tmp, mode); // the umask applies to the mode given at creation
    fs.renameSync(tmp, target);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// --- Main ---

export function main(argv = process.argv.slice(2), env = process.env, say = (line) => console.log(line)) {
  const mode = argv.find((a) => !a.startsWith('--')) ?? 'install';
  if (!MODES.includes(mode)) {
    say(`Unknown mode "${mode}". Use: node install.mjs [install|update|remove] [--config-dir=<dir>]`);
    return 2;
  }
  const entry = normalized(path.dirname(fileURLToPath(import.meta.url)));
  const dir = configDirectory(argv, env);
  const file = configFile(dir);
  const exists = fs.existsSync(file);
  const manualRemoval = `opencode plugin remove ${entry}`;

  if (!exists && mode === 'remove') {
    say(`No configuration file at ${file}: nothing to remove.`);
    return 0;
  }

  let result;
  try {
    result = exists
      ? plan(fs.readFileSync(file, 'utf8'), mode, entry, dir)
      : { text: `{\n  "plugins": [\n    ${JSON.stringify(entry)}\n  ]\n}\n`, removed: [], added: true, gone: [] };
  } catch (err) {
    if (!(err instanceof Unsafe)) throw err;
    say(`${file} has a shape this script does not edit safely (${err.message}), so it changed nothing.`);
    say(mode === 'remove'
      ? `Remove the Maister entry by hand, or run: ${manualRemoval}`
      : `Add this entry to the "plugins" list by hand: ${JSON.stringify(entry)}`);
    return 1;
  }

  if (result.text !== (exists ? fs.readFileSync(file, 'utf8') : null)) writeAtomically(file, result.text);

  say(`Configuration: ${file}`);
  for (const value of result.removed) say(`Removed: ${value}`);
  if (result.added) say(`Added: ${entry}`);
  if (!result.removed.length && !result.added) {
    say(mode === 'remove' ? 'No Maister entry found: nothing changed.' : `Already installed: ${entry} (nothing changed).`);
  }
  for (const value of result.gone) {
    say(`Left in place, because its folder is gone and it cannot be checked: ${JSON.stringify(value)}`);
    say(`If it is an earlier Maister, delete that line from ${file} by hand, or run: opencode plugin remove ${value}`);
  }
  if (mode === 'remove') say(`Alternative: ${manualRemoval}`);
  say('Restart OpenCode, and run `opencode service restart`: the background service otherwise keeps the old plugin.');
  return 0;
}

/** Whether Node was started on this script: real paths on both sides, since Node resolves the main module through symlinks. */
function startedHere(argv1 = process.argv[1]) {
  if (!argv1) return false;
  try {
    const self = fs.realpathSync(fileURLToPath(import.meta.url));
    const started = fs.realpathSync(argv1);
    return process.platform === 'win32' ? self.toLowerCase() === started.toLowerCase() : self === started;
  } catch {
    return false;
  }
}

if (startedHere()) {
  process.exitCode = main();
}
