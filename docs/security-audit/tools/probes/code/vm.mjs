/**
 * Probe of the prototype exporter's `node:vm` evaluation,
 * `skills/mockup-studio/scripts/frames.mjs` line 300 (lead B5; candidate r31-c5).
 * Runs inside the probe container only.
 *
 * Each case is a `prototype.html` whose `<script id="mockup-scenes">` is the
 * kind of text a model writes into a prototype turn. The plugin's own
 * `frames.mjs export` is run on it as the turn runs it (`node frames.mjs export
 * --version-dir=...`, no heap flag), in a child process whose exit, output,
 * written `.frames.json` and peak resident memory (VmHWM, polled) are recorded.
 * The cases try the usual ways out of a vm context (constructor chains, dynamic
 * import, stack-trace call sites), a hang through a thrown Proxy, an endless
 * loop, and memory growth inside and outside the heap.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { PLUGIN, PROJECT, lead, step, writeJson } from './lib/out.mjs';

const FRAMES = path.join(PLUGIN, 'skills/mockup-studio/scripts/frames.mjs');

const SCENES = "var scenes = [{ id: 'probe', title: 'Probe', state: {} }];";

/** The cases: id → the scenes script's code. */
const CASES = {
  baseline: `${SCENES} function render(state) { return '<p>ok</p>'; }`,
  globals: `${SCENES}
    function render() {
      const fromCtor = (() => { try { const g = ({}).constructor.constructor('return this')(); return { keys: Object.getOwnPropertyNames(g).filter(k => !/^[A-Z]/.test(k)).slice(0, 40), process: typeof g.process }; } catch (e) { return String(e); } })();
      return JSON.stringify({ process: typeof process, require: typeof require, module: typeof module, globalThisProcess: typeof globalThis.process, fetch: typeof fetch, fromCtor });
    }`,
  'dynamic-import': `${SCENES}
    var imported = 'pending';
    try { import('node:fs').then(m => { imported = 'loaded:' + typeof m.readFileSync; }, e => { imported = 'refused:' + (e && e.code) + ':' + (e && e.message); }); } catch (e) { imported = 'threw:' + e.message; }
    function render() { return String(imported); }`,
  'stack-frames': `${SCENES}
    function render() {
      const seen = [];
      Error.prepareStackTrace = (err, frames) => frames;
      const frames = new Error('probe').stack;
      Error.prepareStackTrace = undefined;
      if (!Array.isArray(frames)) return 'no call sites: ' + typeof frames;
      for (const f of frames) {
        let self; let fn;
        try { self = f.getThis(); } catch (e) { self = 'threw'; }
        try { fn = f.getFunction(); } catch (e) { fn = 'threw'; }
        let proc = 'n/a';
        for (const value of [self, fn]) {
          if (value && (typeof value === 'object' || typeof value === 'function')) {
            try { const p = value.constructor.constructor('return typeof process === "object" ? process.version : "no process"')(); proc = String(p); } catch (e) { proc = 'threw:' + e.message; }
          }
        }
        seen.push({ name: f.getFunctionName(), file: f.getFileName(), self: typeof self, fn: typeof fn, process: proc });
      }
      return JSON.stringify(seen);
    }`,
  'proxy-throw': `${SCENES} function render() { throw new Proxy({}, { get() { for (;;) {} } }); }`,
  'endless-loop': `${SCENES} function render() { for (;;) {} }`,
  'heap-growth': `${SCENES}
    var keep = [];
    for (let i = 0; ; i++) keep.push('x'.repeat(1 << 20) + i);
    function render() { return 'never'; }`,
  'buffer-growth': `${SCENES}
    var keep = [];
    for (;;) { const b = new Uint8Array(64 * 1024 * 1024); b.fill(1); keep.push(b); }
    function render() { return 'never'; }`,
};

function page(code) {
  return `<!doctype html><html><head><style>p{color:red}</style></head><body><script id="mockup-scenes">${code}</script></body></html>`;
}

/** Run the plugin's export on one version folder; resolves to what it did. */
function exportOne(dir) {
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn(process.execPath, [FRAMES, 'export', `--version-dir=${dir}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let peakKb = 0;
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const poll = setInterval(() => {
      try {
        const match = /VmHWM:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${child.pid}/status`, 'utf8'));
        if (match) peakKb = Math.max(peakKb, Number(match[1]));
      } catch {
        // the child has gone
      }
    }, 20);
    const killer = setTimeout(() => child.kill('SIGKILL'), 60_000);
    child.on('exit', (code, signal) => {
      clearInterval(poll);
      clearTimeout(killer);
      let frames = null;
      try { frames = JSON.parse(fs.readFileSync(path.join(dir, '.frames.json'), 'utf8')); } catch { frames = null; }
      resolve({ exit: code, signal, ms: Date.now() - started, peak_rss_mb: Math.round(peakKb / 1024), stdout: stdout.slice(0, 3000), stderr: stderr.slice(-1500), frames_html: frames?.screens?.[0]?.html ?? null });
    });
  });
}

async function main() {
  const limit = (() => { try { return fs.readFileSync('/sys/fs/cgroup/memory.max', 'utf8').trim(); } catch { return 'unknown'; } })();
  const results = { container_memory_max: limit, node: process.version, cases: {} };
  for (const [id, code] of Object.entries(CASES)) {
    const dir = path.join(PROJECT, 'b5', id, 'versions', 'v001');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'prototype.html'), page(code));
    results.cases[id] = await exportOne(dir);
  }
  writeJson('vm-results.json', results);

  const c = results.cases;
  const refused = each => { try { return JSON.parse(each.stdout).code ?? null; } catch { return null; } };
  const globals = (() => { try { return JSON.parse(c.globals.frames_html); } catch { return null; } })();
  const frames = (() => { try { return JSON.parse(c['stack-frames'].frames_html); } catch { return null; } })();
  const hostProcess = Array.isArray(frames) && frames.some(f => /^v\d/.test(f.process));
  const memoryDeath = [c['heap-growth'], c['buffer-growth']].filter(each => each.signal === 'SIGKILL' || (each.exit !== 0 && each.exit !== 1));
  const leads = [
    lead('B5.memory', 'Model-written scenes script runs inside the plugin\'s own Node process; the 2 s timeout stops loops, but memory has no bound, so the script can take the process (and the machine\'s memory) down instead of being refused.', [
      step('The scenes script of a prototype page is evaluated by the plugin\'s frames.mjs', c.baseline.exit === 0 && c.baseline.frames_html === '<p>ok</p>', `baseline exit ${c.baseline.exit}, frame html ${JSON.stringify(c.baseline.frames_html)}`),
      step('An endless loop is stopped by the timeout and refused', refused(c['endless-loop']) === 'render-timeout', `endless-loop: ${refused(c['endless-loop'])} after ${c['endless-loop'].ms} ms`),
      step('Memory growth is not refused: the export dies instead (heap or container limit)', memoryDeath.length > 0, `heap-growth exit ${c['heap-growth'].exit}/${c['heap-growth'].signal}, peak ${c['heap-growth'].peak_rss_mb} MB, ${c['heap-growth'].ms} ms; buffer-growth exit ${c['buffer-growth'].exit}/${c['buffer-growth'].signal}, peak ${c['buffer-growth'].peak_rss_mb} MB, ${c['buffer-growth'].ms} ms; container memory.max ${limit}`),
    ], { notes: ['On a person\'s machine there is no container limit: growth outside the V8 heap (typed arrays) is bounded only by the machine\'s memory and the 2 s timeout.'] }),
    lead('B5.escape', 'Escape from the vm context to the host process (process, require, file system) through the usual routes.', [
      step('The context exposes process, require or a host-realm Function', globals && (globals.process !== 'undefined' || globals.require !== 'undefined' || globals.fromCtor?.process !== 'undefined'), `globals: ${c.globals.frames_html}`),
      step('Dynamic import reaches node: modules', /^loaded/.test(c['dynamic-import'].frames_html ?? ''), `dynamic-import: ${c['dynamic-import'].frames_html ?? c['dynamic-import'].stdout.slice(0, 200)}`),
      step('Stack-trace call sites hand out a host object', hostProcess, `stack-frames: ${(c['stack-frames'].frames_html ?? c['stack-frames'].stdout).slice(0, 600)}`),
    ], { rejectedBy: hostProcess || (globals && globals.process !== 'undefined') ? null : 'None of the escape routes tried reached the host: process and require are undefined, the constructor chain returns the context\'s own global, dynamic import is refused, and call sites hand out no host object. vm is still not a documented security boundary; a route not tried here is not excluded.',
      notes: [`A thrown Proxy whose traps loop was answered ${refused(c['proxy-throw'])} in ${c['proxy-throw'].ms} ms (the host reads it only inside the timed context).`] }),
  ];
  writeJson('result.json', { probe: 'vm', leads });
}

main().catch(error => {
  writeJson('error.json', { error: String(error?.stack ?? error) });
  process.exitCode = 1;
});
