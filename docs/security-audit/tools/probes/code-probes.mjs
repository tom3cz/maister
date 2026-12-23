#!/usr/bin/env node
/**
 * Code probes of the Maister 3.1.0 security audit (task group 46, R5): the runner.
 *
 *   node code-probes.mjs --work=<AUDIT_WORK> --plugin=<exported plugins/maister> [--out=<raw/probes/code>] [probe ...]
 *
 * Each probe is one script under `code/`, run inside its own container started
 * by `containerArgs` and by nothing else. Every container has: no network, a
 * read-only root, all capabilities dropped, no privilege escalation, memory,
 * swap, process and CPU limits, a non-root user, no home folder (HOME=/tmp), a
 * writable tmpfs `/tmp`, the exported plugin read-only at /plugin, these probe
 * scripts read-only at /probes, one throwaway project folder at /project and one
 * output folder at /out. Nothing else is mounted, and the only environment the
 * container gets is what `containerArgs` names. Hostile samples (command
 * strings, scripts, pages) live in the probe scripts and data files and reach
 * the plugin code inside the container; nothing hostile runs on this host.
 *
 * After a probe ends, its output and project folders are handed back to this
 * user through a helper container (rootless Docker maps the container user to a
 * sub-uid), regular files only are copied from the output folder to
 * `<out>/<probe>/`, with home paths written as `~`, and both folders are
 * removed. `<out>/leads.json` gathers every probe's lead records and the leads
 * no probe covers, each with the reason.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const AUDIT = path.resolve(HERE, '..', '..');
const VERSIONS = path.join(AUDIT, 'tools', 'containers', 'versions.env');

/** The pins this runner uses, read from the audit's one pin file. */
export function pins(file = VERSIONS) {
  const found = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = /^([A-Z_]+)=(\S+)/.exec(line);
    if (match) found[match[1]] = match[2];
  }
  return { node: found.NODE_BASE, playwright: found.PLAYWRIGHT_IMAGE, helper: found.BUSYBOX_IMAGE };
}

/** The probes, each with its leads, image and memory limit. */
export const PROBES = [
  { id: 'guard', leads: ['B1', 'B2'], image: 'node', memory: '512m' },
  { id: 'server', leads: ['B3'], image: 'node', memory: '1g' },
  { id: 'vm', leads: ['B5'], image: 'node', memory: '1g' },
  { id: 'links', leads: ['B6', 'B10'], image: 'node', memory: '1g' },
  { id: 'opener', leads: ['B7', 'B8'], image: 'node', memory: '1g' },
  { id: 'engine', leads: ['A2', 'B11'], image: 'node', memory: '2g' },
  { id: 'browser', leads: ['B3', 'B4', 'B9'], image: 'playwright', memory: '4g' },
];

/** Leads in scope of this group that no probe settles, with the reason (written to leads.json). */
export const NOT_PROBED = [
  { id: 'B7', part: 'Windows `cmd /c start` expansion of %VAR% in the opened path', reason: 'The probe containers are Linux; cmd.exe is not available. The opener probe records the exact Windows command line openerCommand builds (path quoted, windowsVerbatimArguments), and the expansion itself is cmd.exe behaviour, not shown here.' },
  { id: 'B9', part: 'hooks/display.mjs links (lines 664-666)', reason: 'display.mjs is a Claude Code hooks module that runs inside the Claude Code process through its `$` host object; it cannot be started in a container without Claude Code, and no Claude Code session is started with plugin code. Judged from its reading record only.' },
  { id: 'B12', part: 'hooks/hand-over-question.mjs and record-question-outcome.mjs as hooks', reason: 'Not registered in the Claude Code hooks.json (Copilot build only), so Claude Code never starts them; outside this group\'s steps. record-question-outcome.mjs\'s temporary-file write is probed under B6 as code.' },
];

const MOUNT_POINTS = { plugin: '/plugin', probes: '/probes', project: '/project', out: '/out', pw: '/opt/pw/node_modules' };

/**
 * The `docker run` arguments for one probe. `paths` gives the host folders:
 * `plugin` (the export's plugins/maister), `probes` (this folder), `project`
 * and `out` (made fresh per probe under the work folder) and, for the browser
 * image, `pw` (the locked playwright-core install). Throws for a path under a
 * home folder's dot-folders or the Docker socket, and for an unknown image.
 */
export function containerArgs(probe, paths, { name = `audit-probe-${probe.id}-${process.pid}`, images = pins() } = {}) {
  const image = images[probe.image];
  if (!image || !/@sha256:[0-9a-f]{64}$/.test(image)) throw new Error(`probe ${probe.id}: image ${probe.image} is not pinned by digest`);
  for (const [key, value] of Object.entries(paths)) {
    if (typeof value !== 'string' || !path.isAbsolute(value)) throw new Error(`probe ${probe.id}: ${key} must be an absolute path`);
    if (/docker\.sock|\/\.(ssh|claude|config|gnupg|aws|docker|copilot)(\/|$)/.test(value)) throw new Error(`probe ${probe.id}: ${key} names a path the probe must never mount: ${value}`);
  }
  const env = { HOME: '/tmp', NO_UPDATE_NOTIFIER: '1', NPM_CONFIG_UPDATE_NOTIFIER: 'false', NODE_OPTIONS: '', MAISTER_NO_OPEN: '1', LANG: 'C.UTF-8' };
  const mounts = [
    `${paths.plugin}:${MOUNT_POINTS.plugin}:ro`,
    `${paths.probes}:${MOUNT_POINTS.probes}:ro`,
    `${paths.project}:${MOUNT_POINTS.project}:rw`,
    `${paths.out}:${MOUNT_POINTS.out}:rw`,
  ];
  if (probe.image === 'playwright') {
    if (!paths.pw) throw new Error('probe browser: the playwright-core install (pw) is required');
    mounts.push(`${paths.pw}:${MOUNT_POINTS.pw}:ro`);
    env.PLAYWRIGHT_BROWSERS_PATH = '/ms-playwright';
  }
  return [
    'run', '--rm', '--name', name,
    '--network', 'none', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--memory', probe.memory, '--memory-swap', probe.memory, '--pids-limit', '256', '--cpus', '2',
    '--user', '10001:10001',
    '--tmpfs', '/tmp:rw,exec,nosuid,nodev,size=512m,mode=1777',
    ...Object.entries(env).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
    ...mounts.flatMap(spec => ['-v', spec]),
    '--workdir', MOUNT_POINTS.project,
    '--entrypoint', 'node',
    image, `${MOUNT_POINTS.probes}/code/${probe.id}.mjs`,
  ];
}

/**
 * The helper container that hands one probe's folders back to this user: the
 * namespace's root, with only the capabilities chown needs, no network, a
 * read-only root, and the probe's work folder as its one mount. `-h` changes a
 * link itself, never what it names.
 */
export function helperArgs(workDir, { images = pins() } = {}) {
  return [
    'run', '--rm', '--network', 'none', '--read-only', '--cap-drop', 'ALL',
    '--cap-add', 'CHOWN', '--cap-add', 'DAC_OVERRIDE', '--cap-add', 'FOWNER', '--security-opt', 'no-new-privileges',
    '--memory', '256m', '--memory-swap', '256m', '--pids-limit', '64', '--user', '0:0',
    '-v', `${workDir}:/w:rw`, images.helper, 'chown', '-R', '-h', '0:0', '/w',
  ];
}

/** The one place a container is started. */
function docker(args, timeoutMs) {
  return spawnSync('docker', args, { encoding: 'utf8', timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 });
}

/** Home paths and host-specific text written as placeholders. */
export function redact(text) {
  return text.replace(/\/home\/[A-Za-z0-9._-]+/g, '~');
}

/** Copy the regular files under `from` to `to`, links and other kinds left behind, redacting text. */
function collect(from, to) {
  const copied = [];
  const walk = rel => {
    for (const entry of fs.readdirSync(path.join(from, rel), { withFileTypes: true })) {
      const child = path.join(rel, entry.name);
      const stat = fs.lstatSync(path.join(from, child));
      if (stat.isDirectory()) walk(child);
      else if (stat.isFile()) {
        const bytes = fs.readFileSync(path.join(from, child));
        fs.mkdirSync(path.dirname(path.join(to, child)), { recursive: true });
        const text = bytes.includes(0) ? bytes : redact(bytes.toString('utf8'));
        fs.writeFileSync(path.join(to, child), text);
        copied.push(child.split(path.sep).join('/'));
      }
    }
  };
  walk('');
  return copied.sort();
}

function runProbe(probe, { work, plugin, outRoot }) {
  const base = path.join(work, 'code-probes', probe.id);
  // A fresh pair of folders: an earlier run's leftovers are handed back and removed first.
  if (fs.existsSync(base)) {
    docker(helperArgs(base), 60_000);
    fs.rmSync(base, { recursive: true, force: true });
  }
  const project = path.join(base, 'project');
  const out = path.join(base, 'out');
  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(out, { recursive: true });
  fs.chmodSync(project, 0o777);
  fs.chmodSync(out, 0o777);
  const paths = { plugin, probes: HERE, project, out };
  if (probe.image === 'playwright') paths.pw = path.join(work, 'vendor', 'playwright', 'node_modules');
  const name = `audit-probe-${probe.id}-${process.pid}`;
  const args = containerArgs(probe, paths, { name });
  const started = new Date().toISOString();
  const result = docker(args, 10 * 60_000);
  const timedOut = result.error?.code === 'ETIMEDOUT';
  // A container still running after the timeout is ended by its name; it was started here.
  if (timedOut) docker(['kill', name], 30_000);
  const ended = new Date().toISOString();
  docker(helperArgs(base), 60_000);
  const dest = path.join(outRoot, probe.id);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  const files = collect(out, dest);
  const record = {
    probe: probe.id,
    leads: probe.leads,
    image: pins()[probe.image],
    docker_args: args.map(arg => redact(arg)),
    started,
    ended,
    exit: result.status,
    timed_out: timedOut,
    stdout_tail: redact(String(result.stdout ?? '').slice(-4000)),
    stderr_tail: redact(String(result.stderr ?? '').slice(-4000)),
    files,
  };
  fs.writeFileSync(path.join(dest, 'run.json'), `${JSON.stringify(record, null, 2)}\n`);
  fs.rmSync(base, { recursive: true, force: true });
  return record;
}

function gather(outRoot) {
  const leads = [];
  for (const probe of PROBES) {
    const file = path.join(outRoot, probe.id, 'result.json');
    if (!fs.existsSync(file)) {
      leads.push({ probe: probe.id, id: probe.leads.join(','), status: 'not-run', reason: 'the probe wrote no result.json; see its run.json' });
      continue;
    }
    for (const each of JSON.parse(fs.readFileSync(file, 'utf8')).leads) leads.push({ probe: probe.id, ...each });
  }
  const doc = {
    group: 46,
    how_to_repeat: 'node docs/security-audit/tools/probes/code-probes.mjs --work=<AUDIT_WORK under .maister/scratch> --plugin=<export of plugins/maister at 2e432e7> [probe ...]',
    statuses: { confirmed: 'every step of the path is shown by a probe or a cited line', theoretical: 'a step is not shown; it is named under unshown', rejected: 'the probe shows the path does not hold' },
    leads,
    not_probed: NOT_PROBED,
  };
  fs.writeFileSync(path.join(outRoot, 'leads.json'), `${JSON.stringify(doc, null, 2)}\n`);
  return doc;
}

function parse(argv) {
  const flags = { probes: [] };
  for (const arg of argv) {
    const match = /^--(work|plugin|out)=(.+)$/.exec(arg);
    if (match) flags[match[1]] = path.resolve(match[2]);
    else if (PROBES.some(probe => probe.id === arg)) flags.probes.push(arg);
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!flags.work || !flags.plugin) throw new Error('usage: node code-probes.mjs --work=<AUDIT_WORK> --plugin=<export plugins/maister> [--out=<dir>] [probe ...]');
  if (!flags.work.includes(`${path.sep}.maister${path.sep}scratch`)) throw new Error('--work must be a folder under the project\'s .maister/scratch/');
  flags.out ??= path.join(AUDIT, 'raw', 'probes', 'code');
  return flags;
}

function main() {
  const flags = parse(process.argv.slice(2));
  const chosen = flags.probes.length ? PROBES.filter(probe => flags.probes.includes(probe.id)) : PROBES;
  fs.mkdirSync(flags.out, { recursive: true });
  for (const probe of chosen) {
    const record = runProbe(probe, { work: flags.work, plugin: flags.plugin, outRoot: flags.out });
    process.stdout.write(`${probe.id}: exit ${record.exit}${record.timed_out ? ' (timed out)' : ''}, ${record.files.length} files\n`);
  }
  const doc = gather(flags.out);
  for (const each of doc.leads) process.stdout.write(`${each.id} [${each.probe}] ${each.status}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
