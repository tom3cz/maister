#!/usr/bin/env node
/**
 * A stand-in for OpenCode, used by the conversion script before it writes the bundle. It copies the
 * finished plugin folder to a path with a space, registers that copy the way OpenCode would, and
 * fails when a registry entry is not registered, when the plugin logs a problem, when a registered
 * text or the session rules still name the plugin's folder by a variable, or when one engine command
 * does not run from the copy. It is not shipped.
 *
 *   usage: node stand-in.mjs PLUGIN_FOLDER EMPTY_FOLDER
 *
 * The caller gives it a home folder of its own, so no configuration of the person is read. No
 * OpenCode is started and no model is called.
 *
 * Output: one `FAIL: <reason>` line per finding. Exit 1 when there is one, 0 when there is none, 2
 * on a usage error. Zero dependencies, `node:` builtins only, Node >= 20.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** A path variable that nothing fills any more once a text is registered. */
const UNFILLED = /<plugin[ _]root>|CLAUDE_PLUGIN_ROOT|@MAISTER_PLACEHOLDER@/;

/** The one module OpenCode serves itself; `define` returns what it is given, as OpenCode's does. */
const HOST_MODULE = 'export const Plugin = { define: definition => definition };\n';

/** A new agent as OpenCode's draft makes one. */
const emptyAgent = id => ({ id, name: id, mode: 'primary', hidden: false, permissions: [] });

/** What the plugin touches of OpenCode: the drafts, the hooks, the events and the prompt. */
function standIn(project) {
  const host = { skills: new Map(), agents: new Map(), commands: new Map(), hooks: new Map(), prompts: [] };
  const transform = draft => async edit => { edit(draft); return { dispose() {} }; };
  const hook = kind => async (name, fn) => { host.hooks.set(`${kind}.${name}`, fn); };
  host.ctx = {
    location: { directory: project },
    skill: { transform: transform({ list: () => [...host.skills.values()], add: info => host.skills.set(info.id, info) }) },
    agent: {
      transform: transform({
        list: () => [...host.agents.values()],
        update: (id, edit) => {
          const agent = host.agents.get(id) ?? emptyAgent(id);
          edit(agent);
          host.agents.set(id, agent);
        },
      }),
    },
    command: { transform: transform({ add: command => host.commands.set(command.name, command) }) },
    tool: { hook: hook('tool') },
    permission: { hook: hook('permission') },
    shell: { hook: hook('shell') },
    session: { hook: hook('session'), prompt: async request => { host.prompts.push(request); } },
    // A stream that never brings an event.
    event: { subscribe: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) }) },
  };
  return host;
}

/** Every text the registered plugin gives a session, by what holds it. */
async function textsOf(host) {
  const texts = new Map();
  for (const skill of host.skills.values()) texts.set(`skill ${skill.id}`, skill.content);
  for (const agent of host.agents.values()) texts.set(`agent ${agent.id}`, agent.system);
  for (const command of host.commands.values()) {
    await command.execute({ sessionID: 'ses_check', prompt: { text: '' } });
    texts.set(`command ${command.name}`, host.prompts.pop()?.text);
  }
  // The session rules: added for a main session that uses this version, as a run of its command shows.
  const work = host.prompts.length === 0 && texts.get('command maister3-work');
  const request = { sessionID: 'ses_check', agent: 'build', system: [], options: {}, tools: {}, messages: [{ id: 'msg_1', role: 'user', content: [{ type: 'text', text: work || '' }] }] };
  await host.hooks.get('session.context')?.(request);
  texts.set('the session rules', request.system.map(part => part.text).join('\n'));
  return texts;
}

async function check(plugin, scratch) {
  const failures = [];
  const base = path.join(scratch, 'a folder with a space');
  const copy = path.join(base, 'plugins', 'maister3');
  fs.cpSync(plugin, copy, { recursive: true });
  const served = path.join(base, 'node_modules', '@opencode', 'plugin');
  fs.mkdirSync(served, { recursive: true });
  fs.writeFileSync(path.join(served, 'package.json'), JSON.stringify({ name: '@opencode/plugin', type: 'module', exports: './index.mjs' }));
  fs.writeFileSync(path.join(served, 'index.mjs'), HOST_MODULE);

  const load = relative => import(pathToFileURL(path.join(copy, relative)).href);
  const { PROJECT_DIR, pluginRootLine } = await load('lib/host-env.mjs');
  const project = path.join(scratch, 'project');
  fs.mkdirSync(path.join(project, PROJECT_DIR, 'tasks'), { recursive: true });

  const host = standIn(project);
  const logged = console.error;
  console.error = (...args) => { failures.push(`the plugin logged: ${args.join(' ')}`); };
  let dispose;
  let texts;
  try {
    const { default: entry } = await load('plugin.mjs');
    dispose = await entry.setup(host.ctx);
    texts = await textsOf(host);
  } finally {
    console.error = logged;
  }

  const registry = JSON.parse(fs.readFileSync(path.join(copy, 'registry.json'), 'utf8'));
  for (const kind of ['skills', 'agents', 'commands']) {
    for (const { id } of registry[kind]) if (!host[kind].has(id)) failures.push(`${kind}: ${id} was not registered`);
  }
  // Agents' texts and the rules hold one line that names the folder and the variable it stands for.
  const explaining = pluginRootLine(fs.realpathSync(copy));
  for (const [what, text] of texts) {
    if (typeof text !== 'string' || text === '') failures.push(`${what} has no text`);
    else {
      const found = UNFILLED.exec(text.split(explaining).join(''));
      if (found) failures.push(`${what} still holds the unfilled path ${found[0]}`);
    }
  }
  if (typeof dispose === 'function') dispose();

  const engine = path.join(copy, 'skills', 'workflow-engine', 'scripts', 'workflow.mjs');
  const definition = path.join(copy, 'skills', 'workflow-engine', 'workflows', 'development.yml');
  const run = spawnSync(process.execPath, [engine, 'validate', `--definition=${definition}`], { cwd: project, encoding: 'utf8', timeout: 120000 });
  if (run.status !== 0) failures.push(`the engine command validate failed from the copy: ${`${run.stdout}${run.stderr}`.trim() || run.error}`);
  return failures;
}

const [plugin, scratch, ...more] = process.argv.slice(2);
if (!plugin || !scratch || more.length) {
  process.stderr.write('usage: node stand-in.mjs PLUGIN_FOLDER EMPTY_FOLDER\n');
  process.exit(2);
}
let failures;
try {
  failures = await check(path.resolve(plugin), path.resolve(scratch));
} catch (error) {
  failures = [`registering the plugin failed: ${error?.stack ?? error}`];
}
process.stdout.write(failures.map(line => `FAIL: ${line}\n`).join(''), () => process.exit(failures.length ? 1 : 0));
