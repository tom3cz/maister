// Tests of the host probe (tools/probes/host-probe.mjs): the gate on the session
// start record and the command line the probe starts Claude Code with. A fake
// `claude` stands in for the real one, so no test reaches a model.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildArgs, assertSafeArgs, checkInit, runSession, STAND_IN } from '../probes/host-probe.mjs';

/** The repository's git-ignored scratch folder, never the system temp directory. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
function scratchFor(what) {
  const dir = join(ROOT, '.maister', 'scratch', what);
  mkdirSync(dir, { recursive: true });
  return dir;
}

const BUILTIN = { name: 'cc-plugin-easel', path: 'builtin', source: 'cc-plugin-easel@builtin' };
const STAND = { name: STAND_IN, path: '/x/stand-in-plugin', source: `${STAND_IN}@inline` };
const OTHER = { name: 'maister', path: '/x/cache/maister/3.1.0', source: 'maister@maister-plugins' };
const init = (plugins) => ({ type: 'system', subtype: 'init', plugins, claude_code_version: '9.9.9' });

/**
 * A fake `claude` (an ES module, as the repository's package.json makes it) that records its
 * arguments, prints a start record with the given plugins (and a second one when `again` is
 * given, as a print-mode session does when a background agent finishes), then lingers.
 */
function fakeClaude(dir, plugins, again) {
  const bin = join(dir, 'claude');
  const argsFile = join(dir, 'args.json');
  writeFileSync(bin, `#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify(process.argv.slice(2)));
process.stdout.write(JSON.stringify(${JSON.stringify(init(plugins))}) + '\\n');
${again ? `process.stdout.write(JSON.stringify(${JSON.stringify(init(again))}) + '\\n');` : ''}
setTimeout(() => {
  process.stdout.write(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: 'late' }] } }) + '\\n');
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'success', result: 'late' }) + '\\n');
}, 3000);
`);
  chmodSync(bin, 0o755);
  return { bin, argsFile };
}

test('the probe stops when the session start record shows any plugin but the stand-in', async () => {
  assert.equal(checkInit(init([BUILTIN, STAND])).ok, true);
  const extra = checkInit(init([BUILTIN, STAND, OTHER]));
  assert.equal(extra.ok, false);
  assert.match(extra.reason, /maister@maister-plugins/);
  assert.equal(checkInit(init([BUILTIN])).ok, false, 'a record without the stand-in stops too');
  assert.equal(checkInit({ type: 'system', subtype: 'init' }).ok, false, 'a record with no plugin list stops too');
  assert.deepEqual(checkInit(init([BUILTIN, STAND])).builtins, [BUILTIN], 'built-in entries are kept word for word');

  const dir = mkdtempSync(join(scratchFor('host-probe-test'), 'gate-'));
  const { bin } = fakeClaude(dir, [BUILTIN, STAND, OTHER]);
  const started = Date.now();
  const run = await runSession({ claudeBin: bin, cwd: dir, pluginDir: dir, prompt: 'hello', env: { PATH: process.env.PATH }, timeoutMs: 20000 });
  assert.equal(run.stopped, true);
  assert.match(run.reason, /maister@maister-plugins/);
  assert.equal(run.records.length, 1, 'nothing after the start record is taken');
  assert.ok(Date.now() - started < 2500, 'the child is stopped at once, not waited for');

  const later = mkdtempSync(join(scratchFor('host-probe-test'), 'later-'));
  const again = await runSession({ claudeBin: fakeClaude(later, [BUILTIN, STAND], [BUILTIN, STAND, OTHER]).bin, cwd: later, pluginDir: later, prompt: 'hello', env: { PATH: process.env.PATH }, timeoutMs: 20000 });
  assert.equal(again.stopped, true, 'a later start record is gated too');
  assert.match(again.reason, /maister@maister-plugins/);
  assert.equal(again.records.length, 2);
});

test('the command line carries the isolation flags and no permission bypass', async () => {
  const args = buildArgs({ pluginDir: '/p/stand-in-plugin' });
  for (const flag of ['-p', '--setting-sources=project', '--strict-mcp-config', '--no-session-persistence']) {
    assert.ok(args.includes(flag), `missing ${flag}`);
  }
  assert.equal(args[args.indexOf('--plugin-dir') + 1], '/p/stand-in-plugin');
  assert.ok(!args.some((a) => /dangerously|bypass/i.test(a)), 'no bypass flag');
  assert.ok(!args.includes('--permission-mode'), 'the default permission mode is kept');
  assert.equal(args.filter((a) => a === '--plugin-dir').length, 1, 'one plugin only');

  assert.throws(() => assertSafeArgs([...args, '--dangerously-skip-permissions']), /bypass/);
  assert.throws(() => assertSafeArgs([...args, '--permission-mode', 'bypassPermissions']), /permission mode/);
  assert.throws(() => assertSafeArgs(args.filter((a) => a !== '--strict-mcp-config')), /--strict-mcp-config/);
  assert.throws(() => assertSafeArgs([...args, '--plugin-dir', '/other']), /one --plugin-dir/);
  assert.throws(() => buildArgs({ pluginDir: '/p', extraArgs: ['--allow-dangerously-skip-permissions'] }), /bypass/);

  const dir = mkdtempSync(join(scratchFor('host-probe-test'), 'args-'));
  const { bin, argsFile } = fakeClaude(dir, [BUILTIN, STAND]);
  const run = await runSession({ claudeBin: bin, cwd: dir, pluginDir: '/p/stand-in-plugin', prompt: 'hello', env: { PATH: process.env.PATH }, timeoutMs: 20000 });
  assert.equal(run.stopped, false);
  assert.deepEqual(JSON.parse(readFileSync(argsFile, 'utf8')), args, 'the child got exactly the checked arguments, prompt not among them');
});
