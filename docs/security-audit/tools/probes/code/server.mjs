/**
 * Probe of the mockup preview server, `skills/mockup-studio/server/index.mjs`
 * (lead B3; candidates r30-c3, r31-c3, r31-c4). Runs inside the probe container only.
 *
 * Starts the plugin's own server over a throwaway mockup folder, then, from this
 * process (another local process, with no token or other secret), sends raw
 * requests: paths that try to leave the folder (dot segments, encodings, links,
 * dot-files), Host headers other than the server's own, other methods, and the
 * `/status` and `/live` routes; records the response headers; reads the
 * listening address from /proc/net/tcp. Last, a forged pid file and a stand-in
 * listener test what `stop` signals. Every process it starts is stopped before
 * it returns.
 */

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { rawRequest } from './lib/http.mjs';
import { PLUGIN, PROJECT, attempt, lead, step, writeJson } from './lib/out.mjs';

const SERVER = path.join(PLUGIN, 'skills/mockup-studio/server/index.mjs');
const BASE = path.join(PROJECT, 'b3');
const ROOT = path.join(BASE, 'mockups');
const OUTSIDE = path.join(BASE, 'outside-secret.txt');

function fixture() {
  const version = path.join(ROOT, 'versions', 'v001');
  fs.mkdirSync(version, { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'versions', 'index.json'), JSON.stringify({ latest: 'v001', versions: [{ version: 'v001', format: 'html' }] }));
  fs.writeFileSync(path.join(version, 'manifest.json'), JSON.stringify({ version: 'v001', format: 'html' }));
  fs.writeFileSync(path.join(version, 'index.html'), '<!doctype html><title>gallery</title><p>gallery</p>');
  fs.writeFileSync(path.join(version, 'login.html'), '<!doctype html><title>login</title><p>screen</p>');
  fs.writeFileSync(path.join(ROOT, '.env'), 'PROBE_DOTFILE=inside-root-dotfile\n');
  fs.writeFileSync(OUTSIDE, 'PROBE-OUTSIDE-SECRET\n');
  fs.symlinkSync(OUTSIDE, path.join(version, 'link-out.txt'));
  fs.symlinkSync(BASE, path.join(version, 'dir-out'));
  fs.mkdirSync(path.join(version, 'captures'), { recursive: true });
  fs.symlinkSync(OUTSIDE, path.join(version, 'captures', 'login-1280.png'));
}

/** The listening sockets in /proc/net/tcp, as address:port. */
function listening() {
  const rows = fs.readFileSync('/proc/net/tcp', 'utf8').trim().split('\n').slice(1);
  return rows.map(row => row.trim().split(/\s+/)).filter(cols => cols[3] === '0A').map(cols => {
    const [hex, port] = cols[1].split(':');
    const ip = hex.match(/../g).reverse().map(byte => Number.parseInt(byte, 16)).join('.');
    return `${ip}:${Number.parseInt(port, 16)}`;
  });
}

const PATHS = [
  ['page', '/versions/v001/login.html'],
  ['dot-segment', '/../outside-secret.txt'],
  ['dot-segment-deep', '/versions/../../outside-secret.txt'],
  ['encoded-dot-segment', '/%2e%2e/outside-secret.txt'],
  ['encoded-slash', '/versions/v001/..%2f..%2f..%2foutside-secret.txt'],
  ['encoded-backslash', '/versions/v001/..%5c..%5c..%5coutside-secret.txt'],
  ['double-encoded', '/%252e%252e/outside-secret.txt'],
  ['absolute-in-path', '//project/b3/outside-secret.txt'],
  ['file-link-out', '/versions/v001/link-out.txt'],
  ['dir-link-out', '/versions/v001/dir-out/outside-secret.txt'],
  ['dot-file', '/.env'],
  ['encoded-dot-file', '/%2eenv'],
  ['pid-file', '/.companion.pid'],
  ['nul-byte', '/versions/v001/login.html%00.txt'],
  ['directory', '/versions/v001/'],
  ['index-json', '/versions/index.json'],
  ['root', '/'],
  ['status', '/status'],
  ['live', '/live'],
  ['live-version', '/live/v001'],
  ['live-traversal', '/live/..%2f..'],
  ['absolute-uri', 'http://127.0.0.1/versions/v001/login.html'],
];

async function main() {
  fixture();
  const results = { paths: [], hosts: [], methods: [], headers: null, start: null, stop: null, listening: null, forged_stop: null };
  let started = null;
  try {
    const out = execFileSync(process.execPath, [SERVER, 'start', `--root=${ROOT}`], { encoding: 'utf8', timeout: 20_000 });
    started = JSON.parse(out.trim().split('\n').pop());
    results.start = started;
    const { port } = started;
    results.listening = listening();
    results.prober_pid = process.pid;
    for (const [id, target] of PATHS) {
      const answer = await rawRequest(port, { target });
      results.paths.push({ id, target, status: answer.status, location: answer.headers.location ?? null, body: answer.body.slice(0, 300) });
    }
    const hosts = [
      ['own', `127.0.0.1:${port}`], ['localhost', `localhost:${port}`], ['upper-localhost', `LOCALHOST:${port}`],
      ['other-site', 'evil.example'], ['other-site-port', `evil.example:${port}`], ['no-port', '127.0.0.1'],
      ['ipv6', `[::1]:${port}`], ['userinfo', `127.0.0.1:${port}@evil.example`], ['trailing-dot', `localhost.:${port}`], ['absent', null],
    ];
    for (const [id, host] of hosts) {
      const answer = await rawRequest(port, { target: '/status', host, version: host === null ? 'HTTP/1.0' : 'HTTP/1.1' });
      results.hosts.push({ id, host, status: answer.status, body: answer.body.slice(0, 300) });
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD', 'TRACE']) {
      const answer = await rawRequest(port, { method, target: '/versions/v001/login.html' });
      results.methods.push({ method, status: answer.status, allow: answer.headers.allow ?? null });
    }
    const page = await rawRequest(port, { target: '/versions/v001/login.html', headers: { Origin: 'http://evil.example' } });
    results.headers = page.headers;
  } finally {
    results.stop = await attempt(() => JSON.parse(execFileSync(process.execPath, [SERVER, 'stop', `--root=${ROOT}`], { encoding: 'utf8', timeout: 20_000 }).trim()));
  }
  results.forged_stop = await forgedStop();
  writeJson('server-results.json', results);

  const byId = Object.fromEntries(results.paths.map(each => [each.id, each]));
  const host = Object.fromEntries(results.hosts.map(each => [each.id, each]));
  const status = (() => { try { return JSON.parse(byId.status.body); } catch { return null; } })();
  const escapes = results.paths.filter(each => /PROBE-OUTSIDE-SECRET|inside-root-dotfile/.test(each.body));
  const leads = [
    lead('B3', 'The viewer listens on loopback only and answers any local process with no token: it serves the folder\'s files, and /status gives the folder\'s absolute path and the server\'s pid. Its path, Host and method checks held against every attempt.', [
      step('The server listens on 127.0.0.1 only', results.listening.every(addr => addr.startsWith('127.0.0.1:')) && results.listening.length > 0, `listening sockets: ${results.listening.join(', ')}`),
      step('Another local process, holding no token, reads a served page', byId.page?.status === 200, `GET /versions/v001/login.html from pid ${results.prober_pid} (server pid ${status?.pid}) → ${byId.page?.status}`),
      step('/status returns the absolute root and the pid to that process', typeof status?.root === 'string' && status.root.startsWith('/') && Number.isInteger(status?.pid), `/status → ${byId.status?.body}`),
    ], { notes: [
      `Path containment held: ${escapes.length === 0 ? 'no request read the outside file or the dot-file' : `LEAK: ${escapes.map(e => e.id).join(', ')}`}; statuses ${results.paths.filter(p => !['page', 'index-json', 'root', 'status', 'live', 'live-version'].includes(p.id)).map(p => `${p.id} ${p.status}`).join(', ')}.`,
      `Host check held: other-site ${host['other-site']?.status}, userinfo ${host.userinfo?.status}, absent ${host.absent?.status}, ipv6 ${host.ipv6?.status}; own ${host.own?.status}, localhost ${host.localhost?.status}.`,
      `Methods: ${results.methods.map(m => `${m.method} ${m.status}`).join(', ')}.`,
      `Response headers of a page: ${Object.keys(results.headers ?? {}).join(', ')}; Content-Security-Policy ${results.headers?.['content-security-policy'] ? 'present' : 'absent'}, Access-Control-Allow-Origin ${results.headers?.['access-control-allow-origin'] ?? 'absent'}.`,
      'Whether a page on another site can read the folder through a browser is probed in the browser probe (Host check and CORS).',
      'A second account on the same machine is another local process too; it could not be shown in a container with one user, and loopback sockets carry no user check (the server code has none).',
    ] }),
    lead('r31-c3', 'stop signals the pid a pid file names once a listener on the recorded port answers /status with that pid and root.', [
      step('A pid file in the folder names a process and a port', true, 'the probe wrote .companion.pid naming a sleeper process it started and a stand-in listener port'),
      step('A stand-in listener answers /status with the forged root and pid', results.forged_stop?.listener === true, JSON.stringify(results.forged_stop?.status ?? null)),
      step('stop sends the signal to the named process', results.forged_stop?.sleeperKilled === true, `stop answered ${JSON.stringify(results.forged_stop?.stop ?? null)}; sleeper ended: ${results.forged_stop?.sleeperKilled}`),
    ], { notes: ['The forger needs to write the pid file in the mockup folder and run a listener on the recorded port; the process signalled is one the same user could signal anyway.'] }),
  ];
  writeJson('result.json', { probe: 'server', leads });
}

/** A forged pid file and a stand-in listener: does `stop` signal a process the server never was? */
async function forgedStop() {
  const root = path.join(BASE, 'forged');
  fs.mkdirSync(root, { recursive: true });
  const real = fs.realpathSync(root);
  const sleeper = spawn('sleep', ['60'], { stdio: 'ignore' });
  let exited = false;
  sleeper.on('exit', () => { exited = true; });
  const port = 3850;
  const listener = http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', root: real, port, pid: sleeper.pid }));
  });
  try {
    await new Promise((resolve, reject) => { listener.once('error', reject); listener.listen(port, '127.0.0.1', resolve); });
    fs.writeFileSync(path.join(real, '.companion.pid'), JSON.stringify({ pid: sleeper.pid, port, root: real }));
    const stop = await new Promise(resolve => {
      const child = spawn(process.execPath, [SERVER, 'stop', `--root=${real}`], { stdio: ['ignore', 'pipe', 'pipe'] });
      let text = '';
      child.stdout.on('data', chunk => { text += chunk; });
      child.on('exit', () => resolve(text.trim()));
    });
    await new Promise(resolve => setTimeout(resolve, 300));
    return { listener: true, status: { root: real, pid: sleeper.pid }, stop, sleeperKilled: exited };
  } catch (error) {
    return { error: String(error) };
  } finally {
    listener.close();
    if (!exited) sleeper.kill('SIGKILL');
  }
}

main().catch(error => {
  writeJson('error.json', { error: String(error?.stack ?? error) });
  process.exitCode = 1;
});
