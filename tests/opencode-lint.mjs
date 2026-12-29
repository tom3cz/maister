#!/usr/bin/env node
/**
 * The OpenCode build lint: what `make validate` checks of the OpenCode version
 * of the plugin that `platforms/opencode/build.mjs` writes. The build refuses
 * a construct it cannot rewrite; this lint is the second look at the finished
 * folder, so a rewrite that quietly stopped matching, or a file added later
 * that carries a Claude Code or Copilot construct, fails here.
 *
 * It fails on each of these:
 *  - the folder is no plugin package: no `package.json` exporting `./server`
 *    as `./plugin.mjs`, or no `registry.json`;
 *  - a Claude-only tool name in shipped markdown, `registry.json`, the
 *    generated commands or the two rewritten reminder scripts: the Claude Code
 *    tool names, a bare `Bash` word outside "Git Bash", the `Explore`
 *    agent-type forms (never the English word), `general-purpose`, a
 *    backticked `Plan`;
 *  - a `maister:` form in shipped markdown or `registry.json`, an unprefixed
 *    frontmatter name, a `maister-<name>` naming nothing registered;
 *  - a `model:` line in an agent, a model name in `registry.json` or in init's
 *    block;
 *  - `CLAUDE_PLUGIN_ROOT`, `CLAUDE_PROJECT_DIR` or `CLAUDE_CONFIG_DIR` in
 *    markdown, `plugin.mjs`, `jobs.mjs` or `install.mjs`;
 *  - a `SHIPPED_HOST` other than `opencode`;
 *  - a `*.sh` file, `hooks.json`, `display.mjs`, `child_process` in a hook
 *    script, `plugin.mjs` or `jobs.mjs`, an import in `plugin.mjs` other than
 *    `@opencode/plugin` and relative ones;
 *  - a picker or host marker, or `--picker=rich|plain`, in the same files as
 *    the tool-name check;
 *  - an agent without the containment, scratch-file and search-scope
 *    sentences, which this lint reads from the Makefile's `CONTAINMENT`,
 *    `SCRATCH` and `SEARCH` so one copy is kept;
 *  - a citation of this repository's `docs/`.
 *
 * Not checked, on purpose: the engine's `.mjs` files, which keep "Task tool",
 * `general-purpose`, `--picker=rich` and `rich-picker` where the engine reads
 * them for another host, and the two `references/grammar.md` table rows that
 * keep the definition spellings of the built-in agent types.
 *
 * Usage: `node tests/opencode-lint.mjs [--root=<dir>] [--variant=<dir>]`.
 * The root is this repository (its Makefile and docs/) and the variant is the
 * OpenCode build, resolved against the root; it defaults to `dist/opencode`
 * and must exist.
 *
 * Output: one `FAIL: <path>:<line>: <reason>` line per finding, the path
 * relative to the variant. Exit 1 after printing every finding, 0 when there
 * is none, and 2 on a usage error.
 *
 * Repository tooling: it never ships under `plugins/`, and it sits outside
 * `tests/engine/` so `make test`'s glob never runs it as a test. Zero
 * dependencies, `node:` builtins only.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_VARIANT = 'dist/opencode';
const MAIN_SCRIPTS = ['plugin.mjs', 'jobs.mjs'];
const REMINDER_SCRIPTS = ['hooks/skill-invocation-reminder.mjs', 'hooks/post-compact-reminder.mjs'];
const GRAMMAR = 'skills/workflow-engine/references/grammar.md';
const GRAMMAR_ROWS = [/^\| `delegates` \|/, /^\| `subagents-unknown-agent:/];

/** The Claude-only tool names, in markdown and in registry.json. */
const TOOL_NAMES = [
  [/AskUserQuestion/, 'AskUserQuestion'],
  [/\bTask [Tt]ool\b/, 'the Task tool'],
  [/\bSkill tool\b/, 'the Skill tool'],
  [/subagent_type/, 'subagent_type'],
  [/WebSearch|WebFetch/, 'a Claude Code web tool'],
  [/EnterPlanMode|ExitPlanMode/, 'a plan-mode tool'],
  [/(?<!Git )\bBash\b/, 'the Bash tool'],
  [/subagent_type\s*[=:]\s*["'`]?Explore\b|`- Explore:`|`Explore`|\bExplore (?:agent|agents|subagent|subagents)\b/, 'the Explore agent type'],
  [/general-purpose/, 'the general-purpose agent type'],
  [/`Plan`/, 'the Plan agent type'],
];
/** The same check for the two reminder scripts, which are JavaScript: only the names a script's text can hold. */
const SCRIPT_TOOL_NAMES = TOOL_NAMES.filter(([, what]) => /AskUserQuestion|Task tool|Skill tool|subagent_type|web tool|plan-mode/.test(what));
const PICKER_AND_HOST = [
  [/--picker=(?:rich|plain)\b/, 'a --picker flag'],
  [/<!--\s*\/?(?:rich-picker|plain-picker|claude-code|copilot)\b/, 'a picker or host marker'],
];
const PLUGIN_ROOT_NAMES = [[/CLAUDE_(?:PLUGIN_ROOT|PROJECT_DIR|CONFIG_DIR)\b/, 'a Claude Code environment variable']];
/** A model name, as a provider or Claude alias would spell one. */
const MODEL_NAME = /\b(?:claude-[a-z0-9.-]+|gpt-[a-z0-9.-]+|gemini-[a-z0-9.-]+|qwen[a-z0-9.-]*|(?:opus|sonnet|haiku)\b)/i;

/** The Makefile's one-line sentence variables, as the Makefile spells them. */
function makefileSentences(root) {
  const file = path.join(root, 'Makefile');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const sentences = {};
  for (const name of ['CONTAINMENT', 'SCRATCH', 'SEARCH']) {
    const hit = new RegExp(`^${name} = (.+)$`, 'm').exec(text);
    if (hit) sentences[name] = hit[1];
  }
  return sentences;
}

/** Every file under `dir`, as paths relative to it with forward slashes, in a stable order. */
function filesUnder(dir, base = dir) {
  const files = [];
  let names = [];
  try {
    names = fs.readdirSync(dir).sort();
  } catch {
    return files;
  }
  for (const name of names) {
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isDirectory()) files.push(...filesUnder(full, base));
    else if (stat.isFile()) files.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return files;
}

const frontmatter = text => {
  const lines = text.split(/\r?\n/);
  if (lines[0] !== '---') return [];
  const end = lines.indexOf('---', 1);
  return end === -1 ? [] : lines.slice(1, end);
};

/** Every finding in the OpenCode build at `variant`, as FAIL lines. `root` is this repository. */
export function lintVariant(variant, root = REPO) {
  const failures = [];
  const fail = (file, line, why) => failures.push(`FAIL: ${file}:${line}: ${why}`);
  const files = filesUnder(variant);
  const text = new Map();
  const read = file => {
    if (!text.has(file)) text.set(file, fs.readFileSync(path.join(variant, file), 'utf8').split(/\r?\n/));
    return text.get(file);
  };
  /** Report each pattern of `list` on each line of `file`, but not on a line `skip` names. */
  const scan = (file, list, skip = () => false) => {
    read(file).forEach((line, index) => {
      if (skip(line)) return;
      for (const [pattern, what] of list) {
        const hit = pattern.exec(line);
        if (hit) fail(file, index + 1, `${what} in the OpenCode build: ${hit[0].trim()}`);
      }
    });
  };

  // The package: the plugin's entry, as the install script writes it.
  const pkgPath = path.join(variant, 'package.json');
  if (!fs.existsSync(pkgPath)) fail('package.json', 1, 'no package.json; OpenCode loads the build folder as a package');
  else {
    let pkg = null;
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch {
      fail('package.json', 1, 'package.json is not valid JSON');
    }
    if (pkg && pkg.exports?.['./server'] !== './plugin.mjs') fail('package.json', 1, 'package.json does not export "./server" as "./plugin.mjs"');
  }
  if (!files.includes('plugin.mjs')) fail('plugin.mjs', 1, 'no plugin.mjs, the entry package.json names');
  if (!files.includes('registry.json')) fail('registry.json', 1, 'no registry.json');

  // What OpenCode registers, for the maister-<name> check.
  const registered = new Set();
  let registry = null;
  if (files.includes('registry.json')) {
    try {
      registry = JSON.parse(read('registry.json').join('\n'));
    } catch {
      fail('registry.json', 1, 'registry.json is not valid JSON');
    }
  }
  for (const list of Object.values(registry ?? {})) {
    if (!Array.isArray(list)) continue;
    for (const entry of list) if (typeof entry?.id === 'string') registered.add(entry.id.replace(/^maister-/, ''));
  }

  // The build writes its own absolute path into the markdown; a folder name
  // such as maister-oc is that path's, not a registered name.
  const firstPath = registry?.skills?.find(s => typeof s?.path === 'string')?.path;
  const buildPath = firstPath ? firstPath.replace(/\/skills\/.*$/, '') : null;

  const markdown = files.filter(f => f.endsWith('.md'));
  const checkedText = [...markdown, ...(registry ? ['registry.json'] : [])];
  const docs = fs.existsSync(path.join(root, 'docs'))
    ? fs.readdirSync(path.join(root, 'docs')).filter(n => n.endsWith('.md')).map(n => n.slice(0, -3))
    : [];
  const docsCitation = new RegExp(`docs/(?:(?:${docs.map(d => d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') || '(?!)'})\\.md|decisions/(?:[0-9]|README))`);

  for (const file of checkedText) {
    scan(file, [...TOOL_NAMES, ...PICKER_AND_HOST], line => file === GRAMMAR && GRAMMAR_ROWS.some(row => row.test(line)));
    scan(file, [[/\bmaister:[A-Za-z0-9_-]/, 'a maister:<name> form']]);
    scan(file, PLUGIN_ROOT_NAMES);
    read(file).forEach((line, index) => {
      if (docsCitation.test(line.replace(/\.maister\/docs\//g, ''))) fail(file, index + 1, "a citation of this repository's docs/, which an install does not include");
      const bare = buildPath ? line.split(buildPath).join('') : line;
      for (const hit of bare.matchAll(/(?<![\w.-])\/?maister-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)/g)) {
        if (!registered.has(hit[1])) fail(file, index + 1, `maister-${hit[1]} names nothing registered`);
      }
    });
  }
  for (const file of REMINDER_SCRIPTS) {
    if (!files.includes(file)) fail(file, 1, 'a reminder script the build rewrites is missing');
    else scan(file, [...SCRIPT_TOOL_NAMES, ...PICKER_AND_HOST]);
  }

  // The registry holds no model name; an agent carries no model: line.
  if (registry) {
    read('registry.json').forEach((line, index) => {
      if (/"model"\s*:/.test(line) || MODEL_NAME.test(line)) fail('registry.json', index + 1, 'a model name in registry.json');
    });
  }
  for (const file of markdown.filter(f => /^agents\/[^/]+\.md$/.test(f))) {
    const lines = frontmatter(read(file).join('\n'));
    if (lines.some(l => /^model:/.test(l))) fail(file, 1, 'a model: line in an agent; an agent runs on the session\'s model unless a copy sets one');
  }
  for (const file of markdown.filter(f => /^(?:agents|commands)\/[^/]+\.md$|^skills\/[^/]+\/SKILL\.md$/.test(f))) {
    const name = frontmatter(read(file).join('\n')).map(l => /^name:\s*(\S+)\s*$/.exec(l)).find(Boolean);
    if (!name) fail(file, 1, 'no name: in the frontmatter');
    else if (!/^maister-/.test(name[1].replace(/^["']|["']$/g, ''))) fail(file, 1, `the frontmatter name ${name[1]} has no maister- prefix`);
  }
  if (files.includes('skills/init/SKILL.md')) {
    const init = read('skills/init/SKILL.md');
    const start = init.findIndex(l => /opencode:\s*<provider>/.test(l));
    if (start !== -1) {
      init.forEach((line, index) => {
        if (index >= start - 4 && MODEL_NAME.test(line)) fail('skills/init/SKILL.md', index + 1, "a model name in init's OpenCode block");
      });
    }
  }

  // Claude Code environment variables, in the scripts too.
  for (const file of [...MAIN_SCRIPTS, 'install.mjs']) {
    if (files.includes(file)) scan(file, PLUGIN_ROOT_NAMES);
  }

  // The host marker: every SHIPPED_HOST assignment in the build is opencode.
  let marked = 0;
  for (const file of files.filter(f => f.endsWith('.mjs'))) {
    read(file).forEach((line, index) => {
      const hit = /\bSHIPPED_HOST\s*=\s*(['"`])([^'"`]*)\1/.exec(line);
      if (!hit) return;
      marked += 1;
      if (hit[2] !== 'opencode') fail(file, index + 1, `SHIPPED_HOST is '${hit[2]}', not 'opencode'`);
    });
  }
  if (marked === 0) fail('lib/host.mjs', 1, "no SHIPPED_HOST = 'opencode' assignment");

  // Files the OpenCode build does not ship, and the plugin's own limits.
  for (const file of files) {
    if (/\.sh$/.test(file)) fail(file, 1, 'a shell script is shipped; the build runs on Node alone');
    if (file === 'hooks/hooks.json') fail(file, 1, "a hooks.json is shipped; OpenCode's plugin registers the hooks");
    if (file === 'hooks/display.mjs') fail(file, 1, "Claude Code's display.mjs is shipped; OpenCode draws no panel");
  }
  for (const file of files.filter(f => /^hooks\/[^/]+\.mjs$/.test(f)).concat(MAIN_SCRIPTS.filter(f => files.includes(f)))) {
    read(file).forEach((line, index) => {
      if (/child_process/.test(line)) fail(file, index + 1, 'child_process in a hook script or in the plugin entry or its jobs, which may need a shell');
    });
  }
  if (files.includes('plugin.mjs')) {
    const source = read('plugin.mjs').join('\n');
    const specifier = /^import\s[^;]*?from\s*['"]([^'"]+)['"]|^import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]|\brequire\(\s*['"]([^'"]+)['"]/gm;
    for (const hit of source.matchAll(specifier)) {
      const from = hit[1] ?? hit[2] ?? hit[3] ?? hit[4];
      if (from !== '@opencode/plugin' && !from.startsWith('./') && !from.startsWith('../')) {
        const line = source.slice(0, hit.index).split('\n').length;
        fail('plugin.mjs', line, `plugin.mjs imports ${from}; it takes only @opencode/plugin and relative files`);
      }
    }
  }

  // The three sentences every agent carries, read from the Makefile.
  const sentences = makefileSentences(root);
  const kinds = { CONTAINMENT: 'containment', SCRATCH: 'scratch-file', SEARCH: 'search-scope' };
  for (const [name, label] of Object.entries(kinds)) {
    if (!sentences[name]) {
      fail('Makefile', 1, `the Makefile holds no ${name} sentence, so the ${label} check has nothing to compare with`);
      continue;
    }
    for (const file of files.filter(f => /^agents\/[^/]+\.md$/.test(f))) {
      if (!read(file).includes(sentences[name])) fail(file, 1, `the agent lacks the ${label} sentence`);
    }
  }
  return failures;
}

const USAGE = 'usage: node tests/opencode-lint.mjs [--root=<dir>] [--variant=<dir>]';

function main(argv) {
  let root = REPO;
  let named = null;
  for (const arg of argv) {
    if (arg.startsWith('--root=') && arg.length > '--root='.length) root = path.resolve(arg.slice('--root='.length));
    else if (arg.startsWith('--variant=') && arg.length > '--variant='.length) named = arg.slice('--variant='.length);
    else {
      process.stderr.write(`${USAGE} (unknown argument ${arg})\n`);
      return 2;
    }
  }
  const variant = path.resolve(root, named ?? DEFAULT_VARIANT);
  let isDir = false;
  try {
    isDir = fs.statSync(variant).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    process.stderr.write(`${USAGE} (the variant folder ${variant} does not exist; run make build)\n`);
    return 2;
  }
  const failures = lintVariant(variant, root);
  for (const line of failures) process.stdout.write(`${line}\n`);
  return failures.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
