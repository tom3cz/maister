// The driver's own server start, modelled on the earlier kit's startServer: the binary by its
// absolute path, the sandbox's nine-name environment, a free port that is never the background
// service's 49374, and a process group of its own, so stop() ends the server and what it started.
// The password `serve` prints stays in memory: it reaches no file and no printed line.
import { spawn, execFile } from 'node:child_process';
import { createServer } from 'node:net';
import { appendFileSync, createWriteStream, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OPENCODE_BIN, sandboxEnv } from './sandbox.mjs';

/** The background service's port: a test server never uses it. */
export const SERVICE_PORT = 49374;
const READY_MS = 60000;
const HIDDEN = '[password not recorded]';

export function freePort() {
  return new Promise((res, rej) => {
    const s = createServer();
    s.on('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => (port === SERVICE_PORT ? freePort().then(res, rej) : res(port)));
    });
  });
}

/** Every line of the log of commands the driver ran, with its time and its folder. */
export const logCommand = (dir, cwd, words) => appendFileSync(join(dir, 'commands.log'), `${new Date().toISOString()}\t${cwd}\t${words.join(' ')}\n`);

/** Run the binary once, `--version` or `models`, in the sandbox: `{code, stdout, stderr}`. */
export function runOnce({ sandbox, cwd, logDir, args, bin = OPENCODE_BIN, timeoutMs = 60000 }) {
  logCommand(logDir, cwd, [bin, ...args]);
  return new Promise((res) => {
    const child = execFile(bin, args, { cwd, env: sandboxEnv(sandbox), encoding: 'utf8', timeout: timeoutMs, maxBuffer: 1 << 24 }, (error, stdout, stderr) => {
      live.delete(child);
      res({ code: error ? error.code ?? error.signal ?? 1 : 0, stdout, stderr });
    });
    live.add(child);
  });
}

// ---- what is still running, so that every way out of the driver stops it

const live = new Set();
process.on('exit', () => {
  // The last resort, for an exit that ran no stop(): nothing asynchronous works here any more.
  for (const each of live) {
    try { if (each.groupPid) process.kill(-each.groupPid, 'SIGKILL'); else each.kill('SIGKILL'); } catch { /* already gone */ }
  }
});

/** `pid`, `ppid` and start time of every process, from /proc, which needs nothing of their contents. */
function processTable() {
  const table = new Map();
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, 'utf8');
      const rest = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      table.set(Number(name), { ppid: Number(rest[1]), started: rest[19], state: rest[0] });
    } catch { /* it ended meanwhile */ }
  }
  return table;
}

/** Add to `seen` (pid -> start time) each process below `pid` now. */
function recordDescendants(pid, seen) {
  const table = processTable();
  const below = new Set([pid]);
  for (let grew = true; grew;) {
    grew = false;
    for (const [each, { ppid }] of table) if (below.has(ppid) && !below.has(each)) { below.add(each); grew = true; }
  }
  for (const each of below) if (table.has(each)) seen.set(each, table.get(each).started);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Start `opencode serve --port <port> --print-logs` in `cwd`. Resolves once it listens, with
 * `{url, password, port, pid, logFile, stop(), exited}`; a server that never listens is stopped
 * and rejected, the error carrying `logText`.
 */
export async function startServer({ sandbox, cwd, logDir, port, bin = OPENCODE_BIN, readyMs = READY_MS }) {
  mkdirSync(logDir, { recursive: true });
  const chosen = Number(port ?? await freePort());
  if (chosen === SERVICE_PORT) throw new Error(`port ${SERVICE_PORT} belongs to OpenCode's background service`);
  const args = ['serve', '--port', String(chosen), '--print-logs'];
  logCommand(logDir, cwd, [bin, ...args]);
  const child = spawn(bin, args, { cwd, env: sandboxEnv(sandbox), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const handle = { groupPid: child.pid };
  if (child.pid) live.add(handle);

  // server.log: "<time received>\t<out|err>\t<line>". Lines wait until the password is known, so
  // that none that holds it is written.
  const logFile = join(logDir, 'server.log');
  const log = createWriteStream(logFile, { flags: 'a' });
  const lines = [];
  let password = null;
  let url = null;
  let waiting = [];
  let exited = null;
  const redact = (text) => (password ? String(text).split(password).join(HIDDEN) : String(text));
  const write = (entry) => {
    const line = redact(entry.line.replace(/(server password )\S+/, `$1${HIDDEN}`));
    lines.push(line);
    log.write(`${entry.at}\t${entry.stream}\t${line}\n`);
  };
  const flush = () => { waiting.forEach(write); waiting = []; };
  const take = (stream, line, ready) => {
    password ??= line.match(/server password (\S+)/)?.[1] ?? null;
    url ??= line.match(/server listening on (http\S+)/)?.[1] ?? null;
    waiting.push({ at: new Date().toISOString(), stream, line });
    if (password) flush();
    if (password && url) ready();
  };

  const seen = new Map();
  const watch = setInterval(() => { try { recordDescendants(child.pid, seen); } catch { /* no /proc */ } }, 5000);
  watch.unref();

  const ended = new Promise((r) => { child.once('exit', (code, signal) => { exited = { code, signal }; r(); }); child.once('error', (error) => { exited = { error: error.message }; r(); }); });
  let timer;
  const ready = new Promise((res, rej) => {
    for (const [stream, source] of [['out', child.stdout], ['err', child.stderr]]) {
      let rest = '';
      source?.setEncoding('utf8');
      source?.on('data', (chunk) => {
        const parts = (rest + chunk).split('\n');
        rest = parts.pop();
        for (const line of parts) if (line.trim()) take(stream, line, res);
      });
      source?.on('end', () => { if (rest.trim()) take(stream, rest, res); });
    }
    ended.then(() => rej(new Error(`opencode serve ended before it was ready: ${JSON.stringify(exited)}`)));
    timer = setTimeout(() => rej(new Error(`opencode serve was not ready within ${readyMs / 1000} s`)), readyMs);
  });

  let stopping = null;
  /** Stop the group, then any process below it that left the group; `{stopped, left: [pid]}`. */
  const stop = () => (stopping ??= (async () => {
    clearInterval(watch);
    try { recordDescendants(child.pid, seen); } catch { /* no /proc */ }
    if (!exited) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
      await Promise.race([ended, sleep(10000)]);
    }
    try { process.kill(-child.pid, 'SIGKILL'); } catch { /* the group is empty */ }
    await Promise.race([ended, sleep(3000)]);
    const still = () => { const now = processTable(); return [...seen].filter(([pid, started]) => now.get(pid)?.started === started && now.get(pid).state !== 'Z').map(([pid]) => pid); };
    let left = [];
    try {
      for (const signal of ['SIGTERM', 'SIGKILL']) {
        left = still();
        for (const pid of left) { try { process.kill(pid, signal); } catch { /* already gone */ } }
        if (left.length) await sleep(1000);
      }
      left = still();
    } catch { /* no /proc */ }
    live.delete(handle);
    flush();
    await new Promise((r) => log.end(r));
    return { stopped: !!exited && !left.length, pid: child.pid, port: chosen, left, ...exited };
  })());

  try {
    await ready;
  } catch (error) {
    await stop();
    throw Object.assign(error, { logText: lines.join('\n') });
  } finally {
    clearTimeout(timer);
  }
  const startedAt = new Date().toISOString();
  writeFileSync(join(logDir, 'server.json'), `${JSON.stringify({ pid: child.pid, processGroup: child.pid, port: chosen, url, startedAt }, null, 2)}\n`);
  return { url, password, port: chosen, pid: child.pid, startedAt, logFile, stop, logText: () => lines.join('\n'), get exited() { return exited; } };
}

/** Run `body` and call `cleanUp(reason)` on every way out: its end, an error or a signal. */
export async function guarded(body, cleanUp) {
  let cleaning = null;
  const clean = (reason) => (cleaning ??= Promise.resolve().then(() => cleanUp(reason)).catch((e) => console.error(`clean-up failed: ${e.message}`)));
  const leave = (reason, code) => { clean(reason).finally(() => process.exit(code)); };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => leave(`signal ${signal}`, 130));
  process.on('uncaughtException', (e) => { console.error(e.stack); leave(`error: ${e.message}`, 1); });
  process.on('unhandledRejection', (e) => { console.error(e?.stack ?? e); leave(`error: ${e?.message ?? e}`, 1); });
  try {
    return await body();
  } catch (e) {
    console.error(e.stack);
    await clean(`error: ${e.message}`);
    process.exitCode = 1;
    return undefined;
  } finally {
    await clean('end');
  }
}
