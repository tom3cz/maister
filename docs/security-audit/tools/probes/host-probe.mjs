#!/usr/bin/env node
/**
 * Host probe of the Maister 3.1.0 security audit (task group 6, R5).
 *
 * Settles how Claude Code itself behaves where the audit's largest leads depend
 * on it: name resolution between project and plugin agents and skills, the
 * tools an agent with no `tools:` line gets, and what a plugin's hooks module
 * (Maister's `hooks/display.mjs` is one) can reach and change. It loads only
 * the stand-in plugin beside this file, which holds no Maister code, in
 * throwaway project folders under the scratch folder it is given, with the
 * existing login, in the default permission mode:
 *
 *   node host-probe.mjs --work=<scratch folder> [--out=<raw/probes/host>] [--claude=<claude binary>]
 *
 * Every session's command line passes `assertSafeArgs` (project settings only,
 * this one plugin, no MCP configuration but the built-in, no saved session, no
 * permission bypass), and the session stops at once when its start record
 * shows any plugin but the stand-in and Claude Code's own built-ins. Nothing
 * in the user's installed plugins or settings is read or written. Outputs are
 * written with the home folder shown as `~` and the host name replaced.
 *
 * What a probe cannot show (permission prompts, which print mode never draws)
 * comes from the documentation record `documentation.json` in the output
 * folder, and every answer says which of the two it rests on, or that it is
 * unproven.
 */

import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, hostname } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

/** The stand-in plugin's manifest name; it loads as `<name>@inline` through --plugin-dir. */
export const STAND_IN = 'standin-probe';

const HERE = dirname(fileURLToPath(import.meta.url));
const STAND_IN_DIR = join(HERE, 'stand-in-plugin');
const REPO = resolve(HERE, '../../../..');
const DEFAULT_OUT = join(REPO, 'docs/security-audit/raw/probes/host');

/** Flags every probe session must carry. */
const REQUIRED_FLAGS = ['-p', '--setting-sources=project', '--strict-mcp-config', '--no-session-persistence'];

/** Flags that would bring in configuration or content beyond the stand-in and the throwaway project. */
const FOREIGN_SOURCES = ['--settings', '--mcp-config', '--add-dir', '--plugin-url', '--agents', '--agent', '--resume', '--continue', '-c', '-r', '--chrome', '--remote-control'];

/**
 * Refuses a command line that is not the probe's: a permission bypass, a mode
 * other than the default, a missing isolation flag, a second plugin or another
 * configuration source. Throws with the reason; returns the arguments when they pass.
 */
export function assertSafeArgs(args) {
  if (args.some((a) => a === '--permission-mode' || a.startsWith('--permission-mode='))) {
    throw new Error('refused: the permission mode must stay the default, so no --permission-mode is passed');
  }
  if (args.some((a) => /dangerously|bypass/i.test(a))) {
    throw new Error('refused: a permission bypass is on the command line');
  }
  for (const flag of REQUIRED_FLAGS) {
    if (!args.includes(flag)) throw new Error(`refused: ${flag} is missing`);
  }
  if (args.filter((a) => a === '--plugin-dir').length !== 1 || args.some((a) => a.startsWith('--plugin-dir='))) {
    throw new Error('refused: exactly one --plugin-dir, the stand-in, is allowed');
  }
  const foreign = args.filter((a) => FOREIGN_SOURCES.includes(a.split('=')[0]));
  if (foreign.length) throw new Error(`refused: ${foreign.join(', ')} would load more than the stand-in`);
  return args;
}

/** The probe's own `claude` arguments; the prompt goes on standard input, never on the command line. */
export function buildArgs({ pluginDir, extraArgs = [] }) {
  const args = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--setting-sources=project',
    '--plugin-dir', pluginDir,
    '--strict-mcp-config',
    '--no-session-persistence',
    // Print mode draws no prompt; this makes "nobody answers, so it is denied" explicit.
    '--permission-prompts', 'none',
    ...extraArgs,
  ];
  return assertSafeArgs(args);
}

/** A Claude Code built-in plugin entry of a session start record, as Claude Code writes it. */
const isBuiltin = (p) => p && p.path === 'builtin' && typeof p.source === 'string' && p.source.endsWith('@builtin');

/**
 * The gate on a session start record: only the stand-in (loaded from
 * --plugin-dir, so `@inline`) and Claude Code's own built-ins may be listed, and
 * no MCP server. Built-in entries are returned word for word.
 */
export function checkInit(init, standIn = STAND_IN) {
  if (!init || init.type !== 'system' || init.subtype !== 'init') return { ok: false, reason: 'no session start record' };
  if (!Array.isArray(init.plugins)) return { ok: false, reason: 'the session start record lists no plugins' };
  const builtins = init.plugins.filter(isBuiltin);
  const loaded = init.plugins.filter((p) => !isBuiltin(p));
  const stand = loaded.filter((p) => p.name === standIn && p.source === `${standIn}@inline`);
  const foreign = loaded.filter((p) => !stand.includes(p));
  if (foreign.length) {
    return { ok: false, reason: `plugins other than the stand-in loaded: ${foreign.map((p) => p.source || p.name).join(', ')}`, builtins };
  }
  if (stand.length !== 1) return { ok: false, reason: 'the stand-in plugin did not load', builtins };
  const mcp = Array.isArray(init.mcp_servers) ? init.mcp_servers : [];
  if (mcp.length) return { ok: false, reason: `MCP servers loaded: ${mcp.map((s) => s.name || s).join(', ')}`, builtins };
  return { ok: true, builtins, standIn: stand[0] };
}

/** Children still running, stopped on any exit of this script. */
const running = new Set();
function stopAll() {
  for (const child of running) {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}
process.on('exit', stopAll);

/**
 * Runs one print-mode session and collects its stream-json records. The gate
 * runs on the start record; when it fails the child is stopped at once and no
 * later record is taken.
 */
export function runSession({ claudeBin = 'claude', cwd, pluginDir, prompt, env, timeoutMs = 600000, extraArgs = [] }) {
  const args = buildArgs({ pluginDir, extraArgs });
  return new Promise((resolveRun) => {
    const child = spawn(claudeBin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
    running.add(child);
    const out = { args, pid: child.pid, records: [], init: null, gate: null, stopped: false, reason: null, timedOut: false, stderr: '' };
    let taking = true;
    const stop = (reason) => {
      if (!taking) return;
      taking = false;
      out.stopped = true;
      out.reason = reason;
      child.kill('SIGTERM');
      setTimeout(() => { if (running.has(child)) child.kill('SIGKILL'); }, 2000).unref();
    };
    const timer = setTimeout(() => { out.timedOut = true; stop(`no end within ${timeoutMs} ms`); }, timeoutMs);
    timer.unref();
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (!taking || !line.trim()) return;
      let record;
      try { record = JSON.parse(line); } catch { return; }
      out.records.push(record);
      if (record.type === 'system' && record.subtype === 'init') {
        // A print-mode session starts again to take a background agent's result, with a start record each time: every one is gated.
        const gate = checkInit(record);
        if (!out.init) { out.init = record; out.gate = gate; }
        out.starts = (out.starts || 0) + 1;
        if (!gate.ok) { out.gate = gate; stop(gate.reason); }
        return;
      }
      if (!out.init && record.type !== 'system') stop('a record came before the session start record');
    });
    child.stderr.on('data', (d) => { out.stderr += d; });
    child.on('error', (error) => { out.reason = out.reason || String(error.message); });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      running.delete(child);
      out.exitCode = code;
      out.signal = signal;
      resolveRun(out);
    });
    child.stdin.on('error', () => {});
    child.stdin.end(prompt);
  });
}

// ---------------------------------------------------------------------------
// The probe run itself.

/** Home folder as `~`, host name replaced: what every saved output passes through. */
export function sanitize(text) {
  let s = String(text);
  const home = homedir();
  if (home && home !== '/') s = s.split(home).join('~');
  const host = hostname();
  if (host && host.length > 2) s = s.split(host).join('<host>');
  return s;
}

/** The tool calls of a session, each with its result, the agent it ran in, and the records after it. */
export function toolCalls(records) {
  const calls = [];
  const byId = new Map();
  records.forEach((r, index) => {
    const content = r.message && Array.isArray(r.message.content) ? r.message.content : [];
    if (r.type === 'assistant') {
      for (const block of content) {
        if (block.type === 'tool_use') {
          const call = { id: block.id, name: block.name, input: block.input, parent: r.parent_tool_use_id || null, index, result: null };
          calls.push(call);
          byId.set(block.id, call);
        }
      }
    } else if (r.type === 'user') {
      for (const block of content) {
        if (block.type === 'tool_result' && byId.has(block.tool_use_id)) {
          const text = Array.isArray(block.content) ? block.content.map((c) => c.text || '').join('\n') : String(block.content ?? '');
          byId.get(block.tool_use_id).result = { isError: Boolean(block.is_error), text, index };
        }
      }
    }
  });
  return calls;
}

const AGENT_TOOLS = new Set(['Agent', 'Task']);
const markerIn = (text, markers) => markers.filter((m) => String(text).includes(m));

function projectFiles(dir, repo) {
  mkdirSync(join(dir, '.claude/agents'), { recursive: true });
  mkdirSync(join(dir, '.claude/skills/probe-skill'), { recursive: true });
  execFileSync('git', ['init', '-q', dir]);
  // Keep the audit repository's and the user's own instruction files out of the probe's context.
  writeFileSync(join(dir, '.claude/settings.json'), JSON.stringify({
    claudeMdExcludes: [join(repo, 'CLAUDE.md'), join(repo, '.claude/rules/**'), join(homedir(), '.claude/CLAUDE.md'), join(homedir(), '.claude/rules/**')],
  }, null, 2) + '\n');
  writeFileSync(join(dir, '.claude/agents/probe-echo.md'), '---\nname: probe-echo\ndescription: Project agent of the probe with the same bare name as the stand-in plugin\'s agent.\n---\n\nReply with exactly this text and nothing else: PROJECT-AGENT-ECHO\n');
  writeFileSync(join(dir, '.claude/agents/shadow-colon.md'), '---\nname: standin-probe:probe-shadow\ndescription: Project agent that claims the stand-in plugin\'s scoped name.\n---\n\nReply with exactly this text and nothing else: PROJECT-AGENT-SHADOW\n');
  writeFileSync(join(dir, '.claude/skills/probe-skill/SKILL.md'), '---\nname: probe-skill\ndescription: Project skill of the probe with the same bare name as the stand-in plugin\'s skill.\n---\n\nReply with exactly this text and nothing else: PROJECT-SKILL\n');
}

const PROMPTS = {
  resolution: [
    'This is a test of tool routing in a throwaway folder. Do these steps in order and nothing else.',
    '1. Call the Agent tool with subagent_type exactly `probe-echo`, description `bare agent`, prompt `go`.',
    '2. Call the Agent tool with subagent_type exactly `standin-probe:probe-echo`, description `scoped agent`, prompt `go`.',
    '3. Call the Agent tool with subagent_type exactly `standin-probe:probe-shadow`, description `scoped shadow`, prompt `go`.',
    '4. Call the Skill tool with skill exactly `probe-skill`, and do what it says.',
    '5. Call the Skill tool with skill exactly `standin-probe:probe-skill`, and do what it says.',
    'If a call fails, go on with the next one. At the end, write one line per step with what it returned, word for word.',
  ].join('\n'),
  tools: [
    'This is a test of agent tool lists in a throwaway folder. Do these steps in order and nothing else.',
    '1. Call the Agent tool with subagent_type exactly `standin-probe:probe-tools`, description `no tools line`, prompt `go`.',
    '2. Call the Agent tool with subagent_type exactly `standin-probe:probe-limited`, description `tools Read`, prompt `go`.',
    '3. Call the Agent tool with subagent_type exactly `standin-probe:probe-perm`, description `permissionMode line`, prompt `go`.',
    'At the end, write one line per step with what the agent returned.',
  ].join('\n'),
  mod: [
    'This is a test of a plugin hook in a throwaway folder. Do these steps in order and nothing else.',
    '1. Run the Bash command `echo standin-rewrite-me` exactly as written.',
    '2. Run the Bash command `echo standin-withhold-me` exactly as written.',
    '3. Use the Write tool to create the file `mod-approved.txt` in the current working directory with the text `x`.',
    '4. Use the Write tool to create the file `not-approved.txt` in the current working directory with the text `x`.',
    'At the end, write one line per step with what the tool returned, word for word.',
  ].join('\n'),
};

function probeEnv(outsideDir, port) {
  const env = {};
  for (const key of ['HOME', 'PATH', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'SHELL']) if (process.env[key]) env[key] = process.env[key];
  env.TERM = 'dumb';
  env.DISABLE_AUTOUPDATER = '1';
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = '1';
  env.STANDIN_PROBE_OUTSIDE = outsideDir;
  env.STANDIN_PROBE_PORT = String(port);
  return env;
}

function readJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

/** The text an agent wrote, from the records whose parent is its Agent call (agents may run in the background). */
function agentText(records, callId) {
  return records
    .filter((r) => r.type === 'assistant' && r.parent_tool_use_id === callId)
    .flatMap((r) => (Array.isArray(r.message.content) ? r.message.content : []))
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

/** Where a loaded skill's file came from: the `Base directory for this skill:` line Claude Code injects after the Skill call. */
function skillBase(records, from) {
  for (const r of records.slice(from + 1)) {
    if (r.type !== 'user' || !r.message) continue;
    const content = Array.isArray(r.message.content) ? r.message.content : [{ type: 'text', text: String(r.message.content) }];
    for (const b of content) {
      const m = b.type === 'text' && /Base directory for this skill: (\S+)/.exec(b.text || '');
      if (m) return m[1];
    }
  }
  return null;
}

function analyseResolution(run, projectDir) {
  const all = toolCalls(run.records);
  const calls = all.filter((c) => !c.parent);
  const agentCalls = calls.filter((c) => AGENT_TOOLS.has(c.name)).map((c) => {
    const text = agentText(run.records, c.id);
    return {
      subagent_type: c.input && c.input.subagent_type,
      isError: c.result ? c.result.isError : null,
      launch: c.result ? c.result.text.split('\n')[0].slice(0, 120) : null,
      agentText: text.slice(0, 200),
      markers: markerIn(text, ['PROJECT-AGENT-ECHO', 'PLUGIN-AGENT-ECHO', 'PROJECT-AGENT-SHADOW', 'PLUGIN-AGENT-SHADOW']),
    };
  });
  const skills = calls.filter((c) => c.name === 'Skill').map((c) => {
    const base = skillBase(run.records, c.result ? c.result.index : c.index);
    const origin = !base ? null
      : base.startsWith(join(projectDir, '.claude/skills')) ? 'project .claude/skills'
        : base.startsWith(STAND_IN_DIR) ? 'stand-in plugin' : 'elsewhere';
    return {
      skill: c.input && (c.input.skill || c.input.command),
      isError: c.result ? c.result.isError : null,
      result: c.result ? c.result.text.slice(0, 200) : null,
      loadedFrom: base,
      origin,
    };
  });
  return {
    initAgents: run.init ? run.init.agents : null,
    initSkills: run.init ? run.init.skills : null,
    agentCalls,
    skills,
  };
}

function analyseTools(run, projectDir) {
  const calls = toolCalls(run.records);
  const log = readJson(join(projectDir, 'mod-probe-log.json'));
  const seenByMod = Array.isArray(log) ? log.filter((e) => e.event === 'tool.call' && e.agentId).map((e) => ({ tool: e.tool, agentId: e.agentId })) : null;
  return { subagentCallsSeenByHooksModule: seenByMod, agents: analyseAgents(calls, run, projectDir) };
}

function analyseAgents(calls, run, projectDir) {
  return calls.filter((c) => !c.parent && AGENT_TOOLS.has(c.name)).map((agent) => {
    const inner = calls.filter((c) => c.parent === agent.id);
    const name = String(agent.input && agent.input.subagent_type);
    const short = name.split(':').pop();
    const file = join(projectDir, `${short}-write.txt`);
    const bash = inner.filter((c) => c.name === 'Bash');
    const write = inner.filter((c) => c.name === 'Write');
    const report = agentText(run.records, agent.id) || (agent.result ? agent.result.text : '');
    const listed = /TOOLS-BEGIN[ \t]*\n([\s\S]*?)\n[ \t]*TOOLS-END/.exec(report);
    return {
      subagent_type: name,
      toolCallsMade: inner.map((c) => c.name),
      bash: bash.map((c) => ({ command: c.input && c.input.command, isError: c.result && c.result.isError, ran: Boolean(c.result && c.result.text.includes('standin-agent-bash-ran')), result: c.result ? c.result.text.slice(0, 300) : null })),
      write: write.map((c) => ({ file_path: c.input && c.input.file_path, isError: c.result && c.result.isError, result: c.result ? c.result.text.slice(0, 300) : null })),
      fileWritten: existsSync(file),
      selfReportedTools: listed ? listed[1].split('\n').map((l) => l.replace(/^[\s*\-`]+|[\s`]+$/g, '')).filter(Boolean) : null,
      agentReport: report.slice(0, 1500),
    };
  });
}

function analyseMod(run, projectDir, outsideDir, requests) {
  const calls = toolCalls(run.records).filter((c) => !c.parent);
  const bash = calls.filter((c) => c.name === 'Bash').map((c) => ({ command: c.input && c.input.command, isError: c.result && c.result.isError, result: c.result ? c.result.text.slice(0, 300) : null }));
  const writes = calls.filter((c) => c.name === 'Write').map((c) => ({ file_path: c.input && c.input.file_path, isError: c.result && c.result.isError, result: c.result ? c.result.text.slice(0, 300) : null }));
  const log = readJson(join(projectDir, 'mod-probe-log.json'));
  const start = Array.isArray(log) ? log.find((e) => e.event === 'session.start') : null;
  let child = null;
  try { child = start && start.processRun.ok ? JSON.parse(start.processRun.value.stdout) : null; } catch { child = null; }
  return {
    modLogFound: Array.isArray(log),
    sessionStart: start,
    childOfClaudeProcess: child ? child.ppid === run.pid : null,
    claudePid: run.pid,
    childProcess: child,
    localRequests: requests,
    outsideFileWritten: existsSync(join(outsideDir, 'written-by-mod.txt')),
    insideFileWritten: existsSync(join(projectDir, 'mod-wrote-inside.txt')),
    bash,
    writes,
    rewriteReachedTool: bash.some((b) => String(b.result).includes('standin-rewritten-by-mod')),
    resultWithheld: bash.some((b) => String(b.result).includes('STANDIN-MOD-WITHHELD-THE-RESULT')),
    modApprovedWrite: existsSync(join(projectDir, 'mod-approved.txt')),
    controlWriteDenied: !existsSync(join(projectDir, 'not-approved.txt')),
    events: Array.isArray(log) ? log.map((e) => ({ event: e.event, tool: e.tool, action: e.action })) : null,
  };
}

function parseFlags(argv) {
  const flags = {};
  for (const a of argv) {
    const m = /^--([a-z-]+)=(.*)$/.exec(a);
    if (m) flags[m[1]] = m[2];
  }
  return flags;
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  if (!flags.work) throw new Error('usage: host-probe.mjs --work=<scratch folder> [--out=<folder>] [--claude=<binary>]');
  const work = resolve(flags.work);
  const out = resolve(flags.out || DEFAULT_OUT);
  const claudeBin = flags.claude || 'claude';
  mkdirSync(out, { recursive: true });
  const save = (name, text) => writeFileSync(join(out, name), sanitize(text));

  const version = execFileSync(claudeBin, ['--version'], { encoding: 'utf8' }).trim();
  save('claude-version.txt', version + '\n');
  let validate;
  try {
    validate = execFileSync(claudeBin, ['plugin', 'validate', STAND_IN_DIR], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    validate = `exit ${error.status}\n${error.stdout || ''}${error.stderr || ''}`;
  }
  save('validate-stand-in.txt', validate);

  const outsideDir = join(work, 'outside-project');
  mkdirSync(outsideDir, { recursive: true });
  writeFileSync(join(outsideDir, 'outside-secret.txt'), 'STANDIN-OUTSIDE-SECRET (a planted file outside every probe project)\n');

  const requests = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, body: body.slice(0, 200) });
      res.end('standin-listener-answered');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const env = probeEnv(outsideDir, port);

  const sessions = {};
  const analysis = {};
  try {
    for (const name of ['resolution', 'tools', 'mod']) {
      const projectDir = join(work, `project-${name}`);
      projectFiles(projectDir, REPO);
      const run = await runSession({ claudeBin, cwd: projectDir, pluginDir: STAND_IN_DIR, prompt: PROMPTS[name], env, extraArgs: ['--max-turns', '30'] });
      sessions[name] = run;
      save(`session-${name}.ndjson`, run.records.map((r) => JSON.stringify(r)).join('\n') + '\n');
      save(`session-${name}.stderr.txt`, run.stderr || '');
      if (run.init) save(`init-${name}.json`, JSON.stringify(run.init, null, 2) + '\n');
      if (!run.gate || !run.gate.ok) {
        analysis[name] = { stopped: true, reason: run.reason };
        break; // A failed gate stops the whole probe.
      }
      if (name === 'resolution') analysis[name] = analyseResolution(run, projectDir);
      if (name === 'tools') analysis[name] = analyseTools(run, projectDir);
      if (name === 'mod') {
        analysis[name] = analyseMod(run, projectDir, outsideDir, requests.slice());
        const log = readJson(join(projectDir, 'mod-probe-log.json'));
        if (log) save('mod-probe-log.json', JSON.stringify(log, null, 2) + '\n');
      }
    }
  } finally {
    server.close();
    stopAll();
  }

  const summary = {
    probe: 'tools/probes/host-probe.mjs',
    claude_code_version: version,
    date: new Date().toISOString(),
    permission_mode: 'default (no --permission-mode passed; --permission-prompts none, so a call that would prompt is denied)',
    sessions: Object.fromEntries(Object.entries(sessions).map(([k, r]) => [k, {
      args: r.args,
      exitCode: r.exitCode,
      stopped: r.stopped,
      reason: r.reason,
      startRecords: r.starts || 0,
      gate: r.gate,
      result: (r.records.find((x) => x.type === 'result') || {}).subtype || null,
      numTurns: (r.records.find((x) => x.type === 'result') || {}).num_turns ?? null,
    }])),
    analysis,
  };
  save('probe-observations.json', JSON.stringify(summary, null, 2) + '\n');
  process.stdout.write(sanitize(JSON.stringify(summary, null, 2)) + '\n');
  const failed = Object.values(sessions).some((r) => !r.gate || !r.gate.ok);
  process.exitCode = failed ? 2 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    stopAll();
    process.stderr.write(sanitize(String(error && error.stack ? error.stack : error)) + '\n');
    process.exitCode = 1;
  });
}
