/**
 * What each host hands the plugin's scripts through the environment, and how a
 * path is quoted in a command the engine prints for that host.
 *
 * One table, `HOST_ENV`, names the variable each host sets for the project
 * directory, its configuration directory, the session's id, the subagent depth
 * and its own process id. Claude Code and Copilot name exactly what the engine
 * read before OpenCode was a host. OpenCode runs the engine from a shell its
 * plugin starts in a background service whose environment is not the
 * project's, so it names only what the Maister plugin sets in that shell
 * (`MAISTER_SESSION_ID`) and nothing else: on OpenCode no script reads a
 * `CLAUDE_*` variable, the project is the working directory and the session's
 * folders are the defaults.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import os from 'node:os';
import path from 'node:path';

import { SHIPPED_HOST } from './host.mjs';

/**
 * The environment variable each host names a value in, by what the value is;
 * null where the host names none.
 */
export const HOST_ENV = {
  claude: {
    projectDir: 'CLAUDE_PROJECT_DIR',
    configDir: 'CLAUDE_CONFIG_DIR',
    sessionId: 'CLAUDE_CODE_SESSION_ID',
    subagentDepth: 'CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH',
    processId: 'CLAUDE_PID',
  },
  // Copilot runs every subagent level under a session of its own, so the run
  // never reads a depth there; the other names are read on Copilot as on Claude Code.
  copilot: {
    projectDir: 'CLAUDE_PROJECT_DIR',
    configDir: 'CLAUDE_CONFIG_DIR',
    sessionId: 'CLAUDE_CODE_SESSION_ID',
    subagentDepth: null,
    processId: 'CLAUDE_PID',
  },
  opencode: {
    projectDir: null,
    configDir: null,
    sessionId: 'MAISTER_SESSION_ID',
    subagentDepth: null,
    processId: null,
  },
};

/**
 * `table`'s entry for `host`. A table with no entry for the host throws, naming
 * the host: a host-keyed answer that fell back to Claude Code's would give a
 * new host Claude Code's behaviour without a word.
 */
export function byHost(table, host = SHIPPED_HOST) {
  if (table === null || typeof table !== 'object' || !Object.hasOwn(table, host)) {
    throw new Error(`no entry for the host "${host}": the table answers ${Object.keys(table ?? {}).join(', ') || 'no host'}`);
  }
  return table[host];
}

/**
 * The value `host` hands the scripts as `key` (one of `HOST_ENV`'s keys), read
 * from `env`; undefined when the host names no variable for it or the variable
 * is not set.
 */
export function hostEnv(key, env = process.env, host = SHIPPED_HOST) {
  const names = byHost(HOST_ENV, host);
  if (!Object.hasOwn(names, key)) throw new Error(`"${key}" is not a value a host hands the scripts: ${Object.keys(names).join(', ')}`);
  return names[key] === null ? undefined : env[names[key]];
}

/** A path in single quotes when it holds whitespace, bare otherwise: how a POSIX shell reads it whole. */
export function singleQuoted(file) {
  return /\s/.test(file) ? `'${file.replace(/'/g, "'\\''")}'` : file;
}

/** What double quotes do not protect in bash or cmd. */
const UNSAFE_IN_DOUBLE = /["$`%!]/;

/**
 * A path as a command the engine prints for `host` carries it: bare when it
 * holds no whitespace, else quoted as one word. Claude Code and Copilot take
 * the single-quoted form. OpenCode takes double quotes, which bash,
 * PowerShell and cmd all read whole; a path that also holds a character double
 * quotes do not protect keeps the single-quoted form, since the engine cannot
 * refuse a project's path — bash and PowerShell still read that whole.
 */
export function quotedPath(file, host = SHIPPED_HOST) {
  return byHost(QUOTING, host)(file);
}

const QUOTING = {
  claude: singleQuoted,
  copilot: singleQuoted,
  opencode: file => (!/\s/.test(file) ? file : UNSAFE_IN_DOUBLE.test(file) ? singleQuoted(file) : `"${file}"`),
};

/**
 * The folder names OpenCode reads a project's or the operator's own agents,
 * skills and commands from, under `.opencode/` and its user folder: both
 * spellings are read.
 */
export const OPENCODE_FOLDERS = { agents: ['agent', 'agents'], skills: ['skill', 'skills'], commands: ['command', 'commands'] };

/** OpenCode's user folder: `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode`. */
export function opencodeUserDir(env = process.env) {
  const base = env.XDG_CONFIG_HOME;
  return typeof base === 'string' && base !== ''
    ? path.join(path.resolve(base), 'opencode')
    : path.join(os.homedir(), '.config', 'opencode');
}
