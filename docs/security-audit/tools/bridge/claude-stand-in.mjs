#!/usr/bin/env node
// Stand-in installed as `claude` inside the SkillSpector container (no network, no login, no home).
// It answers SkillSpector's `auth status` probe itself, accepts only the print-mode call
// SkillSpector 2.14.0 builds (src/skillspector/providers/_agent_cli.py, _build_claude_argv),
// writes the prompt and the checked settings to the exchange folder and waits for the host
// bridge's answer. Anything else is refused. Zero dependencies.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const EXCHANGE = process.env.CLAUDE_STAND_IN_EXCHANGE || '/exchange';
const TIMEOUT_MS = Number(process.env.CLAUDE_STAND_IN_TIMEOUT_MS || 290_000);
const MAX_PROMPT_BYTES = 1_000_000; // SkillSpector's MAX_INPUT_BYTES
const MAX_RESPONSE_BYTES = 10_000_000; // SkillSpector's MAX_OUTPUT_BYTES
const POLL_MS = 200;
const { O_WRONLY, O_RDONLY, O_CREAT, O_EXCL, O_NOFOLLOW, O_NONBLOCK } = fs.constants;

// The fixed logged-in reply to `claude --setting-sources= auth status` (parsed for `loggedIn`).
const AUTH_REPLY = JSON.stringify({ loggedIn: true, authMethod: 'stand-in' });

function refuse(reason, code = 2) {
  process.stderr.write(`claude stand-in: refused: ${reason}\n`);
  process.exit(code);
}

// Flags with a fixed value, flags with a checked value, and bare flags SkillSpector passes.
const FIXED = new Map([
  ['--output-format', 'text'],
  ['--allowed-tools', ''],
  ['--permission-mode', 'dontAsk'],
  ['--tools', ''],
]);
const VALUED = new Set(['--model', '--system-prompt']);
const BARE = new Set(['-p', '--strict-mcp-config', '--setting-sources=', '--disable-slash-commands', '--no-session-persistence']);
const REQUIRED = ['-p', '--output-format', '--system-prompt'];
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,99}$/;

function parsePrintArgs(argv) {
  const seen = new Set();
  const settings = { output_format: 'text' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (seen.has(a)) throw new Error(`argument repeated: ${a}`);
    seen.add(a);
    if (BARE.has(a)) continue;
    if (FIXED.has(a) || VALUED.has(a)) {
      if (i + 1 >= argv.length) throw new Error(`argument without value: ${a}`);
      const v = argv[(i += 1)];
      if (FIXED.has(a) && v !== FIXED.get(a)) throw new Error(`unexpected value for ${a}`);
      if (a === '--model') {
        if (!MODEL_RE.test(v)) throw new Error('model label not allowed');
        settings.model = v;
      }
      if (a === '--system-prompt') settings.system_prompt = v;
      continue;
    }
    throw new Error(`unknown argument: ${JSON.stringify(a.slice(0, 80))}`);
  }
  for (const r of REQUIRED) if (!seen.has(r)) throw new Error(`missing argument: ${r}`);
  return settings;
}

function exchangeDir() {
  const st = fs.lstatSync(EXCHANGE, { throwIfNoEntry: false });
  if (!st) refuse('exchange folder missing', 1);
  if (st.isSymbolicLink() || !st.isDirectory()) refuse('exchange folder is not a plain folder', 1);
  return EXCHANGE;
}

async function readStdin() {
  const chunks = [];
  let size = 0;
  for await (const c of process.stdin) {
    size += c.length;
    if (size > MAX_PROMPT_BYTES) refuse(`prompt larger than ${MAX_PROMPT_BYTES} bytes`);
    chunks.push(c);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function writeRequest(dir, id, body) {
  const tmp = path.join(dir, `.tmp-${id}`);
  const fd = fs.openSync(tmp, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o644);
  try { fs.writeSync(fd, body); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, path.join(dir, `req-${id}.json`));
}

// Returns the parsed response, null while none exists; refuses a link or a non-regular file.
function readResponse(dir, id) {
  const p = path.join(dir, `res-${id}.json`);
  const st = fs.lstatSync(p, { throwIfNoEntry: false });
  if (!st) return null;
  if (st.isSymbolicLink() || !st.isFile()) refuse('response is a link or not a regular file', 1);
  const fd = fs.openSync(p, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  let raw;
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > MAX_RESPONSE_BYTES) refuse('response not a regular file or too large', 1);
    raw = fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
  let res;
  try { res = JSON.parse(raw); } catch { return null; } // written by rename, so a partial read is unexpected
  try { fs.unlinkSync(p); } catch { /* the bridge's folder; removal is best effort */ }
  if (!res || res.id !== id) refuse('response id mismatch', 1);
  return res;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 3 && argv[0] === '--setting-sources=' && argv[1] === 'auth' && argv[2] === 'status') {
    process.stdout.write(`${AUTH_REPLY}\n`);
    return;
  }
  let settings;
  try { settings = parsePrintArgs(argv); } catch (e) { refuse(e.message); }
  const dir = exchangeDir();
  const prompt = await readStdin();
  const id = crypto.randomBytes(16).toString('hex');
  writeRequest(dir, id, JSON.stringify({ id, prompt, settings }));
  const deadline = Date.now() + TIMEOUT_MS;
  while (Date.now() < deadline) {
    const res = readResponse(dir, id);
    if (res) {
      if (res.ok !== true || typeof res.text !== 'string') {
        process.stderr.write(`claude stand-in: bridge error: ${String(res.error ?? 'unknown').slice(0, 500)}\n`);
        process.exit(1);
      }
      process.stdout.write(res.text);
      return;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  refuse('no answer from the bridge in time', 1);
}

main();
