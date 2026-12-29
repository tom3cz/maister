import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ROOT, run, variantRoot } from '../helpers.mjs';

// The OpenCode lint runs as `make validate` runs it: a child process, its
// findings on stdout. Each construct is planted in a copy of the fresh build,
// so a test sees exactly the FAIL lines it provokes.

const LINT = path.join(ROOT, 'tests/opencode-lint.mjs');

const lint = variant => run(LINT, [`--variant=${variant}`], undefined, {}, ROOT);
const failLines = result => result.stdout.split(/\r?\n/).filter(Boolean);

/** A copy of the OpenCode build with `edit(root)` applied. */
function copy(t, edit = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maister-oc-lint-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'opencode');
  fs.cpSync(variantRoot('opencode'), out, { recursive: true });
  edit(out);
  return out;
}
const append = (file, text) => root => fs.appendFileSync(path.join(root, file), text);

/** Plant `edit` and expect exactly the findings whose text matches `pattern`. */
function expectFail(t, edit, pattern) {
  const result = lint(copy(t, edit));
  assert.equal(result.code, 1, result.stdout + result.stderr);
  assert.ok(failLines(result).some(l => pattern.test(l)), `no finding matches ${pattern}:\n${result.stdout}`);
}

test('opencode-lint: a fresh build passes, keeping what the build keeps on purpose', t => {
  const result = lint(copy(t));
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.stdout, '');
  // English "Explore", the two grammar rows and the engine's own kept names pass.
  const out = copy(t, root => {
    fs.appendFileSync(path.join(root, 'skills/init/SKILL.md'), '\nExplore the project first, then explore agents.\n');
    fs.appendFileSync(path.join(root, 'skills/workflow-engine/scripts/lib/graph.mjs'), "\n// Task tool, general-purpose, --picker=rich, rich-picker\n");
  });
  const kept = lint(out);
  assert.equal(kept.code, 0, kept.stdout);
});

test('opencode-lint: a Claude tool name, the Explore agent type, a bare Bash, general-purpose or a Plan agent in shipped markdown fails', t => {
  expectFail(t, append('skills/init/SKILL.md', '\nAsk with AskUserQuestion, then use the Task tool.\n'), /AskUserQuestion/);
  expectFail(t, append('skills/init/SKILL.md', '\nDispatch the `Explore` agent.\n'), /Explore agent type/);
  expectFail(t, append('skills/init/SKILL.md', '\nDispatch the Explore agent.\n'), /Explore agent type/);
  expectFail(t, append('skills/init/SKILL.md', '\nRun it with Bash.\n'), /Bash tool/);
  expectFail(t, append('agents/docs-operator.md', '\nUse a general-purpose agent or the `Plan` agent.\n'), /general-purpose/);
});

test('opencode-lint: a maister: form, a model: line, a Claude variable or another SHIPPED_HOST fails', t => {
  expectFail(t, root => {
    const file = path.join(root, 'registry.json');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('"id": "maister-', '"id": "maister:'));
  }, /registry\.json.*maister:<name>/);
  expectFail(t, root => {
    const file = path.join(root, 'agents/docs-operator.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^description:/m, 'model: inherit\ndescription:'));
  }, /agents\/docs-operator\.md:1: a model: line/);
  expectFail(t, append('skills/init/SKILL.md', '\nRun ${CLAUDE_PLUGIN_ROOT}/x.\n'), /Claude Code environment variable/);
  expectFail(t, append('lib/other.mjs', "export const SHIPPED_HOST = 'claude';\n"), /SHIPPED_HOST is 'claude'/);
  expectFail(t, append('skills/init/SKILL.md', '\nSee /maister-no-such-command.\n'), /names nothing registered/);
});

test('opencode-lint: child_process in the jobs or the plugin, a foreign import and a missing package export fail', t => {
  expectFail(t, append('jobs.mjs', "\nimport { execSync } from 'node:child_process';\n"), /jobs\.mjs.*child_process/);
  expectFail(t, root => {
    const file = path.join(root, 'plugin.mjs');
    fs.writeFileSync(file, `import fs from 'node:fs';\n${fs.readFileSync(file, 'utf8')}`);
  }, /plugin\.mjs imports node:fs/);
  expectFail(t, root => fs.writeFileSync(path.join(root, 'package.json'), '{"name":"maister","exports":{}}'), /does not export "\.\/server"/);
  expectFail(t, root => fs.rmSync(path.join(root, 'package.json')), /no package\.json/);
});

test('opencode-lint: a picker flag, a host marker, a shipped hooks.json or shell script fails', t => {
  expectFail(t, append('skills/init/SKILL.md', '\nRun with --picker=rich.\n'), /a --picker flag/);
  expectFail(t, append('skills/init/SKILL.md', '\n<!-- claude-code -->\n'), /a picker or host marker/);
  expectFail(t, root => fs.writeFileSync(path.join(root, 'hooks/hooks.json'), '{}'), /hooks\/hooks\.json/);
  expectFail(t, root => fs.writeFileSync(path.join(root, 'hooks/x.sh'), '#!/bin/sh\n'), /shell script/);
});

test('opencode-lint: a missing agent sentence, a docs/ citation and a grammar row out of place fail', t => {
  expectFail(t, root => {
    const file = path.join(root, 'agents/docs-operator.md');
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8').split('\n').filter(l => !l.startsWith('**You are a dispatched agent')).join('\n'));
  }, /agents\/docs-operator\.md:1: the agent lacks the containment sentence/);
  expectFail(t, append('skills/init/SKILL.md', '\nSee docs/opencode.md for more.\n'), /citation of this repository's docs\//);
  const row = '| `delegates` | The built-in `Explore`, `general-purpose` and `Plan`. |';
  expectFail(t, append('skills/init/SKILL.md', `\n${row}\n`), /skills\/init\/SKILL\.md.*general-purpose/);
  const inGrammar = lint(copy(t, append('skills/workflow-engine/references/grammar.md', `\n${row}\n`)));
  assert.equal(inGrammar.code, 0, inGrammar.stdout);
});
