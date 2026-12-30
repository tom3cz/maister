#!/usr/bin/env node
/**
 * The second look at the plugin folder `build.mjs` made. The generator stops at a
 * construct it cannot rewrite; this check reads the finished folder, so a rewrite
 * that quietly stopped matching, or a file added later with a name of another
 * Maister or another host in it, stops the conversion here.
 *   usage: node bundle-check.mjs PLUGIN_FOLDER [--machine-path=PATH]...
 *   --machine-path=PATH   a path of this machine that no file may hold; may repeat
 *
 * It fails on each of these:
 *  - in every text file: the project folder `.maister`, a `maister:` form, a
 *    `/maister-` command, `maister-` with the name of something shipped, and a
 *    path of a machine. In Markdown, which is read in full, and in
 *    `registry.json` any `maister-` name at all, and a `maister3-` name that
 *    nothing is registered under;
 *  - in Markdown, the plugin's own folder in a spelling that `fillPluginRoot`
 *    does not fill, and a path under it that is not in the bundle;
 *  - a folder that is no plugin of 3.x: its package, its id, its prefix, its host
 *    line, a record of `registry.json` without its relative path, a skill, agent
 *    or command without its name, a command whose text does not start with its
 *    marker line;
 *  - what belongs to another host: a tool name, a picker or host marker, a
 *    variable, a script or a hooks file of Claude Code or Copilot;
 *  - a model on an agent, in the registry or in the settings `init` writes;
 *  - an agent without the three sentences that keep it to its own task.
 *
 * What may stay is in `EXCEPTIONS`, each entry with its reason. Names are written
 * out here on purpose and not read from the plugin: this is the independent look.
 *
 * Output: one `FAIL: <path>:<line>: <reason>` line per finding. Exit 1 when there
 * is one, 0 when there is none, 2 on a usage error. Zero dependencies, `node:`
 * builtins only, Node >= 20.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREFIX = 'maister3-';
const PLUGIN_NAME = 'maister3';

/**
 * What the checks of names and paths pass over: `pattern` in the files whose path
 * matches `files`. Anything else on the same line is still judged.
 */
export const EXCEPTIONS = [
  { name: 'the names of the other Maister', files: /^lib\/maister2\.mjs$/, pattern: /\.maister\b|\/?maister[-:][\w<*-]*/g,
    why: 'the one place that holds them, to tell its folders, commands and sessions apart' },
  { name: 'marketplace names', files: /./, pattern: /(?<![\w-])maister-(?:plugins(?:-beta|-2x)?|copilot)(?![\w-])/g,
    why: 'the plugin channels of Claude Code and Copilot, which are no names on OpenCode' },
  { name: 'temporary folder prefix', files: /^skills\/workflow-engine\/scripts\/lib\/git-tree\.mjs$/, pattern: /maister-snapshot-/g,
    why: "a folder in the system's temporary directory, gone after the call" },
  { name: 'rows for the other hosts', files: /\.mjs$/, pattern: /^\s*(?:claude|copilot): '\/maister:[a-z-]+',?$/g,
    why: "a table keyed by host keeps every host's spelling; OpenCode reads its own row" },
  { name: 'definition spelling, read back', files: /^(?:skills\/workflow-engine\/scripts\/lib\/run-context|hooks\/block-destructive-commands)\.mjs$/,
    pattern: /'maister:'|`maister:<name>`/g, why: "a workflow definition writes this plugin's own names so on every host, and the engine takes the prefix off" },
  { name: 'definition spelling', files: /^skills\/workflow-engine\/workflows\/[^/]+\.yml$/, pattern: /\b(?:skill|agent|workflow):maister:(?<shipped>[a-z][a-z0-9-]*)/g,
    why: "a workflow definition writes this plugin's own names so on every host; only the name of something shipped passes" },
  { name: 'example paths', files: /^lib\/canonical\.mjs$/, pattern: /C:\\{1,2}Users\\{1,2}x\b/g, why: 'comments on how a Windows path is quoted' },
  { name: 'example paths', files: /^skills\/workflow-engine\/references\/sub-runs\.md$/, pattern: /\/Users\/alex\/code\/acme-workspace/g, why: 'a made-up project in an example' },
];

const MAIN_SCRIPTS = ['plugin.mjs', 'jobs.mjs'];
const REMINDER_SCRIPTS = ['hooks/skill-invocation-reminder.mjs', 'hooks/post-compact-reminder.mjs'];
const GRAMMAR = 'skills/workflow-engine/references/grammar.md';
/** The two table rows of the grammar that keep the spellings a definition uses for the built-in agent types. */
const GRAMMAR_ROWS = [/^\| `delegates` \|/, /^\| `subagents-unknown-agent:/];

/** The tool names of Claude Code, in Markdown and in registry.json. */
const TOOL_NAMES = [
  [/AskUserQuestion/, 'AskUserQuestion'],
  [/\bTask [Tt]ool\b/, 'the Task tool'],
  [/\bSkill tool\b/, 'the Skill tool'],
  [/subagent_type/, 'subagent_type'],
  [/WebSearch|WebFetch/, 'a Claude Code web tool'],
  [/EnterPlanMode|ExitPlanMode/, 'a plan-mode tool'],
  [/(?<!Git )\bBash\b/, 'the Bash tool'],
  [/`- Explore:`|`Explore`|\bExplore (?:agent|agents|subagent|subagents)\b/, 'the Explore agent type'],
  [/general-purpose/, 'the general-purpose agent type'],
  [/`Plan`/, 'the Plan agent type'],
];
/** The same for the two reminder scripts, which are JavaScript: only the names their texts can hold. */
const SCRIPT_TOOL_NAMES = TOOL_NAMES.slice(0, 6);
const PICKER_AND_HOST = [
  [/--picker=(?:rich|plain)\b/, 'a --picker flag'],
  [/<!--\s*\/?(?:rich-picker|plain-picker|claude-code|copilot)\b/, 'a picker or host marker'],
];
const HOST_VARIABLES = [[/CLAUDE_(?:PLUGIN_ROOT|PROJECT_DIR|CONFIG_DIR)\b/, 'a Claude Code environment variable']];
/** A model name, as a provider or a Claude alias would spell one. */
const MODEL_NAME = /\b(?:claude-[a-z0-9.-]+|gpt-[a-z0-9.-]+|gemini-[a-z0-9.-]+|qwen[a-z0-9.-]*|(?:opus|sonnet|haiku)\b)/i;

/** How each of the three sentences every agent carries begins, by what it is for. */
const AGENT_SENTENCES = {
  containment: '**You are a dispatched agent: do the work of this task yourself.**',
  'scratch-file': '**Scratch files go in the project scratch folder.**',
  'search-scope': '**Search only inside the project.**',
};

/** Someone's home folder on any system. */
const HOME_FOLDER = /(?<![\w.~-])\/(?:home|Users)\/[\w.-]+|(?<![\w.~/-])\/root\/|\b[A-Za-z]:(?:\\{1,2}|\/)Users(?:\\{1,2}|\/)[\w.-]+/i;

/** The plugin's own folder as a text may spell it, with the path after it, and the two spellings that get filled. */
const PLUGIN_FOLDER = /(<plugin[^<>]?root>)((?:\/[\w.-]+)*)/gi;
const FILLED = ['<plugin root>', '<plugin_root>'];

const escaped = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Every file under `dir`, as paths relative to it with forward slashes, in a stable order. */
function filesUnder(dir, base = dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap(entry => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? filesUnder(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

/** A file's lines, or null for one that is not UTF-8 text, such as a picture. */
function linesOf(file) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file)).split(/\r?\n/);
  } catch {
    return null;
  }
}

/** A file split at its frontmatter: `{head, body}`, both lists of lines. */
function split(lines) {
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1;
  return end === -1 ? { head: [], body: lines } : { head: lines.slice(1, end), body: lines.slice(end + 1) };
}

/** One pattern for `paths` in every spelling a text may hold them in: as given, with forward slashes, with doubled backslashes. */
function machinePattern(paths) {
  const known = paths.map(file => file.replace(/[\\/]+$/, '')).filter(file => file.split(/[\\/]+/).filter(Boolean).length > 1);
  const spelled = known.flatMap(file => [file, file.replace(/\\/g, '/'), file.replace(/\\/g, '\\\\')]);
  return new RegExp([...spelled.map(escaped), HOME_FOLDER.source].join('|'), 'i');
}

/** Every finding in the plugin folder `root`, as `<path>:<line>: <reason>`; none when it is sound. */
export function checkBundle(root, { machinePaths = [] } = {}) {
  const failures = [];
  const fail = (file, line, why) => failures.push(`${file}:${line}: ${why}`);
  const text = new Map();
  for (const file of filesUnder(root)) {
    const lines = linesOf(path.join(root, file));
    if (lines !== null) text.set(file, lines);
  }
  const files = [...text.keys()];
  const read = file => text.get(file) ?? [];
  /** Report each pattern of `list` on each line of `file`, but not on a line `skip` names. */
  const scan = (file, list, skip = () => false) => read(file).forEach((line, index) => {
    if (skip(line)) return;
    for (const [pattern, what] of list) {
      const hit = pattern.exec(line);
      if (hit) fail(file, index + 1, `${what} in the OpenCode build: ${hit[0].trim()}`);
    }
  });
  const json = file => {
    if (!text.has(file)) return fail(file, 1, 'the file is missing');
    try {
      return JSON.parse(read(file).join('\n'));
    } catch {
      return fail(file, 1, 'it is not valid JSON');
    }
  };
  const holds = (file, line) => {
    if (!read(file).some(each => each.trim() === line)) fail(file, 1, `it holds no line ${line}`);
  };

  // A plugin of 3.x: OpenCode finds it by its package, and a second plugin with the same id would fail.
  const pkg = json('package.json');
  if (pkg && (pkg.name !== PLUGIN_NAME || pkg.exports?.['./server'] !== './plugin.mjs')) {
    fail('package.json', 1, `the package is not ${PLUGIN_NAME} with "./server" exported as "./plugin.mjs"`);
  }
  holds('plugin.mjs', `id: '${PLUGIN_NAME}',`);
  holds('lib/host-env.mjs', `export const OPENCODE_PREFIX = '${PREFIX}';`);
  holds('lib/host.mjs', "export const SHIPPED_HOST = 'opencode';");

  // The registry: every skill, agent and command file, by its name and its path from this folder.
  const registry = json('registry.json') ?? {};
  const registered = new Set();
  const expected = {
    skills: files.map(file => /^skills\/([^/]+)\/SKILL\.md$/.exec(file)), agents: files.map(file => /^agents\/([^/]+)\.md$/.exec(file)),
    commands: files.map(file => /^commands\/([^/]+)\.md$/.exec(file)),
  };
  for (const [kind, matches] of Object.entries(expected)) {
    const wanted = new Map(matches.filter(Boolean).map(([file, base]) => [`${PREFIX}${base}`, file]));
    for (const entry of Array.isArray(registry[kind]) ? registry[kind] : []) {
      registered.add(entry?.id);
      if (wanted.get(entry?.id) !== entry?.path) fail('registry.json', 1, `the ${kind} entry ${entry?.id} names ${entry?.path}, not the relative path of its file`);
      wanted.delete(entry?.id);
    }
    for (const [id, file] of wanted) fail('registry.json', 1, `${file} is not registered as ${id}`);
    for (const [file, base] of matches.filter(Boolean)) {
      const { head, body } = split(read(file));
      if (!head.includes(`name: ${PREFIX}${base}`)) fail(file, 1, `the frontmatter name is not ${PREFIX}${base}`);
      const marker = `<!-- Maister 3.x command: ${PREFIX}${base} -->`;
      if (kind === 'commands' && body[0] !== marker) fail(file, 1, `the text does not start with the marker line ${marker}`);
      if (kind !== 'agents') continue;
      if (head.some(line => /^model:/.test(line))) fail(file, 1, "a model: line in an agent, which runs on the session's model unless a copy sets one");
      for (const [what, opening] of Object.entries(AGENT_SENTENCES)) {
        if (!body.some(line => line.startsWith(opening))) fail(file, 1, `the agent lacks the ${what} sentence`);
      }
    }
  }

  // Names and paths, in every text file, with the exceptions taken out first.
  const shipped = [...registered].filter(Boolean).map(id => id.slice(PREFIX.length));
  const prose = file => file.endsWith('.md') || file === 'registry.json';
  const anyName = /(?<![\w.-])maister-[\w<*-]*/;
  const shippedName = new RegExp(`/maister-[\\w<*-]*|(?<![\\w.-])maister-(?:${shipped.map(escaped).join('|') || '(?!)'})(?![a-z0-9]|-[a-z0-9])`);
  const machine = machinePattern(machinePaths);
  for (const [file, lines] of text) {
    const exceptions = EXCEPTIONS.filter(each => each.files.test(file));
    const list = [
      [/\.maister(?![A-Za-z0-9_-])/, 'the project folder of another Maister'],
      [/\/?maister:[\w<*-]*/, "a name in another host's spelling"],
      [prose(file) ? anyName : shippedName, 'a name of another Maister'],
      [machine, 'a path of a machine'],
    ];
    lines.forEach((line, index) => {
      const judged = exceptions.reduce((rest, { pattern }) => rest.replace(pattern, (match, ...groups) => {
        const { shipped: name } = typeof groups.at(-1) === 'object' ? groups.at(-1) : {};
        return name === undefined || shipped.includes(name) ? ' '.repeat(match.length) : match;
      }), line);
      for (const [pattern, what] of list) {
        const hit = pattern.exec(judged);
        if (hit) fail(file, index + 1, `${what}: ${hit[0]}`);
      }
      if (!prose(file)) return;
      for (const [, spelled, rest] of line.matchAll(PLUGIN_FOLDER)) {
        if (!FILLED.includes(spelled)) fail(file, index + 1, `${spelled} is no spelling of the plugin's folder that gets filled; write ${FILLED[0]}`);
        else if (!fs.existsSync(path.join(root, rest.replace(/\.+$/, '')))) fail(file, index + 1, `${spelled}${rest} names nothing in the bundle`);
      }
      for (const [id] of judged.matchAll(/(?<![\w.-])maister3-[a-z][a-z0-9]*(?:-[a-z0-9]+)*/g)) {
        if (!registered.has(id)) fail(file, index + 1, `${id} names nothing registered`);
      }
    });
  }

  // What another host reads.
  for (const file of files.filter(prose)) {
    scan(file, [...TOOL_NAMES, ...PICKER_AND_HOST, ...HOST_VARIABLES], line => file === GRAMMAR && GRAMMAR_ROWS.some(row => row.test(line)));
  }
  for (const file of REMINDER_SCRIPTS) {
    if (!text.has(file)) fail(file, 1, 'the file is missing');
    scan(file, [...SCRIPT_TOOL_NAMES, ...PICKER_AND_HOST]);
  }
  for (const file of MAIN_SCRIPTS) scan(file, HOST_VARIABLES);
  for (const file of files) {
    if (file.endsWith('.sh')) fail(file, 1, 'a shell script is shipped; the plugin runs on Node.js alone');
    if (file === 'hooks/hooks.json') fail(file, 1, "a hooks.json is shipped; OpenCode's plugin registers the hooks");
    if (file === 'hooks/display.mjs') fail(file, 1, "Claude Code's display.mjs is shipped; OpenCode draws no panel");
    if (/^hooks\/[^/]+\.mjs$/.test(file) || MAIN_SCRIPTS.includes(file)) {
      scan(file, [[/child_process/, 'a process started from inside OpenCode']]);
    }
  }
  const source = read('plugin.mjs').join('\n');
  for (const [, stated, called] of source.matchAll(/^import\s[^;]*?['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]/gm)) {
    const from = stated ?? called;
    if (from !== '@opencode/plugin' && !from.startsWith('./')) fail('plugin.mjs', 1, `it imports ${from}; it takes only @opencode/plugin and relative files`);
  }

  // No model is chosen for anyone: not in the registry, and not in the settings init writes.
  read('registry.json').forEach((line, index) => {
    if (/"model"\s*:/.test(line) || MODEL_NAME.test(line)) fail('registry.json', index + 1, 'a model name');
  });
  const init = read('skills/init/SKILL.md');
  const start = init.findIndex(line => /opencode:\s*<provider>/.test(line));
  if (start === -1) fail('skills/init/SKILL.md', 1, 'the settings block for OpenCode is missing');
  init.forEach((line, index) => {
    if (start !== -1 && index >= start - 4 && MODEL_NAME.test(line)) fail('skills/init/SKILL.md', index + 1, 'a model name in the settings init writes');
  });
  return failures;
}

function main(argv) {
  const machinePaths = argv.filter(arg => arg.startsWith('--machine-path=')).map(arg => arg.slice('--machine-path='.length));
  const [root, ...more] = argv.filter(arg => !arg.startsWith('--machine-path='));
  if (!root || root.startsWith('--') || more.length || !fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
    process.stderr.write('usage: node bundle-check.mjs PLUGIN_FOLDER [--machine-path=PATH]...\n');
    return 2;
  }
  const failures = checkBundle(root, { machinePaths });
  for (const line of failures) process.stdout.write(`FAIL: ${line}\n`);
  return failures.length ? 1 : 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
