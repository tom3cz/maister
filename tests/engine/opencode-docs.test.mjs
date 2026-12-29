import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import { ROOT, variantRoot } from '../helpers.mjs';

// The OpenCode guide against the OpenCode build: every command the build
// generates is named, every section the guide owes the reader is there, and the
// change list says which hook scripts the build does not carry over.

/** The guide as text with LF line endings, whatever the checkout holds: a Windows checkout holds markdown with CRLF. */
const GUIDE = fs.readFileSync(path.join(ROOT, 'docs/opencode.md'), 'utf8').replace(/\r\n/g, '\n');

/** The text of the guide's section whose heading reads `title`, up to the next heading of its level or above. */
function section(title) {
  const lines = GUIDE.split('\n');
  const start = lines.findIndex(line => /^#{1,3} /.test(line) && line.replace(/^#+ /, '') === title);
  assert.notEqual(start, -1, `the guide has no section titled "${title}"`);
  const level = /^#+/.exec(lines[start])[0].length;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex(line => new RegExp(`^#{1,${level}} `).test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n');
}

test('the guide lists every command the build generates, 16 generated and 5 source', () => {
  const commands = fs.readdirSync(path.join(variantRoot('opencode'), 'commands'))
    .filter(file => file.endsWith('.md'))
    .map(file => file.replace(/\.md$/, ''));
  assert.equal(commands.length, 21, 'the build ships 16 generated commands and 5 source commands');
  const table = section('Every command');
  for (const name of commands) {
    assert.ok(table.includes(`\`/maister-${name}\``) || new RegExp(`\`/maister-[^\`]*\`.*\\b${name}\\b`).test(table), `the guide's command list does not name /maister-${name}`);
  }
});

test('the guide holds each section requirement 16 names and names 2.5.1 as the version checked', () => {
  for (const title of [
    'Requirements', 'Build', 'Install', 'Updating', 'Removing', 'First run', 'Running workflows', 'Every command',
    'Answering questions', 'Models', 'The destructive-command guard', 'Research without web search',
    'Troubleshooting', 'Change list',
  ]) {
    assert.ok(section(title).trim().length > 0, `the section "${title}" is empty`);
  }
  assert.match(section('Requirements'), /2\.5\.1/);
  assert.match(section('Requirements'), /Node\.js 20/);
  assert.match(section('Models'), /Qwen/);
  assert.match(section('Models'), /agent\.explore\.model/);
});

test('the change list names the two hook scripts the build does not carry over', () => {
  const list = section('Change list');
  assert.match(list, /`display\.mjs`/);
  assert.match(list, /`edition-check\.mjs`/);
  assert.match(list, /not carried over/i);
  for (const part of ['Build rewrites', 'Registration', 'Plugin jobs', 'Engine host sites', 'Path quoting', 'Dropped files']) {
    assert.ok(section(part).trim().length > 0, `the change list has no part "${part}"`);
  }
});

const flat = text => text.replace(/\s+/g, ' ');

/** The guide's paragraph opening with the bold `title`, its whitespace collapsed. */
function paragraph(title) {
  const found = GUIDE.split(/\n{2,}/).find(each => flat(each).startsWith(`**${title}.**`));
  assert.ok(found, `the guide has no paragraph "${title}"`);
  return flat(found);
}

test('both passages on hidden copies give the refresh rule, and an unlisted model is not said to have no copy', () => {
  const rule = /when a session starts, and after an engine call when `\.maister\/config\.yml` or a run's state changed/;
  assert.match(paragraph('How the choice reaches the agent'), rule);
  const missing = paragraph('A hidden copy is missing after a configuration edit');
  assert.match(missing, rule);
  assert.match(missing, /overlay.*next run's start or the next session/);
  assert.match(missing, /After you edit a handed-in ladder file, start a new session/);
  assert.match(missing, /the freeze of a run warns/);
  assert.doesNotMatch(flat(GUIDE), /does not list has no copy|after any engine call|refreshed on any engine call/);
});

test('the paragraph on two clashing models splits a warning from a refusal, and no configuration naming both is said to be refused', () => {
  const clash = paragraph('Two models, one slug');
  assert.match(clash, /warning that names both models.*whole `subagents` block is ignored.*session's model/);
  assert.match(clash, /ladder is ignored and the project's own settings apply/);
  assert.match(clash, /refused.*overlay or profile this run does not use.*handed-in ladder.*run that is not finished/);
  assert.match(clash, /refused when the project's settings name one of its two models/);
  assert.doesNotMatch(flat(GUIDE), /configuration that names both is refused/);
});

test('the change list names the host lists, the refusal row and the reminder\'s path, and a held command id is covered', () => {
  const rewrites = flat(section('Build rewrites'));
  assert.match(rewrites, /`--host` lists/);
  assert.match(rewrites, /`state-opencode-copy-clash`/);
  assert.match(rewrites, /compaction reminder.*forward slashes on every system/);
  assert.match(flat(section('Project agents and skills')), /`maister-<name>\.md` file directly inside `command\/` or `commands\/`/);
  assert.match(flat(section('Registration')), /holds the id of a skill, agent or command/);
});

test('the configuration reference says what Claude Code and Copilot do with a provider/model pin', () => {
  const text = fs.readFileSync(path.join(ROOT, 'docs/configuration.md'), 'utf8');
  const start = text.indexOf('- **`agents`**');
  const entry = flat(text.slice(start, text.indexOf('- **`workflows`**', start)));
  assert.match(entry, /`provider\/model` is used on OpenCode alone/);
  assert.match(entry, /Claude Code and Copilot pass over it without a warning, and the next entry or default answers/);
});
