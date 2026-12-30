// Adapted from the kit of 2026-12-13: HOME stays the person's, because the `claude` program answers
// with its own sign-in there (as in haiku-probe env.sh); everything OpenCode writes is inside scratch.
import { mkdirSync, cpSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
export const KIT = dirname(dirname(fileURLToPath(import.meta.url)));
export const W = dirname(KIT);
export const OPENCODE_BIN = join(homedir(), '.opencode/bin/opencode');
export const PERSON_CONFIG = join(homedir(), '.config/opencode');
export function assertScratch(p) { p = resolve(p); if (!p.startsWith(W + sep)) throw new Error('outside scratch: ' + p); return p; }
/** root: {base, config}: base holds data/state/cache/tmp, config is XDG_CONFIG_HOME (default base/config). */
export function sandboxEnv(root, from = process.env) {
  const base = assertScratch(root.base), config = assertScratch(root.config ?? join(base, 'config'));
  const env = { PATH: from.PATH, LANG: from.LANG || 'C.UTF-8', HOME: from.HOME, MAISTER_NO_OPEN: '1', OPENSPEC_TELEMETRY: '0', DO_NOT_TRACK: '1',
    XDG_CONFIG_HOME: config, TMPDIR: join(base, 'tmp'), XDG_DATA_HOME: join(base, 'data'), XDG_STATE_HOME: join(base, 'state'), XDG_CACHE_HOME: join(base, 'cache') };
  for (const k of ['TMPDIR', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']) mkdirSync(env[k], { recursive: true });
  return env;
}
export function createProject(folder, env, sample = true) {
  const path = assertScratch(folder);
  if (existsSync(path)) return path;
  if (sample) cpSync(join(KIT, 'sample-project'), path, { recursive: true }); else mkdirSync(path, { recursive: true });
  const git = (...a) => execFileSync('git', ['-C', path, ...a], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '--quiet', '--initial-branch=main'); git('config', 'user.name', 'Live Check'); git('config', 'user.email', 'live-check@example.invalid');
  git('add', '--all'); git('commit', '--quiet', '--allow-empty', '--message=Sample');
  return path;
}
