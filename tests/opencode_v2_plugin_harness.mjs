// Harness for the generated Maister OpenCode V2 plugin, driven by tests/test_opencode_v2_plugin.py.
// Not a `*.test.mjs` file, so `node --test` discovery never picks it up.
//
//   node tests/opencode_v2_plugin_harness.mjs <plugin index.ts> <work folder>   (scenario JSON on stdin)
//
// It strips the plugin's types with `module.stripTypeScriptTypes`, writes the result to
// <work folder>/config/plugins/maister-compatibility/plugin.mjs, the place an installed plugin has in an
// OpenCode configuration folder, beside a stub `@opencode/plugin` (`Plugin.define` returns its argument),
// imports it and runs `setup` against a fake `ctx` that records every hook. The scenario then
// drives those hooks and the event stream, and the harness prints one JSON object:
//   { setup: "ok" | "failed", setupError?, hooks: [registration order], logs: [console.error lines],
//     results: [one per step] }
//
// The plugin's module-level `timers` object (its timer) is replaced by a fake one: the
// clock starts at the real time, and only the `advance` step moves it and fires due timers.
//
// Scenario: { project?: folder for ctx.location.directory, failHooks?: [hook names whose
// registration throws], echoPrompts?: false to stop the fake ctx.session.prompt from streaming
// the session.inbox.enqueued and session.execution.started events OpenCode sends for a prompt
// (it streams them by default, before the call resolves, as the race the plugin must survive),
// steps: [...] }. Hook names: permission.evaluate, session.context, session.compaction,
// shell.create.before, tool.execute.before, tool.execute.after, event.subscribe. Steps:
//   { op: "event", type, data }                       push one event to the stream (session.skill.activated and a
//                                                     session.inbox.enqueued with attached skills included);
//                                                     result null
//   { op: "context", sessionID, agent, messages? }    run the context hooks on the session's messages
//                                                     ({ id, role, content: [{ type, text }] }, default none);
//                                                     result: pushed texts
//   { op: "compaction", sessionID, messages? }        run the compaction hooks; result: pushed texts
//   { op: "shell", command, timeout }                 run create.before; result: { timeout }
//   { op: "tool", sessionID, agent?, tool, input, status?, during?: [steps] }
//                                                     run the tool hooks of one call: execute.before, then the
//                                                     `during` steps (what the call does), then execute.after
//                                                     with status (default "completed"); result: the results
//                                                     of the `during` steps
//   { op: "permission", sessionID, agent, action, resources }   result: { effect, message }
//   { op: "touch", path, offsetSeconds, content? }    write the project file (if missing, or always when
//                                                     content is given), set its mtime to the fake
//                                                     clock + offsetSeconds; result null
//   { op: "remove", path }                            delete the project file; result null
//   { op: "prompts" }                                 result: every ctx.session.prompt call so far
//   { op: "advance", seconds }                        move the fake clock on, firing each timer that falls
//                                                     due, in order; result: the number of timers fired

import { mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync, existsSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [pluginPath, workFolder] = process.argv.slice(2);
if (!pluginPath || !workFolder) {
  console.error('usage: node opencode_v2_plugin_harness.mjs <plugin index.ts> <work folder>');
  process.exit(2);
}

const scenario = JSON.parse(readFileSync(0, 'utf8') || '{}');
const failHooks = new Set(scenario.failHooks ?? []);
const project = scenario.project ? resolve(scenario.project) : resolve(workFolder);

// The stub package and the type-stripped plugin.
const stub = join(workFolder, 'node_modules', '@opencode', 'plugin');
mkdirSync(stub, { recursive: true });
writeFileSync(join(stub, 'package.json'), JSON.stringify({ name: '@opencode/plugin', type: 'module', main: 'index.mjs' }));
writeFileSync(join(stub, 'index.mjs'), 'export const Plugin = { define: (definition) => definition };\n');
const stripped = join(workFolder, 'config', 'plugins', 'maister-compatibility', 'plugin.mjs');
mkdirSync(dirname(stripped), { recursive: true });
let source = stripTypeScriptTypes(readFileSync(pluginPath, 'utf8'));
// Reach the module-level `timers` object without a named export in the plugin itself.
if (/^const timers = /m.test(source)) source += '\nexport { timers as __maisterTimers };\n';
writeFileSync(stripped, source);

// The fake clock and timer.
let clock = Date.now();
let nextTimer = 1;
const pending = new Map();
const fakeTimers = {
  setTimeout: (run, ms) => { const id = nextTimer++; pending.set(id, { at: clock + Math.max(0, ms ?? 0), run }); return id; },
  clearTimeout: (id) => { pending.delete(id); },
};

// Plugin log lines (console.error) are recorded, not printed.
const logs = [];
console.error = (...parts) => { logs.push(parts.map(String).join(' ')); };

// The fake ctx.
const hooks = [];
const handlers = {};
const register = (name) => async (fn) => {
  if (failHooks.has(name)) throw new Error(`harness: ${name} refused`);
  hooks.push(name);
  (handlers[name] ??= []).push(fn);
  return { dispose() {} };
};

const queue = [];
let waiting = null;
const stream = {
  next() {
    if (queue.length) return Promise.resolve({ value: queue.shift(), done: false });
    return new Promise((res) => { waiting = res; });
  },
  return() { return Promise.resolve({ value: undefined, done: true }); },
  [Symbol.asyncIterator]() { return this; },
};
const pushEvent = (value) => {
  if (waiting) { const res = waiting; waiting = null; res({ value, done: false }); } else queue.push(value);
};

const prompts = [];
let calls = 0;
const echoPrompts = scenario.echoPrompts !== false;
const ctx = {
  location: { directory: project },
  permission: { hook: (name, fn) => register(`permission.${name}`)(fn) },
  session: {
    hook: (name, fn) => register(`session.${name}`)(fn),
    prompt: async (input) => {
      prompts.push(input);
      const id = `msg_harness_${prompts.length}`;
      if (echoPrompts) {
        pushEvent({ type: 'session.inbox.enqueued', data: { sessionID: input?.sessionID, inboxID: id,
          item: { type: 'user', payload: { text: input?.text }, delivery: 'steer' } } });
        pushEvent({ type: 'session.execution.started', data: { sessionID: input?.sessionID } });
      }
      return { id, sessionID: input?.sessionID, time: { created: clock }, type: 'user', payload: { text: input?.text }, delivery: 'steer' };
    },
  },
  shell: { hook: (name, fn) => register(`shell.${name}`)(fn) },
  tool: { hook: (name, fn) => register(`tool.${name}`)(fn) },
  event: {
    subscribe() {
      if (failHooks.has('event.subscribe')) throw new Error('harness: event.subscribe refused');
      hooks.push('event.subscribe');
      return stream;
    },
  },
};

// Lets the plugin's event loop take every queued event.
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((res) => setImmediate(res)); };

const run = async (name, event) => {
  for (const fn of handlers[name] ?? []) await fn(event);
  return event;
};

const texts = (event) => event.system.map((part) => part.text);

const steps = {
  async event(step) { pushEvent({ type: step.type, data: step.data }); await settle(); return null; },
  async context(step) {
    const event = { sessionID: step.sessionID, agent: step.agent, system: [], messages: step.messages ?? [], tools: [], options: step.options ?? {} };
    const given = texts(await run('session.context', event));
    return step.options ? { given, options: event.options } : given;
  },
  async compaction(step) {
    const event = { sessionID: step.sessionID, system: [], messages: step.messages ?? [], options: step.options ?? {} };
    const given = texts(await run('session.compaction', event));
    return step.options ? { given, options: event.options } : given;
  },
  async shell(step) {
    const event = { command: step.command, cwd: project, timeout: step.timeout, shell: '/bin/bash', env: {} };
    return { timeout: (await run('shell.create.before', event)).timeout };
  },
  async tool(step) {
    // The payload OpenCode 2.5.1's tool hooks were probed to carry.
    const call = { tool: step.tool, sessionID: step.sessionID, agent: step.agent ?? 'build',
      messageID: 'msg_tool', id: `call_${++calls}`, input: step.input ?? {} };
    await run('tool.execute.before', { ...call });
    const results = [];
    for (const inner of step.during ?? []) results.push(await steps[inner.op](inner));
    await run('tool.execute.after', { ...call, status: step.status ?? 'completed' });
    return results;
  },
  async permission(step) {
    const event = { sessionID: step.sessionID, agent: step.agent, action: step.action, resources: step.resources ?? ['*'], effect: 'allow' };
    const out = await run('permission.evaluate', event);
    return { effect: out.effect, message: out.message ?? null };
  },
  async touch(step) {
    const path = join(project, step.path);
    mkdirSync(dirname(path), { recursive: true });
    if (step.content !== undefined || !existsSync(path)) writeFileSync(path, step.content ?? '');
    const at = new Date(clock + (step.offsetSeconds ?? 0) * 1000);
    utimesSync(path, at, at);
    return null;
  },
  async remove(step) { rmSync(join(project, step.path), { force: true }); return null; },
  async prompts() { return prompts.slice(); },
  async advance(step) {
    const until = clock + (step.seconds ?? 0) * 1000;
    let fired = 0;
    for (;;) {
      let due = null;
      for (const [id, timer] of pending) if (timer.at <= until && (!due || timer.at < due[1].at)) due = [id, timer];
      if (!due) break;
      pending.delete(due[0]);
      clock = due[1].at;
      due[1].run();
      fired += 1;
      await settle();
    }
    clock = until;
    await settle();
    return fired;
  },
};

const out = { setup: 'ok', hooks, logs, results: [] };
let dispose = null;
try {
  const module = await import(pathToFileURL(stripped).href);
  if (module.__maisterTimers) Object.assign(module.__maisterTimers, fakeTimers);
  dispose = await module.default.setup(ctx);
} catch (error) {
  out.setup = 'failed';
  out.setupError = String(error?.message ?? error);
}
if (out.setup === 'ok') {
  await settle();
  for (const step of scenario.steps ?? []) {
    const handler = steps[step.op];
    if (!handler) throw new Error(`harness: unknown step ${step.op}`);
    out.results.push(await handler(step));
  }
}
if (typeof dispose === 'function') dispose();
process.stdout.write(JSON.stringify(out));
process.exit(0);
