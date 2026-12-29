#!/usr/bin/env node
/**
 * Builds the OpenCode copy of the plugin from plugins/maister, with Node alone.
 *   usage: node platforms/opencode/build.mjs [--out DIR] [--baseline FILE] [--require-baseline]
 *   --out DIR           where the build goes (default dist/opencode); replaced whole
 *   --baseline FILE     the interface file this build replaces, to version against
 *   --require-baseline  refuse to build when there is no baseline at all
 *
 * The build works in a staging folder beside the output, `<out>.building-<pid>`,
 * and swaps it in only after every check has passed, so a build that stops leaves
 * the earlier one as it was. Every absolute path it writes is the final `<out>`,
 * never the staging folder.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20. Exported for the build's
 * tests, which build from a scratch copy of the source (`source`, `platformDir`).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const CORE = path.join(ROOT, 'plugins/maister');
const INTERFACE_TOOL = path.join(ROOT, 'tools/interface.mjs');

/** What a rewrite writes in place of `maister:` until the pass is over; a source file holding it is refused. */
export const PLACEHOLDER = '@@MAISTER_NS@@';

/** The prefix every skill, agent and command is registered under. */
const PREFIX = 'maister-';

/** The files the build copies from `platforms/opencode/`. */
const PLATFORM_FILES = ['plugin.mjs', 'jobs.mjs', 'install.mjs', 'README.md'];

/** The files the build reads from `platforms/opencode/` and ships none of: the passages table and init's block. */
const PROSE_INPUTS = ['passages.json', 'init-subagents.yml'];

/** The two hook scripts whose text the build rewrites like markdown. */
const REMINDER_SCRIPTS = ['hooks/skill-invocation-reminder.mjs', 'hooks/post-compact-reminder.mjs'];

/** Left out of the build: Claude Code's hooks registration and module, its state contract and tsconfig, the source interface file. */
const DROPPED = [
  'hooks/hooks.json',
  'hooks/display.mjs',
  'hooks/edition-check.mjs',
  'types',
  '.claude-plugin/types',
  'tsconfig.json',
  'interface.json',
];

/** Characters a double-quoted path does not protect in bash or cmd. */
const UNSAFE_PATH_CHARS = ['"', '$', '`', '%', '!'];

const INTERNAL_OPENING = "Internal to Maister — loaded by Maister's own skills, never started for a person's task.";

/** A build that stops: `code` is the exit code, 2 for a refusal before anything is touched, 1 for a failure. */
export class BuildError extends Error {
  constructor(message, code = 1) {
    super(message);
    this.name = 'BuildError';
    this.code = code;
  }
}

const slash = file => file.split(path.sep).join('/');

/**
 * `root` with its rest, as a command writes the path: forward slashes, and the
 * whole path token (the root and what follows it, up to the next whitespace or
 * closing backtick) in double quotes only when the root holds whitespace. The one
 * rule of OpenCode path quoting.
 */
export function quoteRoot(root, rest = '') {
  const base = root.replace(/\\/g, '/').replace(/\/+$/, '');
  const token = `${base}${rest}`;
  return /\s/.test(base) ? `"${token}"` : token;
}

/** The nearest existing ancestor of `file` resolved through symlinks, with the rest appended. */
function realPathOf(file) {
  const missing = [];
  let current = path.resolve(file);
  while (!fs.existsSync(current)) {
    missing.unshift(path.basename(current));
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return path.join(fs.realpathSync(current), ...missing);
}

/** True when `inner` is `outer` or sits under it. */
function within(outer, inner) {
  const rel = path.relative(outer, inner);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Every file under `dir`, as paths relative to it, forward slashes, sorted. */
function walk(dir, base = dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full, base));
    else found.push(slash(path.relative(base, full)));
  }
  return found.sort();
}

/** The value of a frontmatter scalar, unquoted. */
function scalar(raw) {
  const value = raw.trim();
  if (value.startsWith('"')) {
    try { return JSON.parse(value); } catch { return value.slice(1, -1); }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length > 1) return value.slice(1, -1).replace(/''/g, "'");
  return value;
}

/** A file's frontmatter: its single-line scalars and its `skills:` list. Null when the file has none. */
function frontmatter(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end === -1) return null;
  const fields = {};
  const skills = [];
  let listKey = null;
  for (const line of lines.slice(1, end)) {
    const item = /^\s+-\s+(\S.*)$/.exec(line);
    if (item && listKey === 'skills') { skills.push(scalar(item[1])); continue; }
    const pair = /^([A-Za-z][A-Za-z0-9_-]*):(.*)$/.exec(line);
    if (pair) {
      listKey = pair[2].trim() === '' ? pair[1] : null;
      if (pair[2].trim() !== '') fields[pair[1]] = scalar(pair[2]);
      else if (pair[1] !== 'skills') fields[pair[1]] = '';
    }
  }
  return { fields, skills, end };
}

/** The sources a build reads, listed once: skill directories, agent files and source command files. */
function inventory(source) {
  const names = dir => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
  const skills = names(path.join(source, 'skills'))
    .filter(name => fs.existsSync(path.join(source, 'skills', name, 'SKILL.md'))).sort();
  const agents = names(path.join(source, 'agents')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).sort();
  const commands = names(path.join(source, 'commands')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).sort();
  return { skills, agents, commands };
}

/** Parse the CLI flags; a form that is not one stops with the usage line. */
export function parseArgs(argv) {
  const usage = 'usage: node platforms/opencode/build.mjs [--out DIR] [--baseline FILE] [--require-baseline]';
  const flags = { out: null, baseline: null, requireBaseline: false };
  for (let i = 0; i < argv.length; i += 1) {
    const [name, inline] = argv[i].split(/=(.*)/s);
    const value = () => {
      const given = inline !== undefined ? inline : argv[++i];
      if (!given) throw new BuildError(usage, 2);
      return given;
    };
    if (name === '--out') flags.out = value();
    else if (name === '--baseline') flags.baseline = value();
    else if (name === '--require-baseline' && inline === undefined) flags.requireBaseline = true;
    else throw new BuildError(usage, 2);
  }
  return flags;
}

function isInterfaceFile(file) {
  try {
    const version = JSON.parse(fs.readFileSync(file, 'utf8')).interface_version;
    return typeof version === 'string' && /^\d+\.\d+$/.test(version);
  } catch {
    return false;
  }
}

/**
 * Build the OpenCode copy. Returns `{ out, lines, installLine }`; throws a
 * BuildError for every refusal and failure, after removing the staging folder.
 *
 * `source` and `platformDir` default to this repository's; a test hands in a
 * scratch copy to build from.
 */
export function build({ out: outArg = path.join(ROOT, 'dist/opencode'), baseline = null, requireBaseline = false, source = CORE, platformDir = HERE } = {}) {
  const lines = [];
  const coreReal = fs.realpathSync(source);
  const out = slash(realPathOf(path.resolve(outArg)));

  // Guards, decided before anything is written or deleted.
  const unsafe = UNSAFE_PATH_CHARS.find(c => out.includes(c));
  if (unsafe) {
    throw new BuildError(`build: the output path ${out} holds the character ${unsafe}, which double quotes do not protect in bash or cmd; choose another output folder`, 2);
  }
  if (within(coreReal, out)) {
    throw new BuildError(`build: ${out} is or sits in the plugin source ${coreReal}; refusing to replace it`, 2);
  }
  if (within(out, coreReal)) {
    throw new BuildError(`build: ${out} holds the plugin source ${coreReal}; refusing to replace it`, 2);
  }
  if (fs.existsSync(out) && !fs.statSync(out).isDirectory()) {
    throw new BuildError(`build: ${out} is a file, not a build folder; refusing to replace it`, 2);
  }
  const isBuild = dir => fs.existsSync(path.join(dir, '.claude-plugin/plugin.json')) && fs.existsSync(path.join(dir, 'registry.json'));
  if (fs.existsSync(out) && fs.readdirSync(out).length > 0 && !isBuild(out)) {
    throw new BuildError(`build: ${out} is not empty and is not an OpenCode build (no .claude-plugin/plugin.json and registry.json); refusing to replace a folder that is not a build`, 2);
  }
  for (const file of [...PLATFORM_FILES, ...PROSE_INPUTS]) {
    if (!fs.existsSync(path.join(platformDir, file))) {
      throw new BuildError(`build: ${path.join(platformDir, file)} is missing; the OpenCode build ships it`);
    }
  }

  // The interface file is versioned against the one it replaces: --baseline, else the earlier build's.
  let baselineFile = null;
  if (baseline) {
    if (!isInterfaceFile(baseline)) throw new BuildError(`build: ${baseline} is not an interface file; refusing to version against it`);
    baselineFile = path.resolve(baseline);
  } else if (fs.existsSync(path.join(out, 'interface.json')) && isInterfaceFile(path.join(out, 'interface.json'))) {
    baselineFile = path.join(out, 'interface.json');
  } else if (requireBaseline) {
    throw new BuildError('build: no interface baseline; refusing to version the interface file from 1.0 (give --baseline FILE)');
  }

  // A source file already holding the rewrite's placeholder would come out with the namespace in its place.
  const sourceFiles = walk(source);
  const rewritten = file => file.endsWith('.md') || REMINDER_SCRIPTS.includes(file);
  const holding = sourceFiles.filter(f => rewritten(f) && fs.readFileSync(path.join(source, f), 'utf8').includes(PLACEHOLDER));
  if (holding.length > 0) {
    throw new BuildError(`build: the source files ${holding.join(', ')} hold the placeholder ${PLACEHOLDER}, which the prefix rewrite uses`);
  }

  const staging = `${out}.building-${process.pid}`;
  const previous = `${out}.previous-${process.pid}`;
  try {
    fs.rmSync(staging, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(staging), { recursive: true });
    fs.cpSync(source, staging, { recursive: true });
    for (const file of DROPPED) fs.rmSync(path.join(staging, file), { recursive: true, force: true });

    stripCarriageReturns(staging);
    // The source's README is Claude Code's; the platform's takes its place below, so it gets no rewrite.
    fs.rmSync(path.join(staging, 'README.md'), { force: true });
    rewriteProse(staging, out, platformDir);
    const shipped = inventory(staging);
    const registry = rewriteNames(staging, shipped, out);
    const manifest = rewriteManifest(staging);
    shipHost(staging);
    for (const file of PLATFORM_FILES) fs.copyFileSync(path.join(platformDir, file), path.join(staging, file));
    // Again, for the platform's README, which arrives after the rewrites and has CRLF on a CRLF checkout.
    stripCarriageReturns(staging);
    writePackage(staging, manifest);
    fs.writeFileSync(path.join(staging, 'registry.json'), `${JSON.stringify(registry, null, 2)}\n`);

    const interfaceArgs = ['--root', staging, ...(baselineFile ? ['--baseline', baselineFile] : [])];
    const described = spawnSync(process.execPath, [INTERFACE_TOOL, ...interfaceArgs], { encoding: 'utf8' });
    if (described.error) throw described.error;
    if (described.status !== 0) throw new BuildError(`build: tools/interface.mjs exited ${described.status}: ${described.stderr.trim()}`);
    lines.push(`${out}/interface.json ${JSON.parse(fs.readFileSync(path.join(staging, 'interface.json'), 'utf8')).interface_version}`);

    assertBuild(staging);

    // Swap: every check has passed.
    const hadEarlier = fs.existsSync(out);
    if (hadEarlier) fs.renameSync(out, previous);
    try {
      fs.renameSync(staging, out);
    } catch (error) {
      if (hadEarlier) fs.renameSync(previous, out);
      throw error;
    }
    if (hadEarlier) fs.rmSync(previous, { recursive: true, force: true });
  } catch (error) {
    fs.rmSync(staging, { recursive: true, force: true });
    throw error;
  }

  const installLine = `Install: node ${quoteRoot(out, '/install.mjs')}`;
  lines.push(installLine);
  return { out, lines, installLine };
}

/** Strip CR from every markdown file: later rewrites are anchored at a line's end. */
function stripCarriageReturns(root) {
  for (const file of walk(root)) {
    if (!file.endsWith('.md')) continue;
    const full = path.join(root, file);
    const text = fs.readFileSync(full, 'utf8');
    if (text.includes('\r')) fs.writeFileSync(full, text.replace(/\r/g, ''));
  }
}

const NAME_FORM = /(?<![A-Za-z0-9_-])(\/?)maister:(?:([A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)*)|(?=[*<[]))/g;

/**
 * The names: every `/maister:<name>`, `maister:<agent>` and `maister:<skill>` in
 * markdown and in the two reminder scripts becomes `maister-<name>` (a wildcard
 * or placeholder form, `/maister:*`, `maister:<type>`, keeps its shape), frontmatter
 * `name:` is prefixed, the 16 commands are generated, and `registry.json`'s content
 * is returned. A `maister:` form naming nothing shipped stops the build.
 */
function rewriteNames(root, shipped, out) {
  const known = new Set([...shipped.skills, ...shipped.agents, ...shipped.commands]);
  const problems = [];

  // The 16 user-startable skills get a command each; a source command of the same name stops the build.
  const skillDocs = new Map();
  for (const name of shipped.skills) {
    const text = fs.readFileSync(path.join(root, 'skills', name, 'SKILL.md'), 'utf8');
    const fm = frontmatter(text);
    if (!fm) throw new BuildError(`build: skills/${name}/SKILL.md has no frontmatter`);
    skillDocs.set(name, fm);
  }
  const startable = shipped.skills.filter(name => skillDocs.get(name).fields['user-invocable'] !== 'false');
  const clash = startable.filter(name => shipped.commands.includes(name));
  if (clash.length > 0) {
    throw new BuildError(`build: the source command ${clash.map(n => `commands/${n}.md`).join(', ')} collides with the command generated for the skill of the same name`);
  }
  for (const name of startable) {
    const description = skillDocs.get(name).fields.description ?? '';
    const text = [
      '---',
      `name: ${PREFIX}${name}`,
      `description: ${JSON.stringify(description)}`,
      '---',
      '',
      `Load the skill \`${PREFIX}${name}\` with the \`skill\` tool and follow its instructions from its first step.`,
      '',
      "What the person typed after the command follows as a block of its own. Pass it on word for word, as the arguments the skill was started with, without rewording, shortening or answering any of it.",
      '',
    ].join('\n');
    fs.mkdirSync(path.join(root, 'commands'), { recursive: true });
    fs.writeFileSync(path.join(root, 'commands', `${name}.md`), text);
  }

  const rewriteText = (text, file) => {
    const marked = text.replace(NAME_FORM, (match, slashPart, name, offset) => {
      if (name === undefined) return `${slashPart}${PLACEHOLDER}`;
      if (!known.has(name)) {
        const line = text.slice(0, offset).split('\n').length;
        problems.push(`${file}:${line}: ${match} names nothing the build ships`);
        return match;
      }
      return `${slashPart}${PLACEHOLDER}${name}`;
    });
    return marked.replaceAll(PLACEHOLDER, PREFIX);
  };

  const files = walk(root).filter(f => f.endsWith('.md') || REMINDER_SCRIPTS.includes(f));
  for (const file of files) {
    const full = path.join(root, file);
    const before = fs.readFileSync(full, 'utf8');
    let text = rewriteText(before, file);
    // A frontmatter name that is bare in the source (the agents, the internal skills) gets the prefix here.
    if (/^(agents\/[^/]+|skills\/[^/]+\/SKILL|commands\/[^/]+)\.md$/.test(file)) text = prefixName(text, file);
    if (text !== before) fs.writeFileSync(full, text);
    text.split('\n').forEach((line, index) => {
      const left = /maister:/.exec(line);
      if (left && !problems.some(p => p.startsWith(`${file}:${index + 1}:`))) {
        problems.push(`${file}:${index + 1}: the construct ${left[0]} survives the names rewrite`);
      }
    });
  }
  if (problems.length > 0) throw new BuildError(`build: ${problems.join('\n')}`);

  return registryOf(root, out, shipped.commands, startable);
}

function prefixName(text, file) {
  const fm = frontmatter(text);
  if (!fm || !fm.fields.name) throw new BuildError(`build: ${file} names nothing in its frontmatter`);
  const bare = fm.fields.name.replace(/^maister[-:]/, '');
  const expected = file.endsWith('/SKILL.md') ? path.basename(path.dirname(file)) : path.basename(file, '.md');
  if (bare !== expected) throw new BuildError(`build: ${file} is named ${fm.fields.name} in its frontmatter; the file name and the name must agree`);
  const lines = text.split('\n');
  const at = lines.findIndex((line, i) => i > 0 && i < fm.end && /^name:/.test(line));
  lines[at] = `name: ${PREFIX}${bare}`;
  return lines.join('\n');
}

/** `registry.json`: every skill, agent and command, each with its absolute path under the final `out`. */
function registryOf(root, out, sourceCommands, startable) {
  const skills = [];
  const agents = [];
  const commands = [];
  const read = file => fs.readFileSync(path.join(root, file), 'utf8');
  const named = (file, kind, base) => {
    const fm = frontmatter(read(file));
    if (!fm) throw new BuildError(`build: ${file} has no frontmatter`);
    if (fm.fields.name !== `${PREFIX}${base}`) {
      throw new BuildError(`build: ${file} is named ${fm.fields.name ?? '(nothing)'} in its frontmatter, not ${PREFIX}${base}; the ${kind} name and its path must agree`);
    }
    return fm;
  };

  for (const base of fs.readdirSync(path.join(root, 'skills')).sort()) {
    const file = `skills/${base}/SKILL.md`;
    if (!fs.existsSync(path.join(root, file))) continue;
    const fm = named(file, 'skill', base);
    const internal = fm.fields['user-invocable'] === 'false';
    const description = fm.fields.description ?? '';
    skills.push({
      id: `${PREFIX}${base}`,
      name: fm.fields.name,
      description: internal ? `${INTERNAL_OPENING} ${description}` : description,
      internal,
      path: `${out}/${file}`,
    });
  }

  for (const base of fs.readdirSync(path.join(root, 'agents')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).sort()) {
    const file = `agents/${base}.md`;
    const fm = named(file, 'agent', base);
    for (const skill of fm.skills) {
      if (!fs.existsSync(path.join(root, 'skills', skill, 'SKILL.md'))) {
        throw new BuildError(`build: ${file} preloads the skill ${skill}, which the build does not hold`);
      }
    }
    agents.push({ id: `${PREFIX}${base}`, description: fm.fields.description ?? '', path: `${out}/${file}` });
  }

  const commandBases = [...new Set([...sourceCommands, ...startable])].sort();
  for (const base of commandBases) {
    const file = `commands/${base}.md`;
    const fm = named(file, 'command', base);
    commands.push({ id: `${PREFIX}${base}`, description: fm.fields.description ?? '', path: `${out}/${file}` });
  }
  return { skills, agents, commands };
}

// ---------------------------------------------------------------------------
// The prose rewrites. Every rule below is anchored on the source's wording, and
// each family has a survival check: a construct a rule should have removed that
// is still there stops the build with its file, line and construct. They run on
// the staging copy only, before the names rewrite, so their anchors still read
// the source's `maister:` forms; no source file is ever written.

/** The per-line placeholder a line row holds its line under while the prose rules run. */
const LINE_HOLD = '@@MAISTER_LINE_';

/** A rule's source text as a pattern: each run of whitespace matches any run, so a reflowed anchor still matches. */
function loose(text) {
  return new RegExp(text.trim().split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'g');
}

/** The 1-based line of `offset` in `text`. */
const lineAt = (text, offset) => text.slice(0, offset).split('\n').length;

const COMMANDS_DISPATCH = ['commands/reviews-code-risk.md', 'commands/reviews-simplicity.md', 'commands/reviews-spec-audit.md', 'commands/reviews-spec.md', 'commands/work.md'];
const BACKGROUND_RESULT = '`<background-result kind="subagent">`';
const NO_WEB_SEARCH = 'When the `websearch` tool is not available in this session, say so in one line';

/**
 * The anchored sentence rewrites, one per wording: `files` each hold `from` exactly
 * `count` times (default once), whitespace runs matching any run unless `exact`.
 */
const SENTENCES = [
  // The dispatch phrase: OpenCode's subagent tool takes the agent id the engine prints, never a model or an effort.
  { files: COMMANDS_DISPATCH, from: 'and give the call the model and effort it prints, leaving out a field printed as `omit`; a field the host refuses is dropped and the call sent again, with one line in your reply saying so', to: 'and dispatch the agent it names' },
  { files: ['agents/verification-runner.md'], from: 'once, and give each call the `model` and `effort` its line prints (', to: 'once, and dispatch the agent each line names (' },
  { files: ['agents/verification-runner.md'], from: 'Their `model` and `effort` are what `node', to: 'Each goes to the agent that `node' },
  { files: ['agents/verification-runner.md'], from: '--node=<node>` prints. A finding whose category', to: '--node=<node>` names.\n  A finding whose category' },
  { files: ['skills/implementation-plan-executor/SKILL.md', 'skills/implementation-verifier/SKILL.md'], from: '--node=<node>` and copy its `model` and `effort` into the call', to: '--node=<node>` and dispatch the agent it names' },
  { files: ['agents/implementation-runner.md'], from: 'agent call you make carries the `model` and `effort` a `dispatch-model` line for that agent printed just before it** — the implementers and the suite runner alike, never a model copied from another call or an effort left out.', to: 'agent call you make dispatches the agent a `dispatch-model` line for that agent\nnamed just before it** — the implementers and the suite runner alike, never an agent id copied\nfrom another call.' },
  { files: ['agents/implementation-runner.md'], from: '`subagent_type: maister:task-group-implementer`, the `model` and `effort` its tier\'s line printed (a field printed as `omit` left out), `run_in_background: false`, and its', to: 'the agent its tier\'s `dispatch-model` line named (a `maister-task-group-implementer` agent),\n   and its' },
  { files: ['agents/implementation-runner.md'], from: 'its results file, and the `model` and `effort` that `node', to: 'its results file, dispatched as the agent that `node' },
  { files: ['agents/implementation-runner.md'], from: '--node=<node>` prints just before the call (a field printed as `omit` left out).', to: '--node=<node>`\n   names just before the call.' },
  { files: ['skills/workflow-engine/references/node-conventions.md'], from: 'Task tool, passing the `model` and `effort` the `runs:` line prints beside the agent type; a field it prints as `omit` is left off the call.', to: '`subagent` tool, dispatching the agent id the `runs:` line prints beside the agent type.' },
  { files: ['skills/workflow-engine/workflows/product-design.md'], from: 'through the Task tool with `subagent_type="Explore"`, and copy the two values the brief\'s `- Explore:` line prints into every call\'s `model` and `effort` fields, leaving out only a field printed as `omit` (the engine\'s', to: 'through the `subagent` tool, and dispatch the agent the brief\'s `- explore:`\n   line names (the engine\'s' },
  { files: ['skills/workflow-engine/workflows/product-design.md'], from: 'dispatch one `Explore` agent on what the note corrects, its brief added beside them, with the `model` and `effort` the brief\'s `- Explore:` line prints, as in step 3', to: 'dispatch one `explore` agent on what the note corrects,\nits brief added beside them: dispatch the agent the brief\'s `- explore:`\nline names, as in step 3' },
  { files: ['skills/workflow-engine/references/verbs.md'], from: 'Each line reads `<agent>: model <m>, effort <e> — source: …`; copy its two values into the call\'s `model` and `effort` fields, beside `subagent_type`, and leave out a field printed as `omit`, so the host\'s own choice applies. A model printed as `session` is your own model id, as your instructions name it: give the call that id.', to: 'Each line reads `<agent>: agent <id>, model <m> — source: …`; dispatch the agent it names: give that id as the call\'s `agent`, and send no model and no effort, since the id carries its model (an agent copy set to it) and a model printed as `session` is the session\'s own.' },

  // Waiting: OpenCode's subagent tool always runs in the background, so every dispatch waits for its completion message.
  { files: ['agents/verification-runner.md'], from: 'carries `run_in_background: false`. A host that runs it in the background anyway returns it at once with an agent id: attach the ids (`in-flight … --runner=verification --agents=<id>:<agent id>,…`) and wait for the completion notices;', to: `runs in the background: the \`subagent\` tool returns it at once with the agent's session id. Attach\nthe ids (\`in-flight … --runner=verification --agents=<id>:<agent id>,…\`) and wait for each\nagent's completion message, a ${BACKGROUND_RESULT} message, every agent of the batch\nincluded, before reading its output;` },
  { files: ['agents/implementation-runner.md'], from: '5. **A host that runs them in the background anyway** returns each call at once with an agent id. Attach the ids — `in-flight … --runner=implementation --agents=group-<A>:<id>,…` — and wait for the completion notices.', to: `5. **The \`subagent\` tool runs them in the background**: each call returns at once with the\n   agent's session id. Attach the ids — \`in-flight … --runner=implementation --agents=group-<A>:<id>,…\` — and\n   wait for each agent's completion message, a ${BACKGROUND_RESULT} message,\n   every agent of the wave included, before reading its output.` },
  { files: ['skills/implementation-plan-executor/SKILL.md'], from: '**`run_in_background: false`, set explicitly on every host.** Where the agent tool takes a `mode` instead, the foreground one, never `background`. Left unset, the host may start the runner in the background: the call returns at once, and the turn ends before the waves do. If a host starts it in the background anyway, wait for its completion notice — never run', to: `**wait for its completion message.** The \`subagent\` tool runs every agent in the\n    background: the call returns at once, and a ${BACKGROUND_RESULT} message\n    says when the runner is done. Wait for that message before reading its output — never run` },
  { files: ['skills/implementation-verifier/SKILL.md'], from: '**`run_in_background: false`, set explicitly on every host.** Where the agent tool takes a `mode` instead, the foreground one, never `background`. Left unset, the host may start the runner in the background: the call returns at once, and the turn ends before the loop does. If a host starts it in the background anyway, wait for its completion notice — never run', to: `**wait for its completion message.** The \`subagent\` tool runs every agent in the\n    background: the call returns at once, and a ${BACKGROUND_RESULT} message\n    says when the runner is done. Wait for that message before reading its output — never\n    run` },
  { files: ['skills/implementation-plan-executor/SKILL.md', 'skills/implementation-verifier/SKILL.md'], from: '- The runner dispatched with `run_in_background: false` and the `dispatch-model` values', to: '- The runner dispatched as the agent the `dispatch-model` line names, and waited for until its completion message' },

  // Plan mode: OpenCode has no plan-mode tool to enter; the plan is drafted without editing, then approved (build.sh 244-267).
  { files: ['skills/quick-plan/SKILL.md'], from: '2. **Enter plan mode** — Call `EnterPlanMode` and let plan mode run exactly as it normally does (explore the codebase, design the approach, write the plan, then `ExitPlanMode` for approval). Do not redefine its phases.', to: '2. **Plan without editing** — This host has no plan-mode tool for you to enter. Explore the codebase, design the approach and write the plan without creating, editing or deleting any project file and without running a command that changes one. Then present the plan and ask for approval with the `question` tool; implement only after it is approved.' },
  { files: ['skills/quick-plan/SKILL.md'], from: 'Do not call `ExitPlanMode` until the plan', to: 'Do not ask for approval until the plan' },
  { files: ['skills/quick-bugfix/SKILL.md'], from: '### Step 4: Enter Planning Mode', to: '### Step 4: Plan the Fix' },
  { files: ['skills/quick-bugfix/SKILL.md'], from: '**Use the `EnterPlanMode` tool to present the fix plan for user approval.**', to: '**Draft the fix plan without creating, editing or deleting any project file, then present it and ask for approval with the `question` tool; write the test and the fix only after it is approved.** This host has no plan-mode tool for you to enter.' },
  { files: ['skills/quick-bugfix/SKILL.md'], from: '**Plan file content:**', to: '**Plan content:**' },
  { files: ['skills/quick-bugfix/SKILL.md'], from: '### ExitPlanMode Gate: Mandatory Sections', to: '### Approval Gate: Mandatory Sections' },
  { files: ['skills/quick-bugfix/SKILL.md'], from: 'Do NOT call `ExitPlanMode` until the plan file contains', to: 'Do NOT ask for approval until the plan contains' },
  { files: ['skills/quick-bugfix/SKILL.md'], from: 'add it before calling ExitPlanMode.', to: 'add it before asking for approval.' },

  // The 2.x install lines: there is no 2.x line on OpenCode, so an old Node.js is told to install a newer one.
  { files: ['skills/workflow-engine/SKILL.md'], from: 'a terminal-driver run tells the user an install which cannot run Node.js 20 stays on the 2.x line (`/plugin marketplace add SkillPanel/maister#release/2.x`, then `/plugin install maister@maister-plugins-2x`);', to: 'a terminal-driver run tells the user to install Node.js 20 or newer, which Maister on OpenCode\nneeds;' },
  // Path quoting: on OpenCode a path holding whitespace is one double-quoted word, as the build and the engine write it.
  { files: ['skills/workflow-engine/SKILL.md'], from: 'Write it as that absolute path, never through the variable: wherever a command — here, in a reference or in a node\'s section — reads `${CLAUDE_PLUGIN_ROOT}`, put the directory in its place, because a permission rule or hook matches only the literal path.', to: 'This build already writes it as that absolute path\nwherever a command names it; write every other path under it the same way, never through a\nvariable, because a permission rule or hook matches only the literal path.' },
  { files: ['skills/workflow-engine/SKILL.md'], from: 'A root holding a space goes in single quotes.', to: 'A root holding a space goes in double quotes, the whole path as one word.' },
  { files: ['skills/workflow-engine/SKILL.md'], from: 'holding a space goes in single quotes, never double quotes or a backslash.', to: 'holding a space goes in double quotes, the whole path as one word, never single quotes or a backslash.' },

  // Host variables in the references: the facts the engine's host sites settle for OpenCode.
  { files: ['skills/workflow-engine/references/gates.md'], from: 'taken from the host\'s `CLAUDE_CODE_SESSION_ID`.', to: 'taken from\n`MAISTER_SESSION_ID`, which the Maister plugin sets in every shell an OpenCode session starts.' },
  { files: ['skills/workflow-engine/references/grammar.md'], from: '| `project` | `.claude/skills/<name>/SKILL.md`, then `.github/skills/<name>/SKILL.md` | `.claude/agents/<name>.md`, then `.github/agents/<name>.md` (also `<name>.agent.md`) |', to: '| `project` | `.claude/skills/<name>/SKILL.md`, then `.github/skills/<name>/SKILL.md`, then `.opencode/skill/<name>/SKILL.md` or `.opencode/skills/<name>/SKILL.md` | `.claude/agents/<name>.md`, then `.github/agents/<name>.md` (also `<name>.agent.md`), then `.opencode/agent/<name>.md` or `.opencode/agents/<name>.md` |' },
  { files: ['skills/workflow-engine/references/grammar.md'], from: '`~/.claude/skills/<name>/SKILL.md` (or under `CLAUDE_CONFIG_DIR`), then `~/.copilot/skills/<name>/SKILL.md` | the same homes\' `agents/<name>.md` (also `<name>.agent.md`) |', to: '`~/.claude/skills/<name>/SKILL.md`, then `~/.copilot/skills/<name>/SKILL.md`, then OpenCode\'s configuration folder (`$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`): its `skill/<name>/SKILL.md` or `skills/<name>/SKILL.md` | the same homes\' `agents/<name>.md` (also `<name>.agent.md`), and the OpenCode folder\'s `agent/<name>.md` or `agents/<name>.md` |' },
  { files: ['skills/workflow-engine/references/writing-state.md'], from: 'on `claude` the value of `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` when it is a whole number, else 3; on `copilot` 4.', to: 'on `claude` the\nvalue of Claude Code\'s subagent spawn depth setting when it is a whole number, else 3; on `copilot`\n4; on `opencode` 1.' },
  { files: ['skills/workflow-engine/references/writing-state.md'], from: 'and `runner-step` reads a run frozen `nested` on Copilot as `inline` too.', to: 'and `runner-step` reads a run frozen `nested` on Copilot as `inline` too.\nOn `opencode` the mode is always `inline` at depth 1, its `source` `opencode default`, with the\n`reason` that OpenCode runs subagents one level below the main session, so the runners do not\nnest there.' },

  // The engine's two verbs that take --host answer for opencode too.
  { files: ['skills/workflow-engine/references/verbs.md'], from: '(`claude` or `copilot`; the freeze', to: '(`claude`, `copilot` or `opencode`; the freeze' },
  { files: ['skills/workflow-engine/references/verbs.md'], from: '(`claude` or `copilot`, the host the session runs on)', to: '(`claude`, `copilot` or `opencode`, the host the session runs on)' },

  // The one refusal only OpenCode raises gets its row, and the table's count goes up by it.
  { files: ['skills/workflow-engine/references/writing-state.md'], from: '| `state-node-status-unknown` |', to: '| `state-opencode-copy-clash` | A freeze on OpenCode whose configuration names a model that gives the same agent copy name as a different model from another source, such as another workflow\'s overlay, the handed-in ladder or a run that has not ended; the message names both models and where each is set. Nothing was written. Stop and give the person the message. They change one of the two models or, when one belongs to an unfinished run, whose model is fixed, change the configuration or finish that run; then the run is started again. Never edit the configuration yourself. |\n| `state-node-status-unknown` |', exact: true },
  { files: ['skills/workflow-engine/references/writing-state.md'], from: 'forty-five, each with its response below', to: 'forty-six, each with its response below' },

  // Init: the size rule's line takes the YAML key the OpenCode block spells.
  { files: ['skills/init/SKILL.md'], from: '    Explore: { tier: standard, effort: high }', to: '    explore: { tier: standard, effort: high }', exact: true },
];

/** Token rewrites over every shipped markdown file, in order; `explore` marks the agent type's forms. */
const TOKENS = [
  { from: /subagent_type(\s*[=:]\s*)(["'`]?)Explore\b/g, to: (_, sep, quote) => `agent${sep}${quote}explore`, explore: true },
  { from: /`- Explore:`/g, to: () => '`- explore:`', explore: true },
  { from: /`Explore`/g, to: () => '`explore`', explore: true },
  { from: /\bExplore(?= (?:agent|agents|subagent|subagents)\b)/g, to: () => 'explore', explore: true },
  { from: /\bsubagent_type\b/g, to: () => 'agent' },
  { from: /\ban AskUserQuestion call\b/g, to: () => 'a `question` call' },
  { from: /`?AskUserQuestion`? call\b/g, to: () => '`question` call' },
  { from: /\b(invoke|invoking|Invoke|use|Use|with) `?AskUserQuestion`?/g, to: (_, verb) => `${verb} the \`question\` tool` },
  { from: /\ban AskUserQuestion\b/g, to: () => 'a `question` call' },
  { from: /`?AskUserQuestion`?/g, to: () => '`question`' },
  { from: /\bSkill tool\b/g, to: () => '`skill` tool' },
  { from: /\bTask [Tt]ool\b/g, to: () => '`subagent` tool' },
  { from: /\busing Bash tool\b/g, to: () => 'using the `shell` tool' },
  { from: /\bBash tool\b/g, to: () => '`shell` tool' },
  { from: /\bvia Bash\b/g, to: () => 'via `shell`' },
  { from: /\*\*Bash\*\*:/g, to: () => '**shell**:' },
  { from: /Edit\/Write\/Bash tools/g, to: () => 'Edit/Write/shell tools' },
  { from: /^(\s*)- Bash:/gm, to: (_, indent) => `${indent}- shell:` },
  { from: /\*\*NOT used\*\*: Bash\b/g, to: () => '**NOT used**: shell' },
  { from: /`Bash`/g, to: () => '`shell`' },
  { from: /\bWebSearch\b/g, to: () => 'websearch' },
  { from: /\bWebFetch\b/g, to: () => 'webfetch' },
  { from: /\.claude\/CLAUDE\.md/g, to: () => 'AGENTS.md' },
  { from: /\bCLAUDE\.md\b/g, to: () => 'AGENTS.md' },
  { from: /--host=claude\b/g, to: () => '--host=opencode' },
  { from: /--picker=rich\b/g, to: () => '--picker=opencode' },
];

const EXPLORE_FORMS = /subagent_type\s*[=:]\s*["'`]?Explore\b|`- Explore:`|`Explore`|\bExplore (?:agent|agents|subagent|subagents)\b/;

/** What may not survive in shipped markdown, each with what it is. */
const SURVIVORS = [
  [/AskUserQuestion/, 'AskUserQuestion'],
  [/\bSkill tool\b/, 'the Skill tool'],
  [/\bTask [Tt]ool\b/, 'the Task tool'],
  [/subagent_type/, 'subagent_type'],
  [/WebSearch|WebFetch/, 'a Claude Code web tool'],
  [/EnterPlanMode|ExitPlanMode/, 'a plan-mode tool'],
  [/run_in_background/, 'run_in_background'],
  [/CLAUDE\.md/, 'CLAUDE.md'],
  [/(?<!Git )\bBash\b/, 'the Bash tool'],
  [/--host=claude\b/, '--host=claude'],
  [/--picker=(?:rich|plain)\b/, 'a rich or plain picker flag'],
  [/`model` and `effort`|leaving out a field printed as `omit`/, 'the dispatch phrase naming model and effort'],
  [/(?:^|[\s`(])\/plugin\b/, 'a /plugin command'],
  [/<!-- (?:\/?rich-picker|plain-picker|\/?claude-code|copilot)\b/, 'a passage marker'],
];

/** The two reminder scripts' rewrites, anchored as SENTENCES are; their text is JavaScript, so no backtick is added. */
const QUOTED_SINGLE = 'const quoted = file => (/\\s/.test(file) ? `\'${file.replace(/\'/g, "\'\\\\\'\'")}\'` : file);';
const QUOTED_DOUBLE = 'const quoted = file => (/\\s/.test(file) ? `"${file}"` : file);';
const QUOTED_NOTE_FROM = "/** A path as a shell takes it whole: single-quoted when it holds a space, as the engine's briefs print one. */";
const QUOTED_NOTE_TO = '/** A path as a shell takes it whole: double-quoted when it holds a space, the OpenCode build\'s one rule. */';
const REMINDER_SENTENCES = [
  { files: REMINDER_SCRIPTS, from: QUOTED_SINGLE, to: QUOTED_DOUBLE, exact: true },
  { files: REMINDER_SCRIPTS, from: QUOTED_NOTE_FROM, to: QUOTED_NOTE_TO, exact: true },
  // The plugin passes a root written with forward slashes, and the text keeps it as given: a plain join would turn
  // the slashes back on Windows, and a POSIX join would cut the leading `//` of a network share to one.
  { files: ['hooks/post-compact-reminder.mjs'], from: "path.join(pluginRoot, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs')", to: '`${pluginRoot}/skills/workflow-engine/scripts/workflow.mjs`', exact: true },
  { files: ['hooks/skill-invocation-reminder.mjs'], from: 'dispatch it through the Task tool, on the model and effort the engine prints for it.', to: 'dispatch it through the subagent tool, dispatching the agent id the engine prints, and wait for its completion message, every agent of a wave included, before reading its output.', exact: true },
  { files: ['hooks/skill-invocation-reminder.mjs'], from: 'regardless of permission mode (auto / acceptEdits / bypassPermissions)', to: "regardless of OpenCode's auto-approval (permissions set to allow)", exact: true },
];
const REMINDER_TOKENS = [
  { from: /AskUserQuestion/g, to: () => 'the question tool' },
  { from: /\bthe Skill tool\b/g, to: () => 'the skill tool' },
];
const REMINDER_SURVIVORS = [
  [/AskUserQuestion/, 'AskUserQuestion'],
  [/\bSkill tool\b|\bTask tool\b/, 'a Claude Code tool name'],
  [/acceptEdits|bypassPermissions/, 'a Claude Code permission mode'],
  [/model and effort/, 'the dispatch phrase naming model and effort'],
  [/'\\\\''|replace\(\/'\/g/, 'the single-quote form of a quoted path'],
];

/** Apply one anchored rule to `texts` (file → text), noting a missing or repeated anchor in `problems`. */
function applySentence(texts, rule, problems) {
  const pattern = rule.exact ? new RegExp(rule.from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g') : loose(rule.from);
  for (const file of rule.files) {
    if (!texts.has(file)) {
      problems.push(`${file}: the file a rewrite is anchored in is gone (${rule.from.slice(0, 70)}…)`);
      continue;
    }
    const text = texts.get(file);
    const found = text.match(pattern)?.length ?? 0;
    const expected = rule.count ?? 1;
    if (found !== expected) {
      problems.push(`${file}: the anchor of a rewrite is gone or repeated (found ${found}, expected ${expected}): ${rule.from.slice(0, 90)}`);
      continue;
    }
    texts.set(file, text.replace(pattern, () => rule.to));
  }
}

/** Each survivor pattern still in `texts`, as `file:line: the construct X survives`. */
function survivors(texts, list, problems, skip = () => false) {
  for (const [file, text] of texts) {
    text.split('\n').forEach((line, index) => {
      if (skip(file, line)) return;
      for (const [pattern, what] of list) {
        const hit = pattern.exec(line);
        if (hit) problems.push(`${file}:${index + 1}: ${what} survives the OpenCode rewrites: ${hit[0].trim()}`);
      }
    });
  }
}

const MARKERS = {
  rich: [/^\s*<!-- rich-picker -->\s*$/, /^\s*<!-- \/rich-picker -->\s*$/],
  plain: [/^\s*<!-- plain-picker\s*$/, /^\s*-->\s*$/],
  'claude-code': [/^\s*<!-- claude-code -->\s*$/, /^\s*<!-- \/claude-code -->\s*$/],
  copilot: [/^\s*<!-- copilot\s*$/, /^\s*-->\s*$/],
};

/**
 * The marked passages of one file: picker passages (a rich side, a plain side or
 * both, the plain one right after the rich one) and host passages (a Claude Code
 * side, a Copilot side or both), each with its line span, 0-based and inclusive.
 */
function passagesOf(lines, file, problems) {
  const blocks = [];
  for (let i = 0; i < lines.length; i += 1) {
    const kind = Object.keys(MARKERS).find(k => MARKERS[k][0].test(lines[i]));
    if (!kind) continue;
    let end = i + 1;
    while (end < lines.length && !MARKERS[kind][1].test(lines[end])) {
      if (Object.keys(MARKERS).some(k => MARKERS[k][0].test(lines[end]))) break;
      end += 1;
    }
    if (end >= lines.length || !MARKERS[kind][1].test(lines[end])) {
      problems.push(`${file}:${i + 1}: a ${kind} passage is not closed before the next marker or the file's end`);
      return [];
    }
    blocks.push({ kind, start: i, end, body: lines.slice(i + 1, end) });
    i = end;
  }
  const passages = [];
  for (let b = 0; b < blocks.length; b += 1) {
    const first = blocks[b];
    const next = blocks[b + 1];
    const family = first.kind === 'rich' || first.kind === 'plain' ? 'picker' : 'host';
    const pairs = { rich: 'plain', 'claude-code': 'copilot' };
    const sides = { [first.kind]: first.body };
    let end = first.end;
    if (next && pairs[first.kind] === next.kind && next.start === first.end + 1) {
      sides[next.kind] = next.body;
      end = next.end;
      b += 1;
    }
    passages.push({ family, start: first.start, end, sides });
  }
  return passages;
}

/** Read and check `passages.json`: its rows, by family, each well formed and listed once. */
function readPassageTable(platformDir) {
  const file = path.join(platformDir, 'passages.json');
  let table;
  try {
    table = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new BuildError(`build: ${file} is not readable JSON: ${error.message}`);
  }
  const bad = [];
  const seen = new Set();
  for (const family of ['picker', 'host']) {
    for (const row of table[family] ?? []) {
      const id = `${family} ${row.file}#${row.ordinal}`;
      if (typeof row.file !== 'string' || !Number.isInteger(row.ordinal) || row.ordinal < 1) bad.push(`${id}: a row names its file and a whole ordinal from 1`);
      else if (seen.has(id)) bad.push(`${id}: listed twice`);
      seen.add(id);
      if (row.action === 'replace') {
        if (!Array.isArray(row.text) || !row.text.every(line => typeof line === 'string')) bad.push(`${id}: a replace row carries its text as a list of lines`);
      } else if (row.action === 'keep') {
        if (family === 'host' && row.side !== 'claude-code' && row.side !== 'copilot') bad.push(`${id}: a kept host passage names its side, claude-code or copilot`);
      } else {
        bad.push(`${id}: the action is keep or replace, not ${row.action}`);
      }
    }
  }
  for (const row of table.lines ?? []) {
    if (typeof row.file !== 'string' || typeof row.anchor !== 'string' || row.anchor === '' || typeof row.text !== 'string') {
      bad.push(`lines ${row.file}: a line row names its file, its anchor and its text`);
    }
  }
  if (bad.length > 0) throw new BuildError(`build: ${file}: ${bad.join('; ')}`);
  return { picker: table.picker ?? [], host: table.host ?? [], lines: table.lines ?? [] };
}

/**
 * Resolve every marked passage by the table: a picker passage keeps its rich side
 * or takes its row's text, a host passage keeps the side its row names or takes its
 * text. A passage no row lists, or a row whose passage is gone, is a problem; so is
 * `preview` in a resolved picker passage whose row does not allow it.
 */
function resolvePassages(texts, table, problems) {
  const rows = family => new Map(table[family].map(row => [`${row.file}#${row.ordinal}`, row]));
  const pickerRows = rows('picker');
  const hostRows = rows('host');
  const used = new Set();
  for (const [file, text] of texts) {
    const lines = text.split('\n');
    const passages = passagesOf(lines, file, problems);
    if (passages.length === 0) continue;
    const out = [];
    let at = 0;
    const ordinals = { picker: 0, host: 0 };
    for (const passage of passages) {
      out.push(...lines.slice(at, passage.start));
      at = passage.end + 1;
      if (passage.family === 'picker' && !passage.sides.rich) continue; // a plain-only passage is dropped
      ordinals[passage.family] += 1;
      const key = `${file}#${ordinals[passage.family]}`;
      const row = (passage.family === 'picker' ? pickerRows : hostRows).get(key);
      if (!row) {
        problems.push(`${file}:${passage.start + 1}: ${passage.family} passage ${ordinals[passage.family]} is not listed in passages.json`);
        continue;
      }
      used.add(`${passage.family} ${key}`);
      const body = row.action === 'replace'
        ? row.text
        : passage.family === 'picker' ? passage.sides.rich : passage.sides[row.side];
      if (!body) {
        problems.push(`${file}:${passage.start + 1}: host passage ${ordinals.host} has no ${row.side} side to keep`);
        continue;
      }
      if (passage.family === 'picker' && !row.allow_preview) {
        body.forEach((line, i) => {
          if (/preview/i.test(line)) problems.push(`${file}:${passage.start + 2 + i}: picker passage ${ordinals.picker} holds "preview", which OpenCode's question tool does not show and its passages.json row does not allow: ${line.trim().slice(0, 100)}`);
        });
      }
      out.push(...body);
    }
    out.push(...lines.slice(at));
    texts.set(file, out.join('\n'));
  }
  for (const family of ['picker', 'host']) {
    for (const row of table[family]) {
      if (!used.has(`${family} ${row.file}#${row.ordinal}`)) problems.push(`${row.file}: ${family} passage ${row.ordinal} of passages.json is gone from the source`);
    }
  }
}

/**
 * Put each line row's text in place of its anchor and hold the whole line out of
 * the prose rules under a placeholder. Returns the held lines, by placeholder.
 */
function holdLineRows(texts, table, problems) {
  const held = new Map();
  for (const row of table.lines) {
    const text = texts.get(row.file);
    const found = text === undefined ? 0 : text.split(row.anchor).length - 1;
    if (found !== 1) {
      problems.push(`${row.file}: the anchor of a passages.json line row is gone or repeated (found ${found}): ${row.anchor.slice(0, 90)}`);
      continue;
    }
    const lines = text.split('\n');
    const index = lines.findIndex(line => line.includes(row.anchor));
    const placeholder = `${LINE_HOLD}${held.size}@@`;
    held.set(placeholder, { file: row.file, line: lines[index].replace(row.anchor, () => row.text) });
    lines[index] = placeholder;
    texts.set(row.file, lines.join('\n'));
  }
  return held;
}

/** Replace the fenced `subagents` block of init's SKILL.md with the OpenCode block whole. */
function replaceInitBlock(texts, platformDir, problems) {
  const file = 'skills/init/SKILL.md';
  const block = fs.readFileSync(path.join(platformDir, 'init-subagents.yml'), 'utf8').replace(/\r/g, '');
  const lines = (texts.get(file) ?? '').split('\n');
  const open = lines.findIndex((line, i) => line === '```yaml' && /^# subagents — which model and effort/.test(lines[i + 1] ?? ''));
  const close = open === -1 ? -1 : lines.findIndex((line, i) => i > open && line === '```');
  if (open === -1 || close === -1) {
    problems.push(`${file}: the fenced subagents block init writes is gone; the OpenCode block replaces it whole`);
    return;
  }
  const body = block.endsWith('\n') ? block.slice(0, -1) : block;
  texts.set(file, [...lines.slice(0, open + 1), ...body.split('\n'), ...lines.slice(close)].join('\n'));
}

/** Requirement 14: the research agents say what they do without web search, beside their web tools. */
const RESEARCH_LINES = [
  {
    file: 'agents/information-gatherer.md',
    after: 'external-focused → WebSearch/WebFetch',
    line: `- **Without web search.** ${NO_WEB_SEARCH}, gather the external areas from the project and from pages \`webfetch\` can read, mark those findings as gathered without web search, and go on: a missing web search never fails the run.`,
  },
  {
    file: 'agents/research-planner.md',
    after: '4. `external` - Web resources',
    line: `\n**Without web search.** ${NO_WEB_SEARCH} of the plan, plan the external areas from the project and from pages \`webfetch\` can read, and mark them as gathered without web search; a missing web search never fails the run.`,
  },
];

function addResearchLines(texts, problems) {
  for (const { file, after, line } of RESEARCH_LINES) {
    const lines = (texts.get(file) ?? '').split('\n');
    const at = lines.findIndex(l => l.includes(after));
    if (at === -1 || lines.findIndex((l, i) => i > at && l.includes(after)) !== -1) {
      problems.push(`${file}: the line the no-web-search line follows is gone or repeated: ${after}`);
      continue;
    }
    lines.splice(at + 1, 0, line);
    texts.set(file, lines.join('\n'));
  }
}

/** Drop every agent's frontmatter `model:` line: a registered agent carries no model on OpenCode. */
function dropAgentModels(texts) {
  for (const [file, text] of texts) {
    if (!/^agents\/[^/]+\.md$/.test(file)) continue;
    const fm = frontmatter(text);
    if (!fm) continue;
    const lines = text.split('\n');
    const kept = lines.filter((line, i) => !(i > 0 && i < fm.end && /^model:/.test(line)));
    if (kept.length !== lines.length) texts.set(file, kept.join('\n'));
  }
}

/**
 * The plugin root: `${CLAUDE_PLUGIN_ROOT}` and `$CLAUDE_PLUGIN_ROOT` become the final
 * `out`. As the argument to `node` in a code span or a fenced line, the whole path
 * token goes through `quoteRoot`; anywhere else the path is written bare.
 */
export function rewritePluginRoot(text, out) {
  const base = out.replace(/\\/g, '/').replace(/\/+$/, '');
  const variable = /\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT(?![A-Za-z0-9_])/g;
  let fenced = false;
  return text.split('\n').map(line => {
    if (/^\s*(```|~~~)/.test(line)) {
      fenced = !fenced;
      return line;
    }
    let result = '';
    let from = 0;
    for (const match of line.matchAll(variable)) {
      if (match.index < from) continue;
      const before = line.slice(0, match.index);
      const inCode = fenced || (before.split('`').length - 1) % 2 === 1;
      const argument = /(?:^|[\s`])node\s+$/.test(before);
      result += line.slice(from, match.index);
      from = match.index + match[0].length;
      if (inCode && argument) {
        const rest = /^[^\s`]*/.exec(line.slice(from))[0];
        result += quoteRoot(base, rest);
        from += rest.length;
      } else {
        result += base;
      }
    }
    return result + line.slice(from);
  }).join('\n');
}

/**
 * Every prose rewrite of the OpenCode build, on the staging copy: the passages, the
 * init block, the research lines and the agents' models, the line rows, the anchored
 * sentences, the tokens, the plugin root, then the reminder scripts. Any problem stops
 * the build with every problem found.
 */
function rewriteProse(root, out, platformDir) {
  const problems = [];
  const table = readPassageTable(platformDir);
  const texts = new Map(walk(root).filter(f => f.endsWith('.md')).map(f => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
  const holding = [...texts].filter(([, text]) => text.includes(LINE_HOLD)).map(([file]) => file);
  if (holding.length > 0) throw new BuildError(`build: the source files ${holding.join(', ')} hold ${LINE_HOLD}, which the line rows use`);
  const before = new Map(texts);

  resolvePassages(texts, table, problems);
  replaceInitBlock(texts, platformDir, problems);
  addResearchLines(texts, problems);
  dropAgentModels(texts);
  const held = holdLineRows(texts, table, problems);
  for (const rule of SENTENCES) applySentence(texts, rule, problems);
  for (const [file, text] of texts) {
    let next = text;
    for (const token of TOKENS) next = next.replace(token.from, token.to);
    texts.set(file, next);
  }
  const keptLines = new Set();
  for (const [placeholder, { file, line }] of held) {
    texts.set(file, texts.get(file).replace(placeholder, () => line));
    keptLines.add(`${file}\n${line}`);
  }
  survivors(texts, SURVIVORS, problems);
  survivors(texts, [[EXPLORE_FORMS, 'the Explore agent type']], problems, (file, line) => keptLines.has(`${file}\n${line}`));
  for (const [file, text] of texts) {
    if (/^agents\/[^/]+\.md$/.test(file) && /^model:/m.test(text.split('\n---')[0])) problems.push(`${file}: a model: line survives`);
  }
  for (const [file, text] of texts) texts.set(file, rewritePluginRoot(text, out));
  survivors(texts, [[/CLAUDE_[A-Z][A-Z_]*/, 'a CLAUDE_* name']], problems);

  const scripts = new Map(REMINDER_SCRIPTS.map(f => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
  for (const rule of REMINDER_SENTENCES) applySentence(scripts, rule, problems);
  for (const [file, text] of scripts) {
    let next = text;
    for (const token of REMINDER_TOKENS) next = next.replace(token.from, token.to);
    scripts.set(file, next);
  }
  survivors(scripts, REMINDER_SURVIVORS, problems);

  if (problems.length > 0) throw new BuildError(`build: ${problems.join('\nbuild: ')}`);
  for (const [file, text] of texts) if (text !== before.get(file)) fs.writeFileSync(path.join(root, file), text);
  for (const [file, text] of scripts) fs.writeFileSync(path.join(root, file), text);
}

/** The manifest keeps its name and version; its description is rewritten and Claude Code's types pointer dropped. */
function rewriteManifest(root) {
  const file = path.join(root, '.claude-plugin/plugin.json');
  const manifest = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (manifest.name !== 'maister') throw new BuildError(`build: the manifest is named '${manifest.name}', not 'maister'`);
  if (typeof manifest.description !== 'string' || !manifest.description.includes('for Claude Code')) {
    throw new BuildError('build: the manifest description holds no "for Claude Code" to rewrite for OpenCode');
  }
  manifest.description = manifest.description.replace('for Claude Code', 'for OpenCode');
  delete manifest.types;
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

/** The engine learns its host from one line of lib/host.mjs, switched here; a marker it cannot find stops the build. */
function shipHost(root) {
  const file = path.join(root, 'lib/host.mjs');
  const text = fs.readFileSync(file, 'utf8');
  const from = "export const SHIPPED_HOST = 'claude';";
  if (!text.includes(from)) throw new BuildError(`build: ${file} names no SHIPPED_HOST line; the engine would take this build for Claude Code's`);
  fs.writeFileSync(file, text.replace(from, "export const SHIPPED_HOST = 'opencode';"));
}

/** OpenCode resolves a plugin folder through its package.json: the entry is `<name>/server`, here plugin.mjs. */
function writePackage(root, manifest) {
  const pkg = { name: 'maister', version: manifest.version, type: 'module', exports: { './server': './plugin.mjs' } };
  fs.writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
}

/** The specifiers a module imports, by static import or export-from, dynamic import and require. */
function specifiersOf(text) {
  const found = [];
  const forms = [
    /\b(?:import|export)\s+(?:[^'"()]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    /\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
  ];
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const form of forms) for (const m of code.matchAll(form)) found.push(m[1]);
  return found;
}

/** The checks that hold on the finished staging tree. */
function assertBuild(root) {
  const failures = [];
  const hostLine = fs.readFileSync(path.join(root, 'lib/host.mjs'), 'utf8').split('\n');
  if (!hostLine.includes("export const SHIPPED_HOST = 'opencode';")) failures.push('lib/host.mjs does not read SHIPPED_HOST = \'opencode\'');

  const entry = fs.readFileSync(path.join(root, 'plugin.mjs'), 'utf8');
  for (const specifier of specifiersOf(entry)) {
    if (specifier !== '@opencode/plugin' && !specifier.startsWith('./') && !specifier.startsWith('../')) {
      failures.push(`plugin.mjs imports ${specifier}; it may import only @opencode/plugin and relative modules`);
    }
  }

  const hooks = path.join(root, 'hooks');
  if (fs.existsSync(hooks)) {
    for (const name of fs.readdirSync(hooks).filter(f => f.endsWith('.mjs'))) {
      const text = fs.readFileSync(path.join(hooks, name), 'utf8');
      if (/child_process|\bspawnSync?\s*\(|\bexecSync?\s*\(|\bexecFileSync?\s*\(|\bfork\s*\(/.test(text)) {
        failures.push(`hooks/${name} starts a process; a kept hook script only exports functions the plugin calls`);
      }
    }
  }

  // The two reminder scripts are rewritten as text: each must still parse.
  for (const file of REMINDER_SCRIPTS) {
    const checked = spawnSync(process.execPath, ['--check', path.join(root, file)], { encoding: 'utf8' });
    if (checked.status !== 0) failures.push(`${file} no longer parses after the rewrites: ${(checked.stderr || '').trim().split('\n')[0]}`);
  }

  const needle = Buffer.from('.building-');
  for (const file of walk(root)) {
    if (fs.readFileSync(path.join(root, file)).includes(needle)) failures.push(`${file} holds .building-, the staging folder's name`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (pkg.exports?.['./server'] !== './plugin.mjs') failures.push('package.json does not export ./server to ./plugin.mjs');

  if (failures.length > 0) throw new BuildError(`build: ${failures.join('\nbuild: ')}`);
}

function invokedPath(arg) {
  try { return pathToFileURL(fs.realpathSync(arg)).href; } catch { return null; }
}

if (process.argv[1] && invokedPath(process.argv[1]) === import.meta.url) {
  try {
    const flags = parseArgs(process.argv.slice(2));
    const result = build({
      ...(flags.out ? { out: path.resolve(flags.out) } : {}),
      baseline: flags.baseline,
      requireBaseline: flags.requireBaseline,
    });
    process.stdout.write(`${result.lines.join('\n')}\n`);
  } catch (error) {
    if (error instanceof BuildError) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = error.code;
    } else {
      throw error;
    }
  }
}
