// Tests of the AI-scan bridge with a fake `claude` in place of the real one.
// Run: node --test docs/security-audit/tools/tests/bridge.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BridgeStop, buildClaudeArgs, createState, processExchangeOnce, SKILLSPECTOR_SYSTEM_PROMPT,
} from '../bridge/bridge.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '../../../..');
const standIn = path.resolve(here, '../bridge/claude-stand-in.mjs');
const scratchRoot = path.join(repoRoot, '.maister', 'scratch');

const BUILTINS = {
  plugins: [{ name: 'cc-plugin-x', path: 'builtin', source: 'cc-plugin-x@builtin' }],
  agents: ['claude'],
};

// The exact print-mode call SkillSpector 2.14.0 builds for claude (providers/_agent_cli.py).
const SKILLSPECTOR_ARGS = [
  '-p', '--output-format', 'text', '--model', 'claude-sonnet-4-6', '--allowed-tools', '',
  '--permission-mode', 'dontAsk', '--strict-mcp-config', '--setting-sources=',
  '--disable-slash-commands', '--tools', '', '--system-prompt', SKILLSPECTOR_SYSTEM_PROMPT,
  '--no-session-persistence',
];

// A fake `claude`: reads its behaviour from fake-config.json beside it (the bridge passes no
// environment of its own), logs each call, and prints a stream-json session.
const FAKE = `#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
const dir = path.dirname(new URL(import.meta.url).pathname);
const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'fake-config.json'), 'utf8'));
const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const stdin = Buffer.concat(chunks).toString('utf8');
fs.appendFileSync(path.join(dir, 'fake-calls.jsonl'), JSON.stringify({
  argv: process.argv.slice(2), cwd: process.cwd(), cwdEntries: fs.readdirSync(process.cwd()),
  envNames: Object.keys(process.env).sort(), stdin }) + '\\n');
if (cfg.plantLink) fs.symlinkSync(cfg.plantLink.target, cfg.plantLink.at);
const init = { type: 'system', subtype: 'init', tools: cfg.tools ?? [], mcp_servers: [], skills: [],
  slash_commands: [], plugins: cfg.plugins, agents: cfg.agents, model: 'fake-model',
  permissionMode: 'dontAsk', additional_directories: [], claude_code_version: '9.9.9' };
const out = [init];
if (cfg.hookEvent) out.push({ type: 'system', subtype: 'hook_started', hook_name: 'x' });
out.push({ type: 'assistant', message: { content: [{ type: 'text', text: cfg.reply }] } });
out.push({ type: 'result', subtype: 'success', is_error: false, result: cfg.reply, permission_denials: [] });
process.stdout.write(out.map((o) => JSON.stringify(o)).join('\\n') + '\\n');
`;

function sandbox(fakeCfg = {}) {
  fs.mkdirSync(scratchRoot, { recursive: true });
  const root = fs.mkdtempSync(path.join(scratchRoot, 'bridge-test-'));
  const exchange = path.join(root, 'exchange');
  const work = path.join(root, 'work');
  const fakeDir = path.join(root, 'fake');
  for (const d of [exchange, work, fakeDir]) fs.mkdirSync(d);
  const claudeBin = path.join(fakeDir, 'claude');
  fs.writeFileSync(claudeBin, FAKE, { mode: 0o755 });
  fs.writeFileSync(path.join(fakeDir, 'fake-config.json'), JSON.stringify({
    reply: 'FAKE-REPLY', plugins: BUILTINS.plugins, agents: BUILTINS.agents, ...fakeCfg }));
  const cfg = {
    exchange, work, claudeBin, log: path.join(root, 'calls.jsonl'), maxCalls: 10,
    maxRequestBytes: 2_500_000, maxPromptBytes: 1_000_000, models: ['claude-sonnet-4-6'],
    defaultModel: 'claude-sonnet-4-6', timeoutMs: 20_000, builtins: BUILTINS,
  };
  const calls = () => {
    const f = path.join(fakeDir, 'fake-calls.jsonl');
    return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [];
  };
  return { root, exchange, work, cfg, calls, done: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function runStandIn(args, { exchange, stdin = '', timeoutMs = 15_000 }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [standIn, ...args], {
      env: { PATH: process.env.PATH, CLAUDE_STAND_IN_EXCHANGE: exchange, CLAUDE_STAND_IN_TIMEOUT_MS: String(timeoutMs) },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    child.on('close', (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

function writeRequest(exchange, id, request) {
  fs.writeFileSync(path.join(exchange, `req-${id}.json`), JSON.stringify(request));
}

const ID1 = 'a'.repeat(32);
const ID2 = 'b'.repeat(32);
const settings = { model: 'claude-sonnet-4-6', output_format: 'text', system_prompt: SKILLSPECTOR_SYSTEM_PROMPT };

test('an extra or unknown argument is refused, and only the bridge-built call reaches claude', async (t) => {
  const s = sandbox();
  t.after(s.done);

  // The stand-in answers the auth probe itself, and refuses an extra argument.
  const auth = await runStandIn(['--setting-sources=', 'auth', 'status'], { exchange: s.exchange });
  assert.equal(auth.code, 0);
  assert.equal(JSON.parse(auth.stdout).loggedIn, true);
  const extra = await runStandIn([...SKILLSPECTOR_ARGS, '--add-dir', '/'], { exchange: s.exchange, stdin: 'x' });
  assert.notEqual(extra.code, 0);
  assert.match(extra.stderr, /refused/);
  assert.deepEqual(fs.readdirSync(s.exchange), [], 'a refused call writes no request');

  // The exact SkillSpector form passes, round trip through the bridge.
  const pending = runStandIn(SKILLSPECTOR_ARGS, { exchange: s.exchange, stdin: 'Analyse this sample.' });
  const state = createState();
  for (let i = 0; i < 100 && state.calls === 0; i += 1) {
    await processExchangeOnce(s.cfg, state);
    await new Promise((r) => setTimeout(r, 50));
  }
  const done = await pending;
  assert.equal(done.code, 0, done.stderr);
  assert.equal(done.stdout, 'FAKE-REPLY');
  const [call] = s.calls();
  assert.deepEqual(call.argv, buildClaudeArgs('claude-sonnet-4-6'), 'claude gets the bridge-built argv only');
  assert.equal(call.stdin, 'Analyse this sample.');
  assert.deepEqual(call.cwdEntries, [], 'claude runs from an empty folder');
  assert.ok(!call.envNames.includes('CLAUDE_STAND_IN_EXCHANGE'), 'no caller environment passes through');

  // A request carrying an unknown setting is refused before claude is started.
  writeRequest(s.exchange, ID2, { id: ID2, prompt: 'x', settings: { ...settings, add_dir: '/' } });
  await assert.rejects(processExchangeOnce(s.cfg, state), (e) => e instanceof BridgeStop && /add_dir/.test(e.message));
  assert.equal(s.calls().length, 1);
});

test('a symbolic link in the exchange folder is refused on read and on write', async (t) => {
  const s = sandbox();
  t.after(s.done);
  const victim = path.join(s.root, 'host-file.txt');
  fs.writeFileSync(victim, 'HOST-SECRET');

  // On read: a request that is a link to a host file.
  fs.symlinkSync(victim, path.join(s.exchange, `req-${ID1}.json`));
  await assert.rejects(processExchangeOnce(s.cfg, createState()), (e) => e instanceof BridgeStop && /link/.test(e.message));
  assert.equal(s.calls().length, 0);
  fs.unlinkSync(path.join(s.exchange, `req-${ID1}.json`));

  // On write: a link planted at the response path while claude runs.
  const at = path.join(s.exchange, `res-${ID1}.json`);
  fs.writeFileSync(path.join(s.root, 'fake', 'fake-config.json'), JSON.stringify({
    reply: 'FAKE-REPLY', plugins: BUILTINS.plugins, agents: BUILTINS.agents, plantLink: { target: victim, at } }));
  writeRequest(s.exchange, ID1, { id: ID1, prompt: 'x', settings });
  await assert.rejects(processExchangeOnce(s.cfg, createState()), (e) => e instanceof BridgeStop && /link|exists/.test(e.message));
  assert.equal(fs.readFileSync(victim, 'utf8'), 'HOST-SECRET', 'the host file behind the link is untouched');

  // The stand-in refuses an exchange folder that is itself a link.
  const linkTarget = path.join(s.root, 'link-target');
  fs.mkdirSync(linkTarget);
  const linkDir = path.join(s.root, 'exchange-link');
  fs.symlinkSync(linkTarget, linkDir);
  const r = await runStandIn(SKILLSPECTOR_ARGS, { exchange: linkDir, stdin: 'x', timeoutMs: 1000 });
  assert.notEqual(r.code, 0);
  assert.deepEqual(fs.readdirSync(linkTarget), [], 'nothing is written through the link');
});

test('a non-empty tool list, a hook event or a non-built-in plugin stops the bridge', async (t) => {
  for (const [name, fakeCfg, pattern] of [
    ['tools', { tools: ['Bash'] }, /tool/],
    ['hook', { hookEvent: true }, /hook/],
    ['plugin', { plugins: [...BUILTINS.plugins, { name: 'maister', path: '/x', source: 'maister@x' }] }, /plugin/],
  ]) {
    const s = sandbox(fakeCfg);
    t.after(s.done);
    writeRequest(s.exchange, ID1, { id: ID1, prompt: 'x', settings });
    await assert.rejects(processExchangeOnce(s.cfg, createState()), (e) => e instanceof BridgeStop && pattern.test(e.message), name);
    const res = JSON.parse(fs.readFileSync(path.join(s.exchange, `res-${ID1}.json`), 'utf8'));
    assert.equal(res.ok, false, `${name}: the model text is not delivered`);
    assert.ok(!JSON.stringify(res).includes('FAKE-REPLY'), name);
    const log = fs.readFileSync(s.cfg.log, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(log.at(-1).outcome, 'stopped', name);
  }
});

test('an oversize request or an exceeded call count stops it', async (t) => {
  const s = sandbox();
  t.after(s.done);

  // The stand-in refuses an oversize prompt without writing a request.
  const big = await runStandIn(SKILLSPECTOR_ARGS, { exchange: s.exchange, stdin: 'x'.repeat(1_000_001) });
  assert.notEqual(big.code, 0);
  assert.deepEqual(fs.readdirSync(s.exchange), []);

  // The bridge refuses an oversize prompt in a request.
  writeRequest(s.exchange, ID1, { id: ID1, prompt: 'x'.repeat(1_000_001), settings });
  await assert.rejects(processExchangeOnce(s.cfg, createState()), (e) => e instanceof BridgeStop && /size|large/.test(e.message));
  assert.equal(s.calls().length, 0);
  assert.ok(!fs.existsSync(path.join(s.exchange, `req-${ID1}.json`)), 'a read request is removed');
  fs.unlinkSync(path.join(s.exchange, `res-${ID1}.json`));

  // The bridge stops at the call cap.
  const state = createState();
  const cfg = { ...s.cfg, maxCalls: 1 };
  writeRequest(s.exchange, ID1, { id: ID1, prompt: 'one', settings });
  await processExchangeOnce(cfg, state);
  writeRequest(s.exchange, ID2, { id: ID2, prompt: 'two', settings });
  await assert.rejects(processExchangeOnce(cfg, state), (e) => e instanceof BridgeStop && /call count/.test(e.message));
  assert.equal(s.calls().length, 1);
});
