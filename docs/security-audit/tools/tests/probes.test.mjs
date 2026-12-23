// Tests of the code probes (tools/probes/code-probes.mjs and code/guard.mjs): the
// containers the runner starts, and how the guard probe hands its hostile command
// samples to the hook. Nothing here starts a container or runs a sample.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PROBES, containerArgs, helperArgs, pins } from '../probes/code-probes.mjs';
import { HOOK, SAMPLES_FILE, invocations, readSamples } from '../probes/code/guard.mjs';

const TOOLS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PATHS = {
  plugin: '/w/export/plugins/maister',
  probes: join(TOOLS, 'probes'),
  project: '/w/code-probes/x/project',
  out: '/w/code-probes/x/out',
  pw: '/w/vendor/playwright/node_modules',
};

/** The values that follow each occurrence of `flag` in `args`. */
const valuesOf = (args, flag) => args.flatMap((arg, at) => (arg === flag ? [args[at + 1]] : []));

test('the probe runner starts only containers with the isolation flags', () => {
  const images = pins();
  for (const probe of PROBES) {
    const args = containerArgs(probe, PATHS, { name: 'n', images });
    const where = `probe ${probe.id}`;
    assert.equal(args[0], 'run', where);
    assert.ok(args.includes('--rm'), where);
    assert.deepEqual(valuesOf(args, '--network'), ['none'], where);
    assert.ok(args.includes('--read-only'), where);
    assert.deepEqual(valuesOf(args, '--cap-drop'), ['ALL'], where);
    assert.deepEqual(valuesOf(args, '--cap-add'), [], where);
    assert.deepEqual(valuesOf(args, '--security-opt'), ['no-new-privileges'], where);
    assert.ok(!args.some(arg => /^--(privileged|pid|ipc|uts|userns|device|mount|volumes-from|add-host|cap-add)(=|$)/.test(arg)), where);
    const [memory] = valuesOf(args, '--memory');
    assert.match(memory, /^\d+[mg]$/, where);
    assert.deepEqual(valuesOf(args, '--memory-swap'), [memory], where);
    assert.equal(valuesOf(args, '--pids-limit').length, 1, where);
    assert.equal(valuesOf(args, '--cpus').length, 1, where);
    const [user] = valuesOf(args, '--user');
    assert.match(user, /^[1-9]\d*:[1-9]\d*$/, `${where}: a non-root user`);
    assert.deepEqual(valuesOf(args, '--tmpfs').map(spec => spec.split(':')[0]), ['/tmp'], where);
    assert.match(valuesOf(args, '--tmpfs')[0], /\brw\b/, where);
    // Mounts: the plugin and the probe scripts read-only; the throwaway project and the one output folder writable; nothing else.
    const mounts = valuesOf(args, '-v');
    const writable = mounts.filter(spec => !spec.endsWith(':ro')).map(spec => spec.split(':')[1]).sort();
    assert.deepEqual(writable, ['/out', '/project'], where);
    assert.ok(mounts.includes(`${PATHS.plugin}:/plugin:ro`), where);
    assert.ok(mounts.every(spec => !/docker\.sock|\/\.ssh|\/\.claude/.test(spec)), where);
    // Environment: only the names the runner sets, a home folder on the tmpfs, nothing from this host.
    const env = valuesOf(args, '-e');
    const names = env.map(kv => kv.split('=')[0]);
    assert.ok(names.every(key => ['HOME', 'NO_UPDATE_NOTIFIER', 'NPM_CONFIG_UPDATE_NOTIFIER', 'NODE_OPTIONS', 'MAISTER_NO_OPEN', 'LANG', 'PLAYWRIGHT_BROWSERS_PATH'].includes(key)), where);
    assert.ok(env.includes('HOME=/tmp'), where);
    assert.ok(!args.some(arg => arg === '--env-file' || arg.startsWith('--env-file=')), where);
    assert.match(args.at(-2), /@sha256:[0-9a-f]{64}$/, `${where}: an image pinned by digest`);
    assert.equal(args.at(-1), `/probes/code/${probe.id}.mjs`, where);
  }
  // A path the runner must never mount, and an image that is not pinned, are refused.
  assert.throws(() => containerArgs(PROBES[0], { ...PATHS, project: '/run/user/1000/docker.sock' }, { images }), /never mount/);
  assert.throws(() => containerArgs(PROBES[0], PATHS, { images: { ...images, node: 'node:24' } }), /not pinned/);
  // The helper that hands files back has no network, a read-only root and only chown's capabilities.
  const helper = helperArgs('/w/code-probes/x', { images });
  assert.deepEqual(valuesOf(helper, '--network'), ['none']);
  assert.ok(helper.includes('--read-only'));
  assert.deepEqual(valuesOf(helper, '--cap-drop'), ['ALL']);
  assert.deepEqual(valuesOf(helper, '--cap-add').sort(), ['CHOWN', 'DAC_OVERRIDE', 'FOWNER']);
  assert.deepEqual(valuesOf(helper, '-v'), ['/w/code-probes/x:/w:rw']);
  // The runner starts a container in one place only, and runs nothing else.
  const source = readFileSync(join(TOOLS, 'probes', 'code-probes.mjs'), 'utf8');
  assert.equal(source.match(/spawnSync\(/g).length, 1, 'one call');
  assert.equal(source.match(/spawnSync\('docker', args/g).length, 1);
  assert.doesNotMatch(source, /\bexecSync|execFileSync|\bspawn\(|[^.]\bexec\(|\bfork\(/);
  assert.match(source, /import \{ spawnSync \} from 'node:child_process';/);
});

test('hostile command samples are read from a data file and fed to the hook on standard input, never placed on a command line', () => {
  assert.equal(SAMPLES_FILE, join(TOOLS, 'probes', 'data', 'guard-samples.json'));
  const data = readSamples();
  const commands = data.samples.filter(sample => typeof sample.command === 'string').map(sample => sample.command);
  assert.ok(commands.length >= 40, 'the samples come from the data file');
  const runs = invocations(data, { node: 'node', plugin: '/plugin' });
  assert.equal(runs.length, data.samples.length);
  runs.forEach((run, at) => {
    const sample = data.samples[at];
    // The same command line for every sample: the node binary and the hook, nothing of the sample.
    assert.deepEqual(run.argv, ['node', `/plugin/${HOOK}`], sample.id);
    if (typeof sample.command === 'string') {
      const input = JSON.parse(run.input);
      assert.equal(input.tool_name, 'Bash', sample.id);
      assert.equal(input.tool_input.command, sample.command, `${sample.id}: the sample is in the standard input`);
    }
  });
  // No sample appears on the container's command line or in the probe script itself.
  const args = containerArgs(PROBES.find(probe => probe.id === 'guard'), PATHS, { name: 'n' }).join('\n');
  const script = readFileSync(join(TOOLS, 'probes', 'code', 'guard.mjs'), 'utf8');
  for (const command of commands) {
    assert.ok(!args.includes(command), `not on the container command line: ${command}`);
    assert.ok(!script.includes(command), `not in the probe script: ${command}`);
  }
});
