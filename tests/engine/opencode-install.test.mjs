import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { ROOT } from '../helpers.mjs';

// The OpenCode install script. Every run is given `--config-dir` into a scratch
// folder, and MAISTER_OPENCODE_BIN points at a path that does not exist, so the
// real binary is never started and no real configuration is read or written.
// The script is copied into a scratch "build folder", because the entry it
// writes is the folder that holds it.

const SCRIPT = path.join(ROOT, 'platforms/opencode/install.mjs');
const scratch = [];
after(() => { for (const dir of scratch) fs.rmSync(dir, { recursive: true, force: true }); });

function temp(label) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), `maister-oc-install-${label}-`)));
  scratch.push(dir);
  return dir;
}

/** A scratch world: the build folder (holding a copy of the script) and the configuration folder. */
function world() {
  const base = temp('w');
  const out = path.join(base, 'out');
  const config = path.join(base, 'config');
  fs.mkdirSync(out, { recursive: true });
  fs.mkdirSync(config, { recursive: true });
  fs.copyFileSync(SCRIPT, path.join(out, 'install.mjs'));
  return { base, out, config, entry: out.split(path.sep).join('/'), file: path.join(config, 'opencode.json') };
}

/** A folder that is an earlier OpenCode Maister build: manifest named maister, host reading opencode. */
function earlierBuild(base, name, host = 'opencode') {
  const dir = path.join(base, name);
  fs.mkdirSync(path.join(dir, '.claude-plugin'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'maister', version: '1.0.0' }));
  fs.writeFileSync(path.join(dir, 'lib/host.mjs'), `export const SHIPPED_HOST = '${host}';\n`);
  return dir.split(path.sep).join('/');
}

function run(w, args = [], env = {}) {
  const res = spawnSync(process.execPath, [path.join(w.out, 'install.mjs'), `--config-dir=${w.config}`, ...args], {
    encoding: 'utf8',
    env: { ...process.env, MAISTER_OPENCODE_BIN: path.join(w.base, 'no-such-opencode'), ...env },
  });
  return { status: res.status, out: res.stdout + res.stderr };
}

const read = (w) => fs.readFileSync(w.file, 'utf8');

test('installing twice is byte-identical, also with another plugin after Maister', () => {
  const w = world();
  fs.writeFileSync(w.file, `{\n  "plugins": [\n    "other-plugin"\n  ]\n}\n`);
  assert.equal(run(w).status, 0);
  const first = read(w);
  assert.ok(first.includes(JSON.stringify(w.entry)));
  assert.equal(run(w, ['update']).status, 0);
  assert.equal(read(w), first);

  const old = earlierBuild(w.base, 'old');
  fs.writeFileSync(w.file, `{\n  "plugins": [\n    ${JSON.stringify(old)},\n    "other-plugin"\n  ]\n}\n`);
  assert.equal(run(w).status, 0);
  const second = read(w);
  assert.equal(run(w).status, 0);
  assert.equal(read(w), second);
  assert.ok(second.indexOf(JSON.stringify(w.entry)) < second.indexOf('other-plugin'));
});

test('an earlier Maister entry is replaced in place and other earlier entries are removed', () => {
  const w = world();
  const a = earlierBuild(w.base, 'a');
  const b = earlierBuild(w.base, 'b');
  const c = earlierBuild(w.base, 'c');
  fs.writeFileSync(w.file, JSON.stringify({ plugin: [b], plugins: ['x', `${a}/plugin.mjs`, 'y', c] }, null, 2));
  const res = run(w);
  assert.equal(res.status, 0, res.out);
  const parsed = JSON.parse(read(w));
  assert.deepEqual(parsed.plugins, ['x', w.entry, 'y']);
  assert.deepEqual(parsed.plugin, []);
  assert.match(res.out, /opencode service restart/);
});

test('comments and other entries survive', () => {
  const w = world();
  const old = earlierBuild(w.base, 'old');
  const text = `// top comment\n{\n  /* keep */ "theme": "dark", // trailing\n  "plugins": [\n    "first", // one\n    ${JSON.stringify(old)}, // maister\n    "last" /* end */\n  ]\n}\n`;
  fs.writeFileSync(w.file, text);
  assert.equal(run(w).status, 0);
  assert.equal(read(w), text.replace(JSON.stringify(old), JSON.stringify(w.entry)));

  fs.writeFileSync(w.file, `{\n  // no list yet\n  "theme": "dark"\n}\n`);
  assert.equal(run(w).status, 0);
  const after = read(w);
  assert.match(after, /\/\/ no list yet/);
  assert.deepEqual(JSON.parse(after.replace(/\/\/.*\n/, '')), { theme: 'dark', plugins: [w.entry] });
});

test('a fake ~/.claude/skills/maister is untouched', () => {
  const w = world();
  const home = path.join(w.base, 'home');
  const skill = path.join(home, '.claude/skills/maister/SKILL.md');
  fs.mkdirSync(path.dirname(skill), { recursive: true });
  fs.writeFileSync(skill, 'fake skill\n');
  const before = fs.statSync(skill).mtimeMs;
  assert.equal(run(w, [], { HOME: home, USERPROFILE: home }).status, 0);
  assert.equal(run(w, ['remove'], { HOME: home, USERPROFILE: home }).status, 0);
  assert.equal(fs.readFileSync(skill, 'utf8'), 'fake skill\n');
  assert.equal(fs.statSync(skill).mtimeMs, before);
  assert.deepEqual(fs.readdirSync(w.config), ['opencode.json']);
  assert.deepEqual(fs.readdirSync(home), ['.claude']);
});

test('remove leaves no Maister entry and changes nothing else', () => {
  const w = world();
  const old = earlierBuild(w.base, 'old');
  fs.writeFileSync(w.file, `{\n  "plugins": [\n    "keep-1", // a\n    ${JSON.stringify(w.entry)},\n    "keep-2"\n  ],\n  "plugin": [${JSON.stringify(old)}]\n}\n`);
  const res = run(w, ['remove']);
  assert.equal(res.status, 0, res.out);
  assert.equal(read(w), `{\n  "plugins": [\n    "keep-1", // a\n    "keep-2"\n  ],\n  "plugin": []\n}\n`);
  assert.match(res.out, /opencode plugin remove/);
});

test('an entry whose folder is gone is left in place, with its text and the manual removal line printed', () => {
  const w = world();
  const gone = `${w.base.split(path.sep).join('/')}/gone/maister/dist/opencode`;
  const text = `{\n  "plugins": [${JSON.stringify(gone)}]\n}\n`;
  fs.writeFileSync(w.file, text);
  const res = run(w);
  assert.equal(res.status, 0, res.out);
  assert.ok(read(w).includes(JSON.stringify(gone)));
  assert.ok(read(w).includes(JSON.stringify(w.entry)));
  assert.ok(res.out.includes(gone));
  assert.match(res.out, /opencode plugin remove/);
});

test('an unsafe file shape changes nothing and prints the manual line', () => {
  const w = world();
  for (const text of ['["not", "an", "object"]', '{ "plugins": "oops" }', '{ "plugins": [ "a" ', '{ "plugins": [], "plugins": [] }']) {
    fs.writeFileSync(w.file, text);
    const res = run(w);
    assert.equal(res.status, 1, text);
    assert.equal(read(w), text);
    assert.ok(res.out.includes(JSON.stringify(w.entry)), text);
    assert.deepEqual(fs.readdirSync(w.config), ['opencode.json']);
  }
});

// ---- gap analysis (group 13) ----------------------------------------------

test('the file edited is opencode.json when it exists, else opencode.jsonc, else a new opencode.json holding the entry', () => {
  const both = world();
  const jsonc = path.join(both.config, 'opencode.jsonc');
  fs.writeFileSync(both.file, '{\n  "theme": "dark"\n}\n');
  fs.writeFileSync(jsonc, '{\n  "theme": "light"\n}\n');
  assert.equal(run(both).status, 0);
  assert.ok(read(both).includes(JSON.stringify(both.entry)), 'opencode.json is edited');
  assert.equal(fs.readFileSync(jsonc, 'utf8'), '{\n  "theme": "light"\n}\n', 'opencode.jsonc is left as it was');

  const only = world();
  const onlyJsonc = path.join(only.config, 'opencode.jsonc');
  fs.writeFileSync(onlyJsonc, '// mine\n{\n  "plugins": []\n}\n');
  assert.equal(run(only).status, 0);
  assert.ok(fs.readFileSync(onlyJsonc, 'utf8').includes(JSON.stringify(only.entry)));
  assert.deepEqual(fs.readdirSync(only.config), ['opencode.jsonc'], 'no opencode.json is created beside it');

  const none = world();
  assert.equal(run(none).status, 0);
  assert.deepEqual(JSON.parse(read(none)), { plugins: [none.entry] });
});

test('with no --config-dir and no runnable binary the configuration goes under XDG_CONFIG_HOME, and an unknown mode exits 2 changing nothing', () => {
  const w = world();
  const xdg = path.join(w.base, 'xdg');
  const res = spawnSync(process.execPath, [path.join(w.out, 'install.mjs')], {
    encoding: 'utf8',
    env: { ...process.env, MAISTER_OPENCODE_BIN: path.join(w.base, 'no-such-opencode'), XDG_CONFIG_HOME: xdg },
  });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(xdg, 'opencode', 'opencode.json'), 'utf8')), { plugins: [w.entry] });

  const bad = run(w, ['frobnicate']);
  assert.equal(bad.status, 2);
  assert.match(bad.out, /Unknown mode/);
  assert.deepEqual(fs.readdirSync(w.config), [], 'nothing written to the --config-dir');
});

// ---- verification fixes: file mode, a symlinked configuration, a symlinked start ----

/** Makes a symlink, or returns false where the platform refuses one (Windows without the privilege). */
function trySymlink(target, link, type) {
  try { fs.symlinkSync(target, link, type); return true; } catch { return false; }
}

test('a configuration at mode 600 stays 600 after install', (t) => {
  if (process.platform === 'win32') { t.skip('Windows has no POSIX file modes'); return; }
  const w = world();
  fs.writeFileSync(w.file, '{\n  "provider": { "key": "secret" }\n}\n');
  fs.chmodSync(w.file, 0o600);
  const res = run(w);
  assert.equal(res.status, 0, res.out);
  assert.ok(read(w).includes(JSON.stringify(w.entry)));
  assert.equal(fs.statSync(w.file).mode & 0o777, 0o600);
});

test('a symlinked configuration keeps its link, and the file it points at gets the change', (t) => {
  const w = world();
  const dotfiles = path.join(w.base, 'dotfiles');
  fs.mkdirSync(dotfiles);
  const target = path.join(dotfiles, 'opencode.json');
  fs.writeFileSync(target, '{\n  "theme": "dark"\n}\n');
  if (!trySymlink(target, w.file, 'file')) { t.skip('symlinks cannot be made here'); return; }
  const res = run(w);
  assert.equal(res.status, 0, res.out);
  assert.ok(fs.lstatSync(w.file).isSymbolicLink(), 'the link is still a link');
  assert.equal(fs.readlinkSync(w.file), target);
  assert.ok(fs.readFileSync(target, 'utf8').includes(JSON.stringify(w.entry)), 'the target holds the entry');
  assert.deepEqual(fs.readdirSync(dotfiles), ['opencode.json'], 'no temporary file is left beside the target');
  assert.deepEqual(fs.readdirSync(w.config), ['opencode.json'], 'no temporary file is left beside the link');
});

test('install started through a symlinked path does its work', (t) => {
  const w = world();
  const link = path.join(w.base, 'linked-build');
  if (!trySymlink(w.out, link, process.platform === 'win32' ? 'junction' : 'dir')) { t.skip('symlinks cannot be made here'); return; }
  const res = spawnSync(process.execPath, [path.join(link, 'install.mjs'), `--config-dir=${w.config}`], {
    encoding: 'utf8',
    env: { ...process.env, MAISTER_OPENCODE_BIN: path.join(w.base, 'no-such-opencode') },
  });
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /Added:/);
  assert.deepEqual(JSON.parse(read(w)), { plugins: [w.entry] });
});
