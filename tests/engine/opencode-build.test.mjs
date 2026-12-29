import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

import { ROOT, bashPath, variantRoot } from '../helpers.mjs';
import { BuildError, build, quoteRoot } from '../../platforms/opencode/build.mjs';

// The OpenCode build core: names, the generated commands, the registry, the
// output-path guards and the staging swap. The shared build is `variantRoot('opencode')`;
// a test that needs a different source builds from a scratch copy of plugins/maister
// into a folder of its own, through the exported `build`.

const CORE = path.join(ROOT, 'plugins/maister');
const BUILD = path.join(ROOT, 'platforms/opencode/build.mjs');
const SOURCE_COMMANDS = ['reviews-code-risk', 'reviews-simplicity', 'reviews-spec-audit', 'reviews-spec', 'work'];
const INTERNAL = ['codebase-analyzer', 'docs-manager', 'implementation-plan-executor', 'implementation-verifier', 'orchestrator-framework', 'workflow-engine'];

const scratchDirs = [];
after(() => { for (const dir of scratchDirs) fs.rmSync(dir, { recursive: true, force: true }); });

/** A fresh folder under the OS temp directory, resolved, removed when the file's tests end. */
function temp(label = 'maister-oc-build-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), label)));
  scratchDirs.push(dir);
  return dir;
}

/**
 * A scratch copy of the plugin source a test may change; returns its root. Its
 * markdown has LF line endings on every checkout, so a test's `\n` anchor holds
 * where git wrote CRLF.
 */
function sourceCopy() {
  const root = path.join(temp(), 'maister');
  fs.cpSync(CORE, root, { recursive: true });
  for (const file of fs.readdirSync(root, { recursive: true })) {
    if (!file.endsWith('.md')) continue;
    const full = path.join(root, file);
    fs.writeFileSync(full, fs.readFileSync(full, 'utf8').replace(/\r\n/g, '\n'));
  }
  return root;
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const json = (root, file) => JSON.parse(read(root, file));

/** Every file under `dir` with its bytes, to compare a tree before and after. */
function snapshot(dir) {
  const files = {};
  const visit = current => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else files[path.relative(dir, full)] = fs.readFileSync(full, 'utf8');
    }
  };
  visit(dir);
  return files;
}

/** The first frontmatter `name:` of a file. */
const nameOf = (root, file) => /^name: (.+)$/m.exec(read(root, file))[1];

test('names are prefixed, with 16 generated commands beside the 5 source commands, and a name clash stops the build', () => {
  const root = variantRoot('opencode');
  const commands = fs.readdirSync(path.join(root, 'commands')).filter(f => f.endsWith('.md')).sort();
  assert.equal(commands.length, 21);
  for (const name of SOURCE_COMMANDS) assert.ok(commands.includes(`${name}.md`), `${name} stays a command`);
  for (const file of commands) assert.equal(nameOf(root, `commands/${file}`), `maister-${file.slice(0, -3)}`);
  for (const skill of fs.readdirSync(path.join(root, 'skills'))) assert.equal(nameOf(root, `skills/${skill}/SKILL.md`), `maister-${skill}`);
  for (const agent of fs.readdirSync(path.join(root, 'agents'))) assert.equal(nameOf(root, `agents/${agent}`), `maister-${agent.slice(0, -3)}`);

  const generated = read(root, 'commands/development.md');
  assert.match(generated, /Load the skill `maister-development` with the `skill` tool/);
  assert.match(generated, /block of its own/);

  // References are rewritten: a hand-off by name, a wildcard keeping its shape, an agent id.
  const runSkill = read(root, 'skills/run/SKILL.md');
  assert.doesNotMatch(runSkill, /maister:/);
  assert.match(read(root, 'hooks/skill-invocation-reminder.mjs'), /\/maister-\*/);

  // A source command named like a startable skill collides with the generated command.
  const source = sourceCopy();
  fs.writeFileSync(path.join(source, 'commands/development.md'), '---\nname: maister:development\ndescription: x\n---\nx\n');
  assert.throws(
    () => build({ source, out: path.join(temp(), 'out') }),
    error => error instanceof BuildError && /collides/.test(error.message) && /commands\/development\.md/.test(error.message),
  );
});

test('the six internal skills are marked internal, described as such, and get no command', () => {
  const root = variantRoot('opencode');
  const { skills } = json(root, 'registry.json');
  assert.equal(skills.filter(s => s.internal).map(s => s.id).sort().join(), INTERNAL.map(n => `maister-${n}`).join());
  for (const skill of skills.filter(s => s.internal)) {
    assert.ok(skill.description.startsWith("Internal to Maister — loaded by Maister's own skills, never started for a person's task"), skill.id);
  }
  for (const skill of skills.filter(s => !s.internal)) assert.doesNotMatch(skill.description, /^Internal to Maister/);
  assert.equal(skills.length, 22);
  for (const name of INTERNAL) assert.equal(fs.existsSync(path.join(root, 'commands', `${name}.md`)), false, `${name} has a command`);
});

test('registry.json holds its fields with absolute paths under the final folder; the dropped files are absent; the host and manifest are set', () => {
  const root = variantRoot('opencode');
  const registry = json(root, 'registry.json');
  assert.deepEqual(Object.keys(registry).sort(), ['agents', 'commands', 'skills']);
  assert.deepEqual(Object.keys(registry.skills[0]).sort(), ['description', 'id', 'internal', 'name', 'path']);
  assert.deepEqual(Object.keys(registry.agents[0]).sort(), ['description', 'id', 'path']);
  assert.deepEqual(Object.keys(registry.commands[0]).sort(), ['description', 'id', 'path']);
  assert.equal(registry.agents.length, fs.readdirSync(path.join(CORE, 'agents')).length);
  assert.equal(registry.commands.length, 21);
  const finalRoot = root.split(path.sep).join('/');
  for (const record of [...registry.skills, ...registry.agents, ...registry.commands]) {
    assert.ok(record.id.startsWith('maister-'), record.id);
    assert.ok(path.isAbsolute(record.path) && record.path.startsWith(`${finalRoot}/`), `${record.id}: ${record.path}`);
    assert.ok(fs.existsSync(record.path), `${record.id}: ${record.path} exists`);
  }

  for (const gone of ['hooks/hooks.json', 'hooks/display.mjs', 'hooks/edition-check.mjs', 'types', 'tsconfig.json']) {
    assert.equal(fs.existsSync(path.join(root, gone)), false, `${gone} is dropped`);
  }
  assert.match(read(root, 'lib/host.mjs'), /^export const SHIPPED_HOST = 'opencode';$/m);
  for (const shipped of ['plugin.mjs', 'jobs.mjs', 'install.mjs', 'README.md', 'interface.json', 'hooks/skill-invocation-reminder.mjs']) {
    assert.ok(fs.existsSync(path.join(root, shipped)), `${shipped} ships`);
  }
  assert.doesNotMatch(read(root, 'README.md'), /docs\//);

  const sourceManifest = json(CORE, '.claude-plugin/plugin.json');
  const manifest = json(root, '.claude-plugin/plugin.json');
  assert.equal(manifest.name, sourceManifest.name);
  assert.equal(manifest.version, sourceManifest.version);
  assert.match(manifest.description, /for OpenCode/);
  assert.equal(manifest.types, undefined);

  // OpenCode 2.5.1 refuses a plugin entry that names a file; the folder's package.json names the entry.
  const pkg = json(root, 'package.json');
  assert.deepEqual(pkg, { name: 'maister', version: sourceManifest.version, type: 'module', exports: { './server': './plugin.mjs' } });
  assert.ok(fs.existsSync(path.join(root, pkg.exports['./server'])));
});

test('an output path holding a quote, dollar, backtick, percent or bang is refused naming the character, and the other unsafe paths are refused', () => {
  const base = temp();
  for (const char of ['"', '$', '`', '%', '!']) {
    const out = path.join(base, `bad${char}name`);
    const result = spawnSync(process.execPath, [BUILD, '--out', out], { encoding: 'utf8' });
    assert.equal(result.status, 2, `${char}: ${result.stderr}`);
    assert.ok(result.stderr.includes(char), `${char} is named: ${result.stderr}`);
    assert.equal(fs.existsSync(out), false);
  }

  const refuse = (out, pattern) => {
    assert.throws(() => build({ out }), error => error instanceof BuildError && error.code === 2 && pattern.test(error.message), out);
  };
  refuse(CORE, /is or sits in the plugin source/);
  refuse(path.join(CORE, 'skills'), /is or sits in the plugin source/);
  refuse(path.join(ROOT, 'plugins'), /holds the plugin source/);
  refuse(ROOT, /holds the plugin source/);
  const file = path.join(base, 'a-file');
  fs.writeFileSync(file, 'x');
  refuse(file, /is a file/);
  const stranger = path.join(base, 'stranger');
  fs.mkdirSync(stranger);
  fs.writeFileSync(path.join(stranger, 'keep.txt'), 'x');
  refuse(stranger, /is not an OpenCode build/);
  assert.equal(read(stranger, 'keep.txt'), 'x');
  const usage = spawnSync(process.execPath, [BUILD, '--nonsense'], { encoding: 'utf8' });
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage: node platforms\/opencode\/build\.mjs/);
  const noBaseline = spawnSync(process.execPath, [BUILD, '--out', path.join(base, 'fresh'), '--require-baseline'], { encoding: 'utf8' });
  assert.equal(noBaseline.status, 1);
  assert.match(noBaseline.stderr, /no interface baseline/);
});

test('a refused unknown construct leaves the earlier build intact and no staging folder behind', () => {
  const source = sourceCopy();
  const out = path.join(temp(), 'out');
  build({ source, out });
  const before = snapshot(out);

  fs.writeFileSync(path.join(source, 'skills/run/references-extra.md'), 'Run `/maister:no-such-skill` to continue.\n');
  assert.throws(
    () => build({ source, out }),
    error => error instanceof BuildError && /skills\/run\/references-extra\.md:1/.test(error.message) && /names nothing the build ships/.test(error.message),
  );
  assert.deepEqual(snapshot(out), before);
  const siblings = fs.readdirSync(path.dirname(out));
  assert.deepEqual(siblings, ['out'], `no staging or previous folder remains: ${siblings}`);

  // A source file already holding the placeholder is refused before anything is copied.
  fs.rmSync(path.join(source, 'skills/run/references-extra.md'));
  fs.writeFileSync(path.join(source, 'skills/run/placeholder.md'), 'holds @@MAISTER_NS@@ already\n');
  assert.throws(() => build({ source, out }), /hold the placeholder @@MAISTER_NS@@/);
  assert.deepEqual(snapshot(out), before);
});

test('no shipped file holds .building-, and the last printed line names the final folder, double-quoted as one token when it holds a space', () => {
  const root = variantRoot('opencode');
  const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const file of walk(root)) assert.equal(fs.readFileSync(file).includes('.building-'), false, file);

  const base = temp();
  const plain = path.join(base, 'plain');
  const plainRun = spawnSync(process.execPath, [BUILD, '--out', plain], { encoding: 'utf8' });
  assert.equal(plainRun.status, 0, plainRun.stderr);
  const plainLines = plainRun.stdout.trimEnd().split('\n');
  assert.equal(plainLines.at(-1), `Install: node ${plain.split(path.sep).join('/')}/install.mjs`);
  assert.doesNotMatch(plainRun.stdout, /\.building-/);

  const spaced = path.join(base, 'with space', 'opencode');
  const spacedRun = spawnSync(process.execPath, [BUILD, '--out', spaced], { encoding: 'utf8' });
  assert.equal(spacedRun.status, 0, spacedRun.stderr);
  assert.equal(spacedRun.stdout.trimEnd().split('\n').at(-1), `Install: node "${spaced.split(path.sep).join('/')}/install.mjs"`);
  const registry = json(spaced, 'registry.json');
  assert.ok(registry.skills.every(s => s.path.startsWith(`${spaced.split(path.sep).join('/')}/`)), 'registry paths hold the final folder');

  assert.equal(quoteRoot('/a/b', '/x.mjs'), '/a/b/x.mjs');
  assert.equal(quoteRoot('/a b/c', '/x.mjs'), '"/a b/c/x.mjs"');
  assert.equal(quoteRoot('C:\\a b\\c', '/x.mjs'), '"C:/a b/c/x.mjs"');

  // A second build over the first replaces it and leaves nothing beside it.
  const again = spawnSync(process.execPath, [BUILD, '--out', plain], { encoding: 'utf8' });
  assert.equal(again.status, 0, again.stderr);
  assert.deepEqual(fs.readdirSync(base).sort(), ['plain', 'with space']);
});

test('CRLF input is built correctly', () => {
  const source = sourceCopy();
  const platformDir = platformCopy();
  const crlf = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) crlf(full);
      else if (entry.name.endsWith('.md')) fs.writeFileSync(full, fs.readFileSync(full, 'utf8').replace(/\r?\n/g, '\r\n'));
    }
  };
  crlf(source);
  crlf(platformDir);
  assert.ok(read(source, 'agents/docs-operator.md').includes('\r\n'));
  assert.ok(read(platformDir, 'README.md').includes('\r\n'));
  const out = path.join(temp(), 'out');
  build({ source, platformDir, out });
  const check = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) check(full);
      else if (entry.name.endsWith('.md')) assert.equal(fs.readFileSync(full, 'utf8').includes('\r'), false, full);
    }
  };
  check(out);
  assert.match(read(out, 'agents/docs-operator.md'), /^---\nname: maister-docs-operator\n/);
  assert.match(read(out, 'skills/development/SKILL.md'), /^---\nname: maister-development\n/);
  const registry = json(out, 'registry.json');
  assert.equal(registry.agents.find(a => a.id === 'maister-docs-operator').description.includes('\r'), false);
  assert.deepEqual(registry.skills.filter(s => s.internal).length, 6);
});

test('a skills: preload naming no shipped skill stops the build', () => {
  const source = sourceCopy();
  const agent = path.join(source, 'agents/docs-operator.md');
  assert.match(fs.readFileSync(agent, 'utf8'), /\n  - docs-manager\n/);
  fs.writeFileSync(agent, fs.readFileSync(agent, 'utf8').replace('\n  - docs-manager\n', '\n  - no-such-skill\n'));
  const out = path.join(temp(), 'out');
  assert.throws(
    () => build({ source, out }),
    error => error instanceof BuildError && /agents\/docs-operator\.md preloads the skill no-such-skill/.test(error.message),
  );
  assert.equal(fs.existsSync(out), false);
  assert.deepEqual(fs.readdirSync(path.dirname(out)), []);
});

// ---------------------------------------------------------------------------
// The prose rewrites: tools, waiting, plan mode, the instructions file, the plugin
// root, the host variables, the reminder text, the engine flags, the install lines,
// the agents' models, the passages table and its line rows, the preview check, the
// init block and the research lines. Each anchored rewrite is checked by its text in
// the build, never by a line number, since the rewrites move lines.

const PLATFORM = path.join(ROOT, 'platforms/opencode');

/** A scratch copy of platforms/opencode a test may change (its passages table above all). */
function platformCopy() {
  const dir = path.join(temp(), 'platform');
  fs.cpSync(PLATFORM, dir, { recursive: true });
  return dir;
}

/** Every shipped markdown file of a build, as [relative path, text]. */
function shippedMarkdown(root) {
  const found = [];
  const visit = dir => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.name.endsWith('.md')) found.push([path.relative(root, full).split(path.sep).join('/'), fs.readFileSync(full, 'utf8')]);
    }
  };
  visit(root);
  return found;
}

/** The lines of every shipped markdown file matching `pattern`, as `file:line: text`. */
function linesMatching(root, pattern) {
  const hits = [];
  for (const [file, text] of shippedMarkdown(root)) {
    text.split('\n').forEach((line, i) => { if (pattern.test(line)) hits.push(`${file}:${i + 1}: ${line.slice(0, 160)}`); });
  }
  return hits;
}

/** A build of `source` with `platformDir` that must stop; returns the refusal's message. */
function refusal(source, platformDir = PLATFORM) {
  const out = path.join(temp(), 'out');
  let message = null;
  try {
    build({ source, platformDir, out });
  } catch (error) {
    assert.ok(error instanceof BuildError, String(error));
    message = error.message;
  }
  assert.notEqual(message, null, 'the build stopped');
  assert.equal(fs.existsSync(out), false, 'nothing was written');
  return message;
}

/** Change one file of a scratch source copy, asserting the text to change is there. */
function edit(source, file, from, to) {
  const full = path.join(source, file);
  const text = fs.readFileSync(full, 'utf8');
  assert.ok(text.includes(from), `${file} holds ${from}`);
  fs.writeFileSync(full, text.replace(from, to));
}

test('the tool, waiting, plan-mode and instructions-file rewrites hold, and the English words and Git Bash survive', () => {
  const root = variantRoot('opencode');
  for (const [pattern, what] of [
    [/AskUserQuestion/, 'AskUserQuestion'],
    [/\bSkill tool\b/, 'the Skill tool'],
    [/\bTask [Tt]ool\b/, 'the Task tool'],
    [/subagent_type/, 'subagent_type'],
    [/WebSearch|WebFetch/, 'a Claude Code web tool'],
    [/EnterPlanMode|ExitPlanMode/, 'a plan-mode tool'],
    [/run_in_background/, 'run_in_background'],
    [/CLAUDE\.md/, 'CLAUDE.md'],
    [/(?<!Git )\bBash\b/, 'a bare Bash'],
  ]) assert.deepEqual(linesMatching(root, pattern), [], `${what} survives`);

  assert.match(read(root, 'skills/workflow-engine/SKILL.md'), /Git Bash can lose a JSON escape/);
  assert.match(read(root, 'agents/bottleneck-analyzer.md'), /^\*\*NOT used\*\*: shell \(no runtime profiling/m);
  assert.match(read(root, 'agents/test-suite-runner.md'), /using the `shell` tool/);
  assert.match(read(root, 'agents/task-group-implementer.md'), /Edit\/Write\/shell tools/);
  assert.match(read(root, 'commands/reviews-code-risk.md'), /^ {2}agent: "maister-code-risk-review"$/m);
  assert.match(read(root, 'skills/codebase-analyzer/SKILL.md'), /`subagent` tool with `agent="explore"`/);
  assert.match(read(root, 'agents/information-gatherer.md'), /websearch, webfetch/);
  assert.match(read(root, 'skills/development/SKILL.md'), /`skill` tool/);

  // English "Explore" stays; the agent type's forms are lowercase.
  assert.match(read(root, 'skills/quick-dev/SKILL.md'), /Explore the relevant code/);
  const design = read(root, 'skills/workflow-engine/workflows/product-design.md');
  assert.match(design, /\*\*Explore silently\.\*\*/);
  assert.equal((design.match(/dispatch the agent the brief's `- explore:`\s+line names/g) ?? []).length, 2, 'both product-design sentences name the brief\'s - explore: line');
  assert.doesNotMatch(design, /`- Explore:`|`Explore`/);
  assert.match(read(root, 'skills/codebase-analyzer/SKILL.md'), /parallel explore subagents/);

  // Waiting: every background dispatch waits for its completion message.
  assert.match(read(root, 'skills/implementation-plan-executor/SKILL.md'), /<background-result kind="subagent">/);
  assert.match(read(root, 'skills/implementation-verifier/SKILL.md'), /<background-result kind="subagent">/);
  assert.match(read(root, 'agents/implementation-runner.md'), /every agent of the wave included, before reading its output/);
  assert.match(read(root, 'agents/verification-runner.md'), /<background-result kind="subagent">/);

  // Plan mode: drafted without editing, then approved through the question tool.
  assert.match(read(root, 'skills/quick-plan/SKILL.md'), /\*\*Plan without editing\*\*.*ask for approval with the `question` tool/);
  assert.match(read(root, 'skills/quick-bugfix/SKILL.md'), /Draft the fix plan without creating, editing or deleting any project file/);
  assert.match(read(root, 'skills/quick-bugfix/SKILL.md'), /^### Approval Gate: Mandatory Sections$/m);

  // The instructions file is AGENTS.md.
  assert.match(read(root, 'skills/docs-manager/SKILL.md'), /### 6\. Manage AGENTS\.md Integration/);
  assert.match(read(root, 'skills/standards-discover/references/docs-extractor-prompt.md'), /`AGENTS\.md`/);
});

test('the reference lines, the reminder text, the engine flags and the install lines are rewritten, and no agent keeps a model', async () => {
  const root = variantRoot('opencode');
  assert.match(read(root, 'skills/workflow-engine/references/gates.md'), /`MAISTER_SESSION_ID`/);
  const grammar = read(root, 'skills/workflow-engine/references/grammar.md');
  assert.match(grammar, /\| `user` \| `~\/\.claude\/skills\/<name>\/SKILL\.md`, then `~\/\.copilot\/skills\/<name>\/SKILL\.md`, then OpenCode's/);
  assert.match(read(root, 'skills/workflow-engine/references/writing-state.md'), /On `opencode` the mode is always `inline` at depth 1/);
  assert.deepEqual(linesMatching(root, /CLAUDE_[A-Z]/), [], 'no CLAUDE_* name survives in markdown');

  assert.deepEqual(linesMatching(root, /--host=claude|--picker=(rich|plain)\b/), []);
  assert.match(read(root, 'commands/work.md'), /--host=opencode` and dispatch the agent it names:/);
  assert.deepEqual(linesMatching(root, /`model` and `effort`|leaving out a field printed as `omit`/), []);
  assert.match(read(root, 'skills/workflow-engine/references/verbs.md'), /Each line reads `<agent>: agent <id>, model <m> — source: …`; dispatch the agent it names/);

  const engine = read(root, 'skills/workflow-engine/SKILL.md');
  assert.match(engine, /a terminal-driver run tells the user to install Node\.js 20 or newer/);
  assert.deepEqual(linesMatching(root, /(^|[\s`(])\/plugin\b/), [], 'no /plugin form survives');

  for (const file of fs.readdirSync(path.join(root, 'agents'))) {
    assert.doesNotMatch(read(root, `agents/${file}`), /^model:/m, file);
  }

  // The reminder scripts' copies: the text is rewritten and each `quoted` line takes the double-quote form.
  const rules = await import(`${pathToFileURL(path.join(root, 'hooks/skill-invocation-reminder.mjs')).href}?t=${Date.now()}`);
  const text = rules.sessionRules('/a b/maister');
  assert.match(text, /node "\/a b\/maister\/skills\/workflow-engine\/scripts\/workflow\.mjs" reference/);
  assert.match(text, /\/maister-\* command/);
  assert.match(text, /via the skill tool/);
  assert.match(text, /the question tool at every/);
  assert.match(text, /dispatching the agent id the engine prints/);
  assert.match(text, /permissions set to allow/);
  assert.doesNotMatch(text, /AskUserQuestion|Task tool|Skill tool|acceptEdits|bypassPermissions|model and effort|injected/);
  const compact = await import(`${pathToFileURL(path.join(root, 'hooks/post-compact-reminder.mjs')).href}?t=${Date.now()}`);
  const reminder = compact.compactReminder('/a b/maister');
  assert.match(reminder, /run node "\/a b\/maister\/skills\/workflow-engine\/scripts\/workflow\.mjs" resume-check/);
  assert.match(reminder, /the question tool at Phase Gates/);
  assert.doesNotMatch(reminder, /AskUserQuestion|'\/a b/);
  for (const file of ['hooks/skill-invocation-reminder.mjs', 'hooks/post-compact-reminder.mjs']) {
    assert.doesNotMatch(read(root, file), /'\\\\''/, `${file} keeps no single-quote form`);
  }

  // A reminder whose quoted line no longer reads as the rewrite expects stops the build.
  const source = sourceCopy();
  edit(source, 'hooks/post-compact-reminder.mjs', "`'${file.replace(/'/g, \"'\\\\''\")}'`", "`'${file.split(\"'\").join(\"'\\\\''\")}'`");
  assert.match(refusal(source), /hooks\/post-compact-reminder\.mjs/);
});

test('the fifteen rich picker passages in eight files each match a row; an unlisted passage, a gone row and a gone line-row anchor each stop the build', () => {
  const table = JSON.parse(fs.readFileSync(path.join(PLATFORM, 'passages.json'), 'utf8'));
  const counts = {};
  for (const row of table.picker) counts[row.file] = (counts[row.file] ?? 0) + 1;
  assert.equal(table.picker.length, 15);
  assert.deepEqual(Object.keys(counts).length, 8);
  assert.equal(counts['skills/workflow-engine/references/in-node-questions.md'], 5);
  assert.equal(counts['skills/workflow-engine/references/gates.md'], 4);
  for (const row of table.picker) assert.ok(row.action === 'keep' || (row.action === 'replace' && Array.isArray(row.text)), `${row.file} #${row.ordinal}`);

  const root = variantRoot('opencode');
  assert.deepEqual(linesMatching(root, /<!-- (\/?rich-picker|plain-picker|\/?claude-code|copilot)\b/), [], 'no passage marker survives');
  // Host passages: message sharing keeps Copilot's side, the question shape Claude Code's.
  assert.match(read(root, 'agents/implementation-runner.md'), /after the start returns:/);
  assert.doesNotMatch(read(root, 'agents/implementation-runner.md'), /in the same message as the start/);
  assert.match(read(root, 'skills/workflow-engine/SKILL.md'), /Calls where one needs the other's result never share a message/);
  const gates = read(root, 'skills/workflow-engine/references/gates.md');
  assert.match(gates, /overwrites `\.ask\.json` and retires the answer note/);
  assert.match(gates, /then run `ask again:` and ask what it prints/);

  // A rich passage the table does not list.
  let source = sourceCopy();
  fs.appendFileSync(path.join(source, 'skills/workflow-engine/workflows/performance.md'), '\n<!-- rich-picker -->\nA new passage.\n<!-- /rich-picker -->\n');
  assert.match(refusal(source), /skills\/workflow-engine\/workflows\/performance\.md.*passage 2.*not listed/s);

  // A row whose passage is gone.
  source = sourceCopy();
  edit(source, 'skills/standards-discover/SKILL.md', '<!-- rich-picker -->\n', '');
  edit(source, 'skills/standards-discover/SKILL.md', '<!-- /rich-picker -->\n', '');
  assert.match(refusal(source), /skills\/standards-discover\/SKILL\.md.*picker passage 1.*gone/s);

  // A line row whose anchor is gone.
  source = sourceCopy();
  edit(source, 'skills/product-design/references/interaction-patterns.md', 'Put it in the question, the options and the previews', 'Put it all in the question');
  assert.match(refusal(source), /interaction-patterns\.md.*anchor.*gone/s);
});

test('grammar.md\'s two built-in agent type lines keep the definition spellings and state the OpenCode dispatch names', () => {
  const lines = read(variantRoot('opencode'), 'skills/workflow-engine/references/grammar.md').split('\n');
  const delegates = lines.find(line => line.startsWith('| `delegates` |'));
  const unknown = lines.find(line => line.startsWith('| `subagents-unknown-agent:'));
  const sentence = 'On OpenCode, `Explore` dispatches as `explore`, and `general-purpose` and `Plan` dispatch as `general`.';
  for (const line of [delegates, unknown]) {
    assert.ok(line, 'the line ships');
    assert.match(line, /`Explore`, `general-purpose`/);
    assert.match(line, /`Plan`/);
    assert.ok(line.includes(sentence), line);
  }
  assert.match(delegates, /\(`claude`, `copilot`, `opencode`\)/);
});

test('workflow-author\'s preview command survives, and an unlisted preview line inside a kept passage stops the build', () => {
  const root = variantRoot('opencode');
  assert.match(read(root, 'skills/workflow-author/SKILL.md'), /`preview <name>` draws the resolved graph/);
  assert.match(read(root, 'skills/mockup-studio/SKILL.md'), /turn\.mjs finish --preview/);
  assert.match(read(root, 'skills/workflow-engine/references/in-node-questions.md'), /the question and the option descriptions carry what the\s+choice needs/);

  const source = sourceCopy();
  edit(source, 'skills/product-design/references/interaction-patterns.md',
    'It is the last option of every area, after up to three alternatives;',
    'Pass every preview whole. It is the last option of every area, after up to three alternatives;');
  assert.match(refusal(source), /interaction-patterns\.md.*preview/s);
});

test('the init block is replaced by init-subagents.yml, its explore line rewritten, and the research agents gain the no-web-search line', () => {
  const root = variantRoot('opencode');
  const init = read(root, 'skills/init/SKILL.md');
  const block = fs.readFileSync(path.join(PLATFORM, 'init-subagents.yml'), 'utf8');
  assert.ok(init.includes(`\`\`\`yaml\n${block}\`\`\``), 'the fenced block is the file whole');
  assert.match(block, /^ {4}explore: \{ tier: light \}/m);
  assert.match(block, /^ {2}# {2,}light: +\{ opencode: <provider>\/<model>\[#<variant>\] \}/m);
  assert.doesNotMatch(block, /\b(haiku|sonnet|opus|fable|gpt-|claude-)/, 'no model name');
  assert.match(block, /deep included/);
  assert.match(init, /^ {4}explore: \{ tier: standard, effort: high \}/m);
  assert.doesNotMatch(init, /Explore: \{/);
  for (const file of ['agents/information-gatherer.md', 'agents/research-planner.md']) {
    assert.match(read(root, file), /\*\*Without web search\.\*\* When the `websearch` tool is not available/, file);
  }

  // The init block's anchor gone stops the build.
  const source = sourceCopy();
  edit(source, 'skills/init/SKILL.md', '# subagents — which model and effort', '# subagents: which model and effort');
  assert.match(refusal(source), /skills\/init\/SKILL\.md.*subagents block/s);
});

test('the plugin root is written whole: double-quoted as one token when it holds whitespace, unquoted without, and bare where it is not a node argument', () => {
  const plain = variantRoot('opencode').split(path.sep).join('/');
  const risk = read(plain, 'commands/reviews-code-risk.md');
  assert.ok(risk.includes(`\`node ${plain}/skills/workflow-engine/scripts/workflow.mjs dispatch-model --agent=maister-code-risk-review --host=opencode\``), risk.slice(0, 400));
  assert.ok(read(plain, 'skills/run/SKILL.md').includes(`\n${plain}/skills/workflow-engine/scripts/workflow.mjs\` is`) || read(plain, 'skills/run/SKILL.md').includes(`\`${plain}/skills/workflow-engine/scripts/workflow.mjs\``));

  const spaced = path.join(temp(), 'with space', 'opencode');
  build({ out: spaced });
  const root = spaced.split(path.sep).join('/');
  assert.ok(read(spaced, 'commands/reviews-code-risk.md').includes(`\`node "${root}/skills/workflow-engine/scripts/workflow.mjs" dispatch-model --agent=maister-code-risk-review --host=opencode\``));
  // A fenced line is a command too.
  assert.ok(read(spaced, 'skills/workflow-engine/references/in-node-questions.md').includes(`node "${root}/skills/workflow-engine/scripts/workflow.mjs" area-brief --state=`));
  // A file path handed to an agent is written bare, spaces and all.
  assert.ok(read(spaced, 'skills/workflow-engine/workflows/research.md').includes(`\`${root}/skills/research/references/research-methodologies.md\``));
  assert.ok(read(spaced, 'skills/update-branch/SKILL.md').includes(`(\`${root}\`)`));
  assert.deepEqual(linesMatching(spaced, /CLAUDE_PLUGIN_ROOT/), [], 'no plugin-root variable survives');
  // `<plugin root>` placeholders stay for the session rules to resolve.
  assert.match(read(spaced, 'agents/verification-runner.md'), /<plugin root>\/skills\/workflow-engine\/references\/verbs\.md/);
});

test('a build into a folder whose path holds a space runs its rewritten commands under bash, PowerShell and cmd', () => {
  const spaced = path.join(temp(), 'with space', 'opencode');
  build({ out: spaced });
  const span = /`(node "[^`]+workflow\.mjs" dispatch-model --agent=maister-code-risk-review --host=opencode)`/.exec(read(spaced, 'commands/reviews-code-risk.md'));
  assert.ok(span, 'the command ships');
  const command = span[1];
  const project = temp('maister-oc-project-');
  const shells = {
    bash: () => [bashPath(), ['-c', command], {}],
    pwsh: () => ['pwsh', ['-NoProfile', '-NonInteractive', '-Command', command], {}],
    powershell: () => ['powershell', ['-NoProfile', '-NonInteractive', '-Command', command], {}],
    cmd: () => ['cmd.exe', ['/d', '/s', '/c', `"${command}"`], { windowsVerbatimArguments: true }],
  };
  let ran = 0;
  for (const [name, shape] of Object.entries(shells)) {
    const [binary, args, options] = shape();
    const probe = binary ? spawnSync(binary, name === 'cmd' ? ['/d', '/c', 'exit 0'] : name === 'bash' ? ['-c', 'exit 0'] : ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore' }) : { error: new Error('none') };
    if (probe.error || probe.status !== 0) {
      process.stdout.write(`# skipped: ${name} is not on this machine\n`);
      continue;
    }
    const result = spawnSync(binary, args, { ...options, cwd: project, encoding: 'utf8' });
    assert.equal(result.status, 0, `${name}: ${result.stderr}`);
    assert.match(result.stdout, /agent maister-code-risk-review/, name);
    ran += 1;
  }
  assert.ok(ran >= 1, 'at least one shell ran the command');
});

test('the write-state and dispatch-model rows of verbs.md name all three hosts, and no pair leaves opencode out', () => {
  const verbs = read(variantRoot('opencode'), 'skills/workflow-engine/references/verbs.md');
  for (const verb of ['write-state', 'dispatch-model']) {
    const row = verbs.split('\n').find(line => line.startsWith(`| \`${verb}\` |`));
    assert.ok(row, `the ${verb} row ships`);
    assert.match(row, /`--host` \(`claude`, `copilot` or `opencode`/, verb);
  }
  assert.doesNotMatch(verbs, /`claude`(?:,| or| and) `copilot`(?!(?:,| or| and) `opencode`)/);
});

test('the built engine prints the row for state-opencode-copy-clash, and the table counts it', () => {
  const root = variantRoot('opencode');
  const at = 'references/writing-state.md § When a write is refused § state-opencode-copy-clash';
  const result = spawnSync(process.execPath, [path.join(root, 'skills/workflow-engine/scripts/workflow.mjs'), 'reference', `--at=${at}`], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const row = result.stdout.split('\n').find(line => line.startsWith('| `state-opencode-copy-clash` |'));
  assert.ok(row, result.stdout);
  assert.match(row, /freeze on OpenCode/);
  assert.match(row, /another source/);
  assert.match(row, /names both models and where each is set/);
  assert.match(row, /Nothing was written/);
  assert.match(row, /give the person the message/);
  assert.match(row, /finish that run/);
  assert.match(row, /Never edit the configuration yourself/);
  assert.match(read(root, 'skills/workflow-engine/references/writing-state.md'), /forty-six, each with its response below/);
});

test('the built compaction reminder prints the engine\'s path under the root as given, a network share included', async () => {
  const file = path.join(variantRoot('opencode'), 'hooks/post-compact-reminder.mjs');
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /join\(pluginRoot/, 'no join, which would normalise the root');
  const { compactReminder } = await import(pathToFileURL(file).href);
  for (const root of ['//srv/share/maister', '/opt/maister', 'C:/tools/maister']) {
    const engine = `${root}/skills/workflow-engine/scripts/workflow.mjs`;
    const printed = [...compactReminder(root).matchAll(/\bnode (\S+) (resume-check|reference)\b/g)].map(([, script, verb]) => [verb, script]);
    assert.deepEqual(printed, [['resume-check', engine], ['reference', engine]], root);
  }
});

test('the built plugin hands the compaction reminder the root written with forward slashes', () => {
  // No behaviour shows it where the separator is `/`, so the built text does.
  const jobs = read(variantRoot('opencode'), 'jobs.mjs');
  assert.ok(jobs.includes('compactReminder(rootShown)'), 'the shown root');
  assert.doesNotMatch(jobs, /compactReminder\(root\)/);
});
