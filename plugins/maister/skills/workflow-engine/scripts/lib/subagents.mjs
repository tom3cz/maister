/**
 * The models and effort a run's subagents are dispatched with: the shipped
 * defaults, the `subagents` block a project, an overlay and a profile may
 * carry, the judgement of that block, the copy the freeze records and the one
 * resolution every reader of it shares.
 *
 * Why this module exists. Both hosts take a model on each agent call, and that
 * value outranks the agent's frontmatter, so the choice is made at the call.
 * A model composing the call should copy one printed value rather than work out
 * a precedence order itself, so the order lives here, once: `dispatch-model`
 * prints it, `node-brief` prints it on an `agent:` node's `runs:` line, and the
 * freeze records the block both of them read for a run.
 *
 * Where a block comes from, and the copy the freeze records:
 *
 *   project   the `subagents:` key of `.maister/config.yml`, the one place
 *             that may remap the ladder (`tiers`)
 *   overlay   each overlay's top-level `subagents:`, folded in the order the
 *             overlays apply, a later entry replacing an earlier one
 *   profile   the selected profile's `subagents:`
 *   handed-in the ladder whoever started the session handed it, in the
 *             `MAISTER_SUBAGENTS` variable: a JSON object holding `tiers` and
 *             `agents`, or the path of a file holding one (*The handed-in
 *             ladder* below)
 *
 * The freeze writes `orchestrator.options.subagents` as the project block with
 * the others under `overlay:`, `profile:` and `handed_in:`, kept apart so the
 * order below still holds when the copy is read back. A run with none of the
 * four records no key. The files carry no hash: the state is its own record,
 * and a later edit of `config.yml` reaches the next run, never this one.
 *
 * Precedence, first hit wins:
 *
 *   1. the plan tier a caller passes, when the agent's entry is
 *      `choose: by-plan-tier`, clamped to that entry's `allowed` and
 *      `ceiling` — for any other agent the tier is not read;
 *   2. an entry naming the agent, from the most specific layer: the handed-in
 *      ladder, the profile, the overlay, the project, then the shipped table —
 *      each layer read as `workflows.<w>.nodes.<n>.agents`, then
 *      `workflows.<w>.agents`, then `agents`;
 *   3. a `default`, in the same layer order — so a default covers only the
 *      agents no layer names, and never moves one the shipped table assigns;
 *      An entry whose `tier` is given per host and does not name the host is
 *      passed over there, as a pinned model is on Copilot, and the next level
 *      answers;
 *   4. the host, when nothing answers or the answer is `inherit` — an
 *      entry's `tier` or `model`, or a `claude` or `copilot` cell of a rung or
 *      a preset: the call then carries no model and the host's own order
 *      applies. `inherit` is never a Copilot alias and never a premium model.
 *      One exception: on Copilot a built-in agent type has a default model of
 *      its own, which a call without a model keeps, and no process the engine
 *      runs can learn the session's model id. The session can — its own
 *      instructions name it — so for a built-in agent there the answer is
 *      `SESSION`: the call carries the session's own model id.
 *
 * An effort applies on both hosts, and neither checks the value, so the
 * judgement below does. A rung's effort is the default for whatever runs on
 * it; an entry's own effort replaces it, and `effort: inherit` on either sends
 * none. A pinned `model` is a Claude Code alias; on Copilot
 * such an entry is passed over and the next level answers.
 *
 * The built-in agent types (`BUILT_IN_AGENTS`) are matched without regard to
 * case, in the judgement and in the resolution, so a block naming `Explore`
 * also covers Copilot's `explore`.
 *
 * OpenCode. Its subagent tool takes no model per call, so an `opencode` cell
 * (`provider/model[#variant]` or `inherit`), or a pinned `provider/model`,
 * reaches an agent through a hidden copy `maister-<agent>--<slug>` its plugin
 * registers with that model set: the resolution is the same, and the dispatch
 * names the copy (`opencodeAgentId`). No effort is sent there, and a built-in
 * agent type runs as OpenCode's own `explore` or `general`, whose model
 * OpenCode's configuration sets. The plugin and the freeze read the models to
 * copy from one list (`opencodeNamedModels`), so two models giving one slug
 * are refused: in one configuration by the judgement, against another source
 * by the freeze. The freeze also checks each model against `opencode models`
 * (`opencodeAvailability`).
 *
 * A block with any error is refused whole — every layer of it — and the
 * shipped defaults apply, each error returned as a `subagents-error:` warning
 * saying so. Nothing here ever stops a run: a refused block costs the choice,
 * never the run.
 *
 * The handed-in ladder. A session's starter — a script, a CI job, a launcher —
 * sets `MAISTER_SUBAGENTS` to say what the rungs mean in the sessions it
 * starts, whatever project they open. A value that opens with `{` is the JSON
 * itself; any other is the path of a JSON file, a relative one read from the
 * project root. It is judged on its own, by the rules of a project block, so
 * an error in one never costs the other: with an error it is refused whole,
 * the warning says so, and the project's settings apply. A rung it names is
 * the shipped cell with its own laid over, the project's remap of that rung
 * unread; a rung it leaves out stays the project's. The freeze records it as
 * `handed_in: {source, fingerprint, applied, tiers, agents}` — `source` is
 * `env` or `file`, `fingerprint` the SHA-256 of the bytes read (absent when a
 * path could not be read), and a refused one keeps the first three with
 * `applied: false` — and a run reads that copy from then on, never the
 * variable. Unset or blank, nothing is read and nothing is recorded.
 *
 * Pure apart from the file reads: no stdio, and every finding is returned as
 * data.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { parseDefinition } from './definition.mjs';
import { BUILT_IN_AGENTS, HOSTS, locateTarget, pluginRoot } from './graph.mjs';
import { HANDED_IN_LADDER, HANDED_IN_VARIABLE, OPENCODE_BIN_VARIABLE, OPENCODE_MODELS_VARIABLE, keysOf } from './interface-shapes.mjs';
import { parse as parseState } from './state-read.mjs';
import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { byHost } from '../../../../lib/host-env.mjs';
import { runFolders } from '../../../../lib/run-dirs.mjs';

/** The ladder, cheapest first. A project remaps a rung's cells; it adds none. */
export const LADDER = ['light', 'standard', 'deep'];

/** What `effort` may be, on a tier, a preset or an entry. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The hosts the verb answers for, declared beside the grammar that names them too. */
export { HOSTS };

/**
 * Claude Code's model aliases. A Claude Code call takes one of these and
 * refuses a full id before it launches, so a `claude` cell and a pinned
 * `model` are one of them or `inherit`. Copilot takes an alias without a word
 * and runs another model in its place, so a `copilot` cell is a model id,
 * never one of these.
 */
const CLAUDE_ALIASES = ['haiku', 'sonnet', 'opus', 'fable'];

/**
 * Copilot's per-request cost of a model, where it is above one request. A
 * Copilot cell naming one of these warns unless it carries `premium: true`.
 */
const COPILOT_MULTIPLIERS = { 'claude-opus-5.5': 15 };

/** The value that hands the choice to the host. */
const INHERIT = 'inherit';

/** What a resolved `inherit` prints: the call carries no such field. */
export const OMIT = 'omit';

/**
 * What a resolved `inherit` model prints for a built-in agent type on
 * Copilot: the call carries the session's own model id, which the session
 * reads from its instructions (precedence item 4).
 */
export const SESSION = 'session';

/** The one `choose` policy. */
const BY_PLAN_TIER = 'by-plan-tier';

/** The rung a `by-plan-tier` group with no planner tier gets, unless the entry says otherwise. */
const UNASSESSED = 'standard';

/**
 * Maister's own table: the ladder with a cell per host, the light rung on high
 * effort, the clerical agents and the built-in explore agent on `light`, the
 * docs operator and the standards scanner on the session's model on Claude
 * Code and on `standard` on Copilot, where the session's model may be any, and
 * the task-group implementer on the planner's tier, up to `deep` on Claude
 * Code and `standard` on Copilot, where the deep model bills far above one
 * request, with no budget on any rung, since the plan's tiers already decided
 * which groups need what, and the reviewers on `deep` and `standard` by the same reckoning. The verification fix loops of the built-in workflows hand their
 * fixes to the implementer with no planner tier; those calls inherit the
 * session's model instead. Everything else inherits — the two runners among
 * them, by having no entry: the verification runner judges what is fixable,
 * what is risky and what a re-check covers, and the implementation runner
 * whether a group's report is accepted and what a failure calls for, so both
 * run on the session's model, as the fix loops do. `init` writes the same values into a new `config.yml`, so keep
 * the two in step.
 *
 * On OpenCode every rung's cell is `inherit`: Maister names no model there, so
 * every tier, deep included, runs on the session's model until a project sets
 * an `opencode` cell. Its per-host entries follow Claude Code's (the reviewers
 * and the implementer's ceiling on `deep`, the docs operator and the standards
 * scanner on the session's model), so a cell once set takes effect as it would
 * on Claude Code.
 */
export const SHIPPED = Object.freeze({
  tiers: {
    light: { claude: 'haiku', copilot: 'claude-haiku-5.5', opencode: INHERIT, effort: 'high' },
    standard: { claude: 'sonnet', copilot: 'claude-sonnet-5.5', opencode: INHERIT },
    deep: { claude: 'opus', copilot: 'claude-opus-5.5', opencode: INHERIT },
  },
  default: { tier: INHERIT },
  agents: {
    'project-analyzer': { tier: 'light' },
    'docs-operator': { tier: { claude: INHERIT, copilot: 'standard', opencode: INHERIT } },
    'standards-scanner': { tier: { claude: INHERIT, copilot: 'standard', opencode: INHERIT } },
    'task-classifier': { tier: 'light' },
    'test-suite-runner': { tier: 'light' },
    'html-companion-writer': { tier: 'light' },
    'question-reader': { tier: 'light' },
    Explore: { tier: 'light' },
    'spec-conformance-review': { tier: { claude: 'deep', copilot: 'standard', opencode: 'deep' } },
    'code-risk-review': { tier: { claude: 'deep', copilot: 'standard', opencode: 'deep' } },
    'simplicity-review': { tier: { claude: 'deep', copilot: 'standard', opencode: 'deep' } },
    'spec-auditor': { tier: { claude: 'deep', copilot: 'standard', opencode: 'deep' } },
    'task-group-implementer': {
      choose: BY_PLAN_TIER,
      allowed: ['light', 'standard', 'deep'],
      unassessed: 'standard',
      ceiling: { claude: 'deep', copilot: 'standard', opencode: 'deep' },
    },
  },
  workflows: {
    development: { nodes: { verification: { agents: { 'task-group-implementer': { model: INHERIT } } } } },
    performance: { nodes: { verification: { agents: { 'task-group-implementer': { model: INHERIT } } } } },
    migration: { nodes: { 'issue-resolution': { agents: { 'task-group-implementer': { model: INHERIT } } } } },
  },
});

/** The keys of each level. A key outside its level's set warns and is dropped. */
const BLOCK_KEYS = ['tiers', 'presets', 'default', 'agents', 'workflows'];
const LAYER_KEYS = ['presets', 'default', 'agents', 'workflows'];
export const CELL_KEYS = ['claude', 'copilot', 'opencode', 'effort', 'premium'];
const ENTRY_KEYS = ['tier', 'preset', 'model', 'effort', 'choose', 'allowed', 'unassessed', 'ceiling', 'budget'];
const HANDED_IN_KEYS = keysOf(HANDED_IN_LADDER);
const WORKFLOW_KEYS = ['agents', 'nodes'];
const NODE_KEYS = ['agents'];

/** The keys an entry picks its model by; at most one of them. */
const PICKS = ['tier', 'preset', 'model', 'choose'];

/** A name the state's one-line writer can hold as a key. */
const NAME = /^[A-Za-z0-9._-]+$/;

/** A model name: one token, nothing the one-line writer would refuse. */
const MODEL = /^[A-Za-z0-9._:/@[\]-]+$/;

/** Where a project's config lives, relative to its root. */
const CONFIG = path.join('.maister', 'config.yml');

/**
 * The variable a session's starter hands a ladder in by. Its name is also what
 * a finding about the ladder shows in place of a file.
 */
export const HANDED_IN_ENV = HANDED_IN_VARIABLE;

/** The layer kind, and the source label, of the handed-in ladder. */
const HANDED_IN = 'handed-in';

// ---------------------------------------------------------------------------
// reading
// ---------------------------------------------------------------------------

/**
 * The `subagents` block of a project's `config.yml`: `{file, block, errors}`,
 * `block` null when the file or the key is absent. Only the top-level
 * `subagents:` entry is cut out and read, so the rest of the file — free for
 * any YAML the engine's reader does not take — can never refuse it. A block
 * the reader refuses is one error.
 */
export function readConfigBlock(root) {
  const file = path.join(root, CONFIG);
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return { file, block: null, errors: [] };
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => /^subagents\s*:/.test(line));
  if (start < 0) return { file, block: null, errors: [] };
  let end = start + 1;
  while (end < lines.length && (lines[end].trim() === '' || /^\s/.test(lines[end]) || lines[end].startsWith('#'))) end++;
  const parsed = parseDefinition(lines.slice(start, end).join('\n'), file);
  if (parsed.doc === null) {
    const error = parsed.errors[0];
    return { file, block: null, errors: [{ file, path: error?.path || 'subagents', message: error?.message ?? 'cannot be read' }] };
  }
  const block = parsed.doc.subagents;
  return { file, block: block === null || block === undefined ? null : block, errors: [] };
}

/**
 * What the session was handed, unjudged: null when `MAISTER_SUBAGENTS` is
 * unset or blank, else `{source, fingerprint, text, fault}`. `source` is `env`
 * for a value that opens with `{` and `file` for a path; `fingerprint` is
 * `sha256:` over the bytes read and `text` those bytes, both null with `fault`
 * set when the path cannot be read.
 */
export function readHandedIn({ project, env = process.env }) {
  const value = typeof env?.[HANDED_IN_ENV] === 'string' ? env[HANDED_IN_ENV] : '';
  if (value.trim() === '') return null;
  const digest = bytes => `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
  if (value.trimStart().startsWith('{')) {
    return { source: 'env', fingerprint: digest(Buffer.from(value, 'utf8')), text: value, fault: null };
  }
  try {
    const bytes = fs.readFileSync(path.resolve(project, value.trim()));
    return { source: 'file', fingerprint: digest(bytes), text: bytes.toString('utf8'), fault: null };
  } catch (err) {
    return { source: 'file', fingerprint: null, text: null, fault: `the file it names cannot be read (${err.code ?? err.message})` };
  }
}

/** An overlay document's own block, and each of its profiles' blocks, as `{file, prefix, block}`. */
function overlayLayers(overlay) {
  const doc = isMap(overlay?.doc) ? overlay.doc : {};
  const own = doc.subagents === undefined ? [] : [{ file: overlay.file, prefix: 'subagents', block: doc.subagents, kind: 'overlay' }];
  const profiles = isMap(doc.profiles) ? Object.entries(doc.profiles) : [];
  return {
    own,
    profiles: profiles
      .filter(([, ops]) => isMap(ops) && ops.subagents !== undefined)
      .map(([name, ops]) => ({ name, file: overlay.file, prefix: `profiles.${name}.subagents`, block: ops.subagents, kind: 'profile' })),
  };
}

// ---------------------------------------------------------------------------
// judging
// ---------------------------------------------------------------------------

/**
 * Judge a set of layers together, as one run would read them: the presets of
 * every layer are known to every other. Returns `{errors, warnings, clean}`:
 * errors as `{file, path, message}`, warnings as code strings, and each layer's
 * block with the keys that warned dropped, ready to freeze.
 */
function judge(layers, { project }) {
  const errors = [];
  const warnings = [];
  const presets = new Set();
  for (const layer of layers) {
    // The handed-in ladder carries no presets, so an entry of it naming one is an error.
    if (layer.kind === HANDED_IN) continue;
    if (isMap(layer.block) && isMap(layer.block.presets)) for (const name of Object.keys(layer.block.presets)) presets.add(name);
  }
  const clean = layers.map(layer => judgeLayer(layer, { presets, project, errors, warnings }));
  errors.push(...slugClashes(layers, clean));
  return { errors, warnings, clean };
}

/**
 * The OpenCode models of one judged set that give one copy name: an error at
 * the second of each pair, naming both. OpenCode registers one hidden copy per
 * agent and slug, so two models with one slug would run one on the other's model.
 */
function slugClashes(layers, clean) {
  const seen = new Map();
  const errors = [];
  clean.forEach((block, index) => {
    if (block === null) return;
    for (const { model, at } of opencodeCells(block, layers[index].prefix)) {
      const slug = opencodeSlug(model);
      const first = seen.get(slug);
      if (first === undefined) seen.set(slug, model);
      else if (first !== model) errors.push({ file: layers[index].file, path: at, message: `${copyClash(first, model, slug)}; change one of them` });
    }
  });
  return errors;
}

function judgeLayer(layer, context) {
  const at = { file: layer.file, path: layer.prefix };
  const fault = (where, message) => context.errors.push({ file: layer.file, path: where, message });
  if (!isMap(layer.block)) {
    fault(at.path, layer.kind === HANDED_IN ? `a handed-in ladder is a JSON object holding ${HANDED_IN_KEYS.join(' and ')}` : 'the subagents block is a mapping');
    return null;
  }
  const keys = layer.kind === 'project' ? BLOCK_KEYS : layer.kind === HANDED_IN ? HANDED_IN_KEYS : LAYER_KEYS;
  const remaps = keys.includes('tiers');
  if (!remaps && Object.hasOwn(layer.block, 'tiers')) {
    fault(`${at.path}.tiers`, `an ${layer.kind} carries no tiers: only the project's config.yml remaps the ladder`);
  }
  const out = {};
  for (const [key, value] of Object.entries(layer.block)) {
    const where = at.path === '' ? key : `${at.path}.${key}`;
    if (key === 'tiers' && !remaps) continue;
    if (!keys.includes(key)) {
      unknownKey(context, layer.file, where, keys);
      continue;
    }
    if (key === 'tiers') out.tiers = judgeCells(value, where, layer.file, context, { tiers: true });
    if (key === 'presets') out.presets = judgeCells(value, where, layer.file, context, { tiers: false });
    if (key === 'default') out.default = judgeEntry(value, where, layer.file, context);
    if (key === 'agents') out.agents = judgeAgents(value, where, layer.file, context);
    if (key === 'workflows') out.workflows = judgeWorkflows(value, where, layer.file, context);
  }
  return out;
}

/** The ladder's cells or the presets: each a map of host cells, an effort and `premium`. */
function judgeCells(value, where, file, context, { tiers }) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, `${tiers ? 'tiers' : 'presets'} is a mapping of ${tiers ? 'rung' : 'preset name'} to its cells`);
    return {};
  }
  const out = {};
  for (const [name, cell] of Object.entries(value)) {
    const at = `${where}.${name}`;
    if (tiers && !LADDER.includes(name)) {
      fault(at, `"${name}" is not a tier: the ladder is ${LADDER.join(', ')}, and a project remaps a rung, never adds one`);
      continue;
    }
    if (!NAME.test(name)) {
      fault(at, `"${name}" is not a usable preset name: letters, digits, dot, dash and underscore`);
      continue;
    }
    if (!isMap(cell)) {
      fault(at, `a ${tiers ? 'tier' : 'preset'} is a mapping of claude, copilot, effort and premium`);
      continue;
    }
    const kept = {};
    for (const [key, item] of Object.entries(cell)) {
      const field = `${at}.${key}`;
      if (!CELL_KEYS.includes(key)) {
        unknownKey(context, file, field, CELL_KEYS);
        continue;
      }
      if (key === 'opencode' && !isOpencodeCell(item)) {
        fault(field, opencodeRefusal(item));
        continue;
      }
      if (key === 'claude' || key === 'copilot') {
        if (!isModel(item)) {
          fault(field, `${describe(item)} is not a model name`);
          continue;
        }
        if (key === 'claude' && !isClaudeModel(item)) {
          fault(field, claudeRefusal(item));
          continue;
        }
        if (key === 'copilot' && CLAUDE_ALIASES.includes(item)) {
          fault(field, `"${item}" is a Claude Code alias, which Copilot takes without a word and replaces with a model of its own: a copilot cell names a model id, such as claude-${item}-5.5, or inherit`);
          continue;
        }
      }
      if (key === 'effort' && !isEffort(item)) {
        fault(field, effortRefusal(item));
        continue;
      }
      if (key === 'premium' && typeof item !== 'boolean') {
        fault(field, `premium is true or false, not ${describe(item)}`);
        continue;
      }
      kept[key] = item;
    }
    const multiplier = COPILOT_MULTIPLIERS[kept.copilot];
    if (multiplier > 1 && kept.premium !== true) {
      context.warnings.push(`subagents-premium-model:${shownFile(file, context)}:${at}.copilot — ${kept.copilot} costs ${multiplier}× per request on Copilot; add premium: true to the cell to confirm the cost`);
    }
    out[name] = kept;
  }
  return out;
}

/** An agents map: each name known, each entry judged. */
function judgeAgents(value, where, file, context) {
  if (!isMap(value)) {
    context.errors.push({ file, path: where, message: 'agents is a mapping of agent name to entry' });
    return {};
  }
  const out = {};
  for (const [name, entry] of Object.entries(value)) {
    const at = `${where}.${name}`;
    if (!NAME.test(name)) {
      context.errors.push({ file, path: at, message: `"${name}" is not a usable agent name: write the bare name, without a plugin prefix` });
      continue;
    }
    if (!builtInOf(name) && locateTarget('agent', name, { project: context.project }) === null) {
      context.warnings.push(`subagents-unknown-agent:${shownFile(file, context)}:${at} — no agent of that name is found in the project, the operator's directories or an installed plugin; it applies only once one is`);
    }
    out[name] = judgeEntry(entry, at, file, context);
  }
  return out;
}

/** `workflows.<w>`: its agents, and its nodes' agents. */
function judgeWorkflows(value, where, file, context) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, 'workflows is a mapping of workflow name to its agents and nodes');
    return {};
  }
  const out = {};
  for (const [workflow, body] of Object.entries(value)) {
    const at = `${where}.${workflow}`;
    if (!NAME.test(workflow)) {
      fault(at, `"${workflow}" is not a workflow name`);
      continue;
    }
    if (!isMap(body)) {
      fault(at, 'a workflow entry is a mapping of agents and nodes');
      continue;
    }
    const kept = {};
    for (const [key, item] of Object.entries(body)) {
      if (!WORKFLOW_KEYS.includes(key)) {
        unknownKey(context, file, `${at}.${key}`, WORKFLOW_KEYS);
        continue;
      }
      if (key === 'agents') kept.agents = judgeAgents(item, `${at}.agents`, file, context);
      if (key === 'nodes') kept.nodes = judgeNodes(item, `${at}.nodes`, file, context);
    }
    out[workflow] = kept;
  }
  return out;
}

function judgeNodes(value, where, file, context) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, 'nodes is a mapping of node id to its agents');
    return {};
  }
  const out = {};
  for (const [node, body] of Object.entries(value)) {
    const at = `${where}.${node}`;
    if (!NAME.test(node)) {
      fault(at, `"${node}" is not a node id`);
      continue;
    }
    if (!isMap(body)) {
      fault(at, 'a node entry is a mapping holding agents');
      continue;
    }
    const kept = {};
    for (const [key, item] of Object.entries(body)) {
      if (!NODE_KEYS.includes(key)) {
        unknownKey(context, file, `${at}.${key}`, NODE_KEYS);
        continue;
      }
      kept.agents = judgeAgents(item, `${at}.agents`, file, context);
    }
    out[node] = kept;
  }
  return out;
}

/** One entry: a tier, a preset, a pinned model, an effort, or the by-plan-tier policy. */
function judgeEntry(value, where, file, context) {
  const fault = (at, message) => context.errors.push({ file, path: at, message });
  if (!isMap(value)) {
    fault(where, `an entry is a mapping — {tier: <rung>}, {preset: <name>}, {model: <model>} or {choose: ${BY_PLAN_TIER}, …}`);
    return {};
  }
  const picks = PICKS.filter(key => Object.hasOwn(value, key));
  if (picks.length > 1) fault(where, `an entry picks its model one way: it names ${picks.join(' and ')}`);
  const kept = {};
  for (const [key, item] of Object.entries(value)) {
    const at = `${where}.${key}`;
    if (!ENTRY_KEYS.includes(key)) {
      unknownKey(context, file, at, ENTRY_KEYS);
      continue;
    }
    if (key === 'tier' && !tierOk(item)) {
      fault(at, `${describe(item)} is not a tier: write one of ${[...LADDER, INHERIT].join(', ')}, or one per host, such as {claude: deep, copilot: standard}`);
    } else if (key === 'preset' && !context.presets.has(item)) {
      fault(at, `${describe(item)} is not a preset: ${context.presets.size ? `the presets are ${[...context.presets].join(', ')}` : 'no presets are defined'}`);
    } else if (key === 'model' && !isClaudeModel(item) && !isOpencodeModel(item)) {
      fault(at, claudeRefusal(item));
    } else if (key === 'effort' && !isEffort(item)) {
      fault(at, effortRefusal(item));
    } else if (key === 'choose' && item !== BY_PLAN_TIER) {
      fault(at, `${describe(item)} is not a choice policy: the one policy is ${BY_PLAN_TIER}`);
    } else if (key === 'allowed' && (!Array.isArray(item) || item.length === 0 || item.some(each => !LADDER.includes(each)))) {
      fault(at, `allowed lists rungs of the ladder (${LADDER.join(', ')}); ${describe(item)} is outside it`);
    } else if (key === 'unassessed' && !LADDER.includes(item)) {
      fault(at, `${describe(item)} is not a tier: expected one of ${LADDER.join(', ')}`);
    } else if (key === 'ceiling' && !ceilingOk(item)) {
      fault(at, `${describe(item)} is not a ceiling: write a tier (${LADDER.join(', ')}) or one per host, such as {claude: deep, copilot: standard}`);
    } else if (key === 'budget' && !budgetOk(item)) {
      fault(at, `budget maps a rung of the ladder to a whole number of groups, such as {deep: 3}; ${describe(item)} is not one`);
    } else {
      kept[key] = item;
    }
  }
  return kept;
}

/** An entry's tier: a rung or `inherit`, or one of them per host for any of `HOSTS`. */
function tierOk(value) {
  const rung = each => each === INHERIT || LADDER.includes(each);
  if (rung(value)) return true;
  const entries = isMap(value) ? Object.entries(value) : [];
  return entries.length > 0 && entries.every(([host, each]) => HOSTS.includes(host) && rung(each));
}

/** A ceiling: a rung, or a rung per host for any of `HOSTS`. */
function ceilingOk(value) {
  if (LADDER.includes(value)) return true;
  const entries = isMap(value) ? Object.entries(value) : [];
  return entries.length > 0 && entries.every(([host, rung]) => HOSTS.includes(host) && LADDER.includes(rung));
}

function budgetOk(value) {
  return isMap(value) && Object.entries(value).every(([rung, count]) => LADDER.includes(rung) && Number.isInteger(count) && count >= 0);
}

function unknownKey(context, file, where, accepted) {
  context.warnings.push(`subagents-unknown-key:${shownFile(file, context)}:${where} — not a key at this level, so it is ignored; the accepted keys are ${accepted.join(', ')}`);
}

/** One error as the warning both the freeze and `validate` return. */
function refusal(error, context) {
  const where = error.path === '' ? '' : `:${error.path}`;
  const outcome = error.file === HANDED_IN_ENV
    ? "the handed-in ladder is refused whole and the project's settings apply"
    : 'the whole subagents block is refused and the shipped defaults apply';
  return `subagents-error:${shownFile(error.file, context)}${where} — ${error.message}; ${outcome}`;
}

/** A file as a finding names it: relative to the project root when it lies inside it; the variable by its name. */
function shownFile(file, context) {
  if (file === HANDED_IN_ENV) return file;
  const relative = path.relative(context.project, path.resolve(file));
  const inside = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
  return (inside ? relative : String(file)).split(path.sep).join('/');
}

// ---------------------------------------------------------------------------
// the two entry points that read files: validate and the freeze
// ---------------------------------------------------------------------------

/**
 * Every finding about the blocks a run of these overlays could read, for
 * `validate`: the project's `config.yml`, each overlay, and every profile the
 * overlays declare, each profile judged with the layers beneath it. All of them
 * are warnings — a refused block falls back to the shipped defaults, so none
 * stops a run. The ladder handed to the session is judged with them.
 */
export function subagentsWarnings({ project, overlays = [], env = process.env }) {
  const context = { project };
  const config = readConfigBlock(project);
  const base = [];
  if (config.block !== null) base.push({ file: config.file, prefix: 'subagents', block: config.block, kind: 'project' });
  const profiles = [];
  for (const overlay of overlays) {
    const { own, profiles: declared } = overlayLayers(overlay);
    base.push(...own);
    profiles.push(...declared);
  }
  const found = new Set(config.errors.map(error => refusal(error, context)));
  for (const layers of [base, ...profiles.map(profile => [...base, profile])]) {
    if (!layers.length) continue;
    const judged = judge(layers, { project });
    for (const error of judged.errors) found.add(refusal(error, context));
    for (const warning of judged.warnings) found.add(warning);
  }
  for (const warning of handedIn({ project, env }).warnings) found.add(warning);
  return [...found];
}

/**
 * The ladder the session was handed, judged: `{record, warnings}`. `record`
 * is null when none was handed in, `{source, fingerprint, applied: true}` with
 * the `tiers` and `agents` the judgement kept when it applies, and the same
 * three keys with `applied: false` when it is refused — `fingerprint` left out
 * where no bytes were read.
 */
export function handedIn({ project, env = process.env }) {
  const read = readHandedIn({ project, env });
  if (read === null) return { record: null, warnings: [] };
  const context = { project };
  const base = { source: read.source, ...(read.fingerprint === null ? {} : { fingerprint: read.fingerprint }) };
  const refused = (errors, warnings = []) => ({
    record: { ...base, applied: false },
    warnings: [...errors.map(error => refusal({ file: HANDED_IN_ENV, ...error }, context)), ...warnings],
  });
  if (read.fault !== null) return refused([{ path: '', message: read.fault }]);
  let block;
  try {
    block = JSON.parse(read.text);
  } catch (err) {
    return refused([{ path: '', message: `it is not JSON (${err.message})` }]);
  }
  const judged = judge([{ file: HANDED_IN_ENV, prefix: '', block, kind: HANDED_IN }], { project });
  if (judged.errors.length) return refused(judged.errors, judged.warnings);
  return { record: { ...base, applied: true, ...judged.clean[0] }, warnings: judged.warnings };
}

/**
 * The block a freeze records, and the warnings it owes: `{block, warnings}`,
 * `block` null when no layer carries one or when the whole was refused.
 * `overlays` are the overlays the run froze, as the reader returns them, and
 * `profile` the selected profile's name. The ladder the session was handed is
 * recorded under `handed_in`, applied or refused, beside whatever the files
 * gave — so with one handed in there is always a block.
 */
export function frozenSubagents({ project, overlays = [], profile = null, env = process.env }) {
  const files = frozenFiles({ project, overlays, profile });
  const handed = handedIn({ project, env });
  if (handed.record === null) return files;
  return { block: { ...(files.block ?? {}), handed_in: handed.record }, warnings: [...files.warnings, ...handed.warnings] };
}

/** The part of the frozen block the project's files give: its config, the overlays and the profile. */
function frozenFiles({ project, overlays, profile }) {
  const context = { project };
  const config = readConfigBlock(project);
  const layers = [];
  if (config.block !== null) layers.push({ file: config.file, prefix: 'subagents', block: config.block, kind: 'project' });
  for (const overlay of overlays) layers.push(...overlayLayers(overlay).own);
  if (profile !== null) {
    for (const overlay of overlays) layers.push(...overlayLayers(overlay).profiles.filter(each => each.name === profile));
  }
  if (config.errors.length) return { block: null, warnings: config.errors.map(error => refusal(error, context)) };
  if (!layers.length) return { block: null, warnings: [] };
  const judged = judge(layers, { project });
  if (judged.errors.length) {
    return { block: null, warnings: [...judged.errors.map(error => refusal(error, context)), ...judged.warnings] };
  }
  const of = kind => judged.clean.filter((_, index) => layers[index].kind === kind);
  const block = { ...(of('project')[0] ?? {}) };
  const overlay = of('overlay').reduce(foldLayer, null);
  const selected = of('profile').reduce(foldLayer, null);
  if (overlay !== null) block.overlay = overlay;
  if (selected !== null) block.profile = selected;
  return { block, warnings: judged.warnings };
}

/** One layer laid over another: a later entry, preset or default replaces an earlier one whole. */
function foldLayer(under, over) {
  if (under === null) return over;
  const out = { ...under };
  if (over.presets) out.presets = { ...under.presets, ...over.presets };
  if (over.default) out.default = over.default;
  if (over.agents) out.agents = { ...under.agents, ...over.agents };
  if (over.workflows) {
    out.workflows = { ...under.workflows };
    for (const [name, body] of Object.entries(over.workflows)) {
      const was = out.workflows[name] ?? {};
      const nodes = { ...was.nodes };
      for (const [id, node] of Object.entries(body.nodes ?? {})) nodes[id] = { agents: { ...nodes[id]?.agents, ...node.agents } };
      out.workflows[name] = {
        ...(was.agents || body.agents ? { agents: { ...was.agents, ...body.agents } } : {}),
        ...(Object.keys(nodes).length ? { nodes } : {}),
      };
    }
  }
  return out;
}

/** The project part of a frozen block: the copy `config.yml` is compared with. */
export function projectPart(block) {
  if (!isMap(block)) return null;
  const { overlay: _overlay, profile: _profile, handed_in: _handed, ...own } = block;
  return Object.keys(own).length ? own : null;
}

/**
 * The project's `config.yml` block as a freeze would record it now, or null:
 * a refused block reads as none, as it would freeze.
 */
export function currentProjectBlock(project) {
  const config = readConfigBlock(project);
  if (config.block === null || config.errors.length) return null;
  const judged = judge([{ file: config.file, prefix: 'subagents', block: config.block, kind: 'project' }], { project });
  if (judged.errors.length) return null;
  return Object.keys(judged.clean[0]).length ? judged.clean[0] : null;
}

/** Whether two blocks say the same, whatever the key order and the reader that built them. */
export function sameBlock(a, b) {
  return stable(a) === stable(b);
}

function stable(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (isMap(value)) return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(String(value));
}

// ---------------------------------------------------------------------------
// resolving
// ---------------------------------------------------------------------------

/**
 * The model and effort for one agent: `{model, effort, source, budget,
 * tierIgnored}`, where `model` and `effort` are a value or `OMIT`, `source`
 * names the level that answered, `budget` is `{tier, limit, used}` when the
 * answer is a rung the agent's policy budgets, else null, and `tierIgnored`
 * says a plan tier was passed for an agent whose entry is no
 * `choose: by-plan-tier`, so it was not read.
 *
 * `block` is the recorded block (null for the shipped defaults alone),
 * `workflow` and `node` the scope (null outside a run), `tier` the plan tier a
 * caller passed (null for none), `host` one of `HOSTS`, and `used` the count of
 * groups already run per rung, or null when there is no run to count in.
 */
export function resolveAgent(agent, options) {
  const answer = resolveOwn(agent, options);
  if (options.host === 'opencode') return onOpencode(agent, answer);
  if (options.host === 'copilot' && answer.model === OMIT && builtInOf(bareAgent(agent)) !== null) return { ...answer, model: SESSION };
  return answer;
}

/**
 * An answer as OpenCode takes it. No call there carries an effort, so none is
 * ever given. A built-in agent type runs as OpenCode's own `explore` or
 * `general`, which takes no model from Maister — no copy of it is registered —
 * so a model resolved for one is dropped, and `note` says where OpenCode sets
 * that agent's model instead.
 */
function onOpencode(agent, answer) {
  const quiet = { ...answer, effort: OMIT };
  const builtIn = builtInOf(bareAgent(agent, 'opencode'));
  if (builtIn === null || answer.model === OMIT) return quiet;
  const id = OPENCODE_BUILT_INS[builtIn];
  return {
    ...quiet,
    model: OMIT,
    note: `${agent} runs as OpenCode's ${id} agent, which takes no model from Maister: the ${answer.model} set for it is not sent; set agent.${id}.model in OpenCode's configuration to choose its model`,
  };
}

/** The OpenCode agent each built-in agent type dispatches as. */
export const OPENCODE_BUILT_INS = Object.freeze({ Explore: 'explore', 'general-purpose': 'general', Plan: 'general' });

/**
 * The agent id an OpenCode call names for `agent` on `model` (a model or
 * `OMIT`): OpenCode's own name for a built-in agent type, whatever the model;
 * else the base `maister-<agent>`, or its hidden copy when a model is set.
 */
export function opencodeAgentId(agent, model) {
  const builtIn = builtInOf(bareAgent(agent, 'opencode'));
  if (builtIn !== null) return OPENCODE_BUILT_INS[builtIn];
  return model === OMIT || model === SESSION ? `${OPENCODE_PREFIX}${bareAgent(agent, 'opencode')}` : opencodeCopyId(agent, model);
}

/** The prefix OpenCode registers every Maister agent, skill and command under. */
const OPENCODE_PREFIX = 'maister-';

/** What separates an agent's id from the model slug of its hidden copy. */
const COPY_MARK = '--';

/**
 * A model's slug: the model lowercased, each run of characters outside
 * `a-z0-9` turned into one `-`. Two models may give one slug, which is why a
 * configuration naming both is refused.
 */
export function opencodeSlug(model) {
  return String(model).toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

/** The hidden copy of a Maister agent that runs on `model`: `maister-<agent>--<slug>`. */
export function opencodeCopyId(agent, model) {
  return `${OPENCODE_PREFIX}${bareAgent(agent, 'opencode')}${COPY_MARK}${opencodeSlug(model)}`;
}

/** The sentence two models with one slug share, each shown as the caller gives it. */
function copyClash(a, b, slug) {
  return `the OpenCode models ${a} and ${b} give one agent copy name, ${OPENCODE_PREFIX}<agent>${COPY_MARK}${slug}, so one would run on the other's model`;
}

/**
 * A model as a dispatch line prints it: `session` with the few words that
 * say what the call carries instead, any other value as it is.
 */
export function modelShown(model) {
  return model === SESSION ? `${SESSION} (your own model id)` : model;
}

function resolveOwn(agent, { block = null, workflow = null, node = null, tier = null, host, used = null }) {
  const name = bareAgent(agent, host);
  const frozen = isMap(block) ? block : {};
  // A handed-in ladder the freeze refused is a record only: it answers nothing.
  const handed = isMap(frozen.handed_in) && frozen.handed_in.applied === true ? frozen.handed_in : null;
  const layers = [
    [HANDED_IN, handed],
    ['profile', frozen.profile],
    ['overlay', frozen.overlay],
    ['project', projectPart(frozen)],
    ['shipped', SHIPPED],
  ].filter(([, layer]) => isMap(layer));

  // Every entry naming the agent outranks every default: a default covers only
  // the agents no layer names.
  const hits = [];
  const defaults = [];
  for (const [label, layer] of layers) {
    const scoped = isMap(layer.workflows) && workflow !== null ? layer.workflows[workflow] : null;
    const scopes = [];
    if (isMap(scoped) && node !== null && isMap(scoped.nodes) && isMap(scoped.nodes[node])) {
      scopes.push([scoped.nodes[node].agents, `workflows.${workflow}.nodes.${node}.agents`]);
    }
    if (isMap(scoped)) scopes.push([scoped.agents, `workflows.${workflow}.agents`]);
    scopes.push([layer.agents, 'agents']);
    for (const [agents, prefix] of scopes) {
      const found = findAgent(agents, name);
      if (found) hits.push({ entry: found.entry, source: `${label} ${prefix}.${found.key}` });
    }
    if (isMap(layer.default)) defaults.push({ entry: layer.default, source: `${label} default` });
  }
  hits.push(...defaults);

  // A pinned model is a Claude Code alias or an OpenCode model, each taken by
  // its own host only; on Copilot the next level answers. So does it for a tier
  // given per host that does not name this one.
  const usable = hits.filter(hit => (!isPin(hit.entry) || byHost(PIN_TAKEN, host)(hit.entry.model)) && tierOf(hit.entry, host) !== null);
  const hit = usable[0] ?? null;
  const ladder = ladderOf(frozen, handed);
  const planned = hit !== null && hit.entry.choose === BY_PLAN_TIER;

  // A plan tier is read only by an agent the plan chooses for: any other
  // resolves as if none were passed, so a planner's tier never escalates an
  // agent that has no allowed set, ceiling or budget.
  if (tier !== null && planned) {
    const rung = clamp(tier, hit.entry, host);
    const source = `plan tier ${tier}${rung === tier ? '' : `, clamped to ${rung}`} within ${hit.source}`;
    return { ...fromRung(ladder, rung, host, hit.entry.effort), source, budget: budgetOf(hit, rung, used), tierIgnored: false };
  }
  return { ...unplanned(hit, { frozen, ladder, host, used }), tierIgnored: tier !== null };
}

/** The answer for an agent no plan tier applies to: its first usable hit, or the host. */
function unplanned(hit, { frozen, ladder, host, used }) {
  if (hit === null) return { model: OMIT, effort: OMIT, source: 'host', budget: null };
  const { entry } = hit;
  if (entry.choose === BY_PLAN_TIER) {
    const rung = clamp(entry.unassessed ?? UNASSESSED, entry, host);
    return { ...fromRung(ladder, rung, host, entry.effort), source: `${hit.source}, unassessed: ${rung}`, budget: budgetOf(hit, rung, used) };
  }
  if (typeof entry.preset === 'string') {
    const preset = presetOf(frozen, entry.preset) ?? {};
    return {
      model: modelOf(preset[host]),
      effort: valueOf(entry.effort ?? preset.effort),
      source: `${hit.source}, preset ${entry.preset}`,
      budget: null,
    };
  }
  const rung = tierOf(entry, host);
  if (typeof rung === 'string') {
    if (rung === INHERIT) return { model: OMIT, effort: valueOf(entry.effort), source: hit.source, budget: null };
    return { ...fromRung(ladder, rung, host, entry.effort), source: `${hit.source}, tier ${rung}`, budget: null };
  }
  return { model: modelOf(entry.model), effort: valueOf(entry.effort), source: hit.source, budget: null };
}

/**
 * An agent name as a lookup reads it: without a plugin prefix — and on
 * OpenCode also without the `maister-` its id carries and the `--<slug>` of a
 * hidden copy, so a copy is read as its base agent.
 */
export function bareAgent(agent, host = SHIPPED_HOST) {
  const text = String(agent).trim();
  const at = text.lastIndexOf(':');
  const bare = at < 0 ? text : text.slice(at + 1);
  if (host !== 'opencode') return bare;
  const own = bare.startsWith(OPENCODE_PREFIX) ? bare.slice(OPENCODE_PREFIX.length) : bare;
  const mark = own.indexOf(COPY_MARK);
  return mark < 0 ? own : own.slice(0, mark);
}

/** The built-in agent type a name spells, whatever its case, or null. */
function builtInOf(name) {
  const lower = String(name).toLowerCase();
  return BUILT_IN_AGENTS.find(each => each.toLowerCase() === lower) ?? null;
}

/** An agent's entry in a map: by its exact name, or for a built-in by any spelling of it. */
function findAgent(agents, name) {
  if (!isMap(agents)) return null;
  if (Object.hasOwn(agents, name) && isMap(agents[name])) return { key: name, entry: agents[name] };
  const builtIn = builtInOf(name);
  if (builtIn === null) return null;
  const key = Object.keys(agents).find(each => builtInOf(each) === builtIn && isMap(agents[each]));
  return key === undefined ? null : { key, entry: agents[key] };
}

/**
 * An entry's tier for a host: its rung, the host's rung when it is given per
 * host, undefined when the entry names no tier, and null when its per-host
 * tier does not name this host.
 */
function tierOf(entry, host) {
  if (!isMap(entry.tier)) return entry.tier;
  return typeof entry.tier[host] === 'string' ? entry.tier[host] : null;
}

function isPin(entry) {
  return typeof entry.model === 'string' && entry.model !== INHERIT;
}

/**
 * The ladder in effect: the shipped cells with the project's laid over them,
 * cell by cell — and, for a rung the handed-in ladder names, with its cells
 * laid over the shipped ones instead, the project's remap of that rung unread.
 */
function ladderOf(frozen, handed) {
  const own = isMap(frozen.tiers) ? frozen.tiers : {};
  const given = handed !== null && isMap(handed.tiers) ? handed.tiers : {};
  const over = rung => (isMap(given[rung]) ? given[rung] : isMap(own[rung]) ? own[rung] : {});
  return Object.fromEntries(LADDER.map(rung => [rung, { ...SHIPPED.tiers[rung], ...over(rung) }]));
}

function fromRung(ladder, rung, host, effort) {
  const cell = ladder[rung] ?? {};
  return { model: modelOf(cell[host]), effort: valueOf(effort ?? cell.effort) };
}

/** A preset by name, from the highest layer that defines it. */
function presetOf(frozen, name) {
  for (const layer of [frozen.profile, frozen.overlay, frozen]) {
    if (isMap(layer) && isMap(layer.presets) && isMap(layer.presets[name])) return layer.presets[name];
  }
  return null;
}

/**
 * The rung a plan tier comes to under a policy: the cheapest allowed rung at
 * or above it, never above the ceiling; when none is, the highest allowed
 * rung under the ceiling. A ceiling given per host is read for the host, and
 * a host it does not name has the top rung for its ceiling.
 */
function clamp(tier, policy, host) {
  const rank = rung => LADDER.indexOf(rung);
  const named = isMap(policy.ceiling) ? policy.ceiling[host] : policy.ceiling;
  const ceiling = LADDER.includes(named) ? named : LADDER.at(-1);
  const allowed = (Array.isArray(policy.allowed) ? policy.allowed : LADDER)
    .filter(rung => LADDER.includes(rung) && rank(rung) <= rank(ceiling))
    .sort((a, b) => rank(a) - rank(b));
  if (!allowed.length) return rank(tier) <= rank(ceiling) ? tier : ceiling;
  return allowed.find(rung => rank(rung) >= rank(tier)) ?? allowed.at(-1);
}

function budgetOf(policy, rung, used) {
  const limit = policy && isMap(policy.entry.budget) ? policy.entry.budget[rung] : undefined;
  if (!Number.isInteger(limit) || used === null) return null;
  return { tier: rung, limit, used: used[rung] ?? 0 };
}

function modelOf(value) {
  return typeof value === 'string' && value !== '' && value !== INHERIT ? value : OMIT;
}

function valueOf(value) {
  return typeof value === 'string' && value !== '' && value !== INHERIT ? value : OMIT;
}

/**
 * How many task groups already ran on each rung in a run, read from its work
 * log: one `**Model**: <model> (tier <rung>, …)` line per group, the record the
 * executor writes in each group's entry. `{light, standard, deep}`, each zero
 * when the log is absent.
 */
export function rungsUsed(runDir) {
  const used = Object.fromEntries(LADDER.map(rung => [rung, 0]));
  let text = '';
  try {
    text = fs.readFileSync(path.join(runDir, 'implementation', 'work-log.md'), 'utf8');
  } catch {
    return used;
  }
  for (const match of text.matchAll(/^[ \t]*(?:[-*][ \t]+)?\*\*Model\*\*:[^\n(]*\(tier (light|standard|deep)\b/gm)) used[match[1]] += 1;
  return used;
}

/** The host the engine ships for, as the build recorded it in `lib/host.mjs`. */
export function shippedHost() {
  return SHIPPED_HOST;
}

/**
 * The name the engine's own plugin is registered under — the prefix an agent
 * it ships is dispatched by, before a colon and the agent's name.
 */
export function shippedPluginName() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginRoot(), '.claude-plugin', 'plugin.json'), 'utf8'));
    return typeof manifest?.name === 'string' && manifest.name !== '' ? manifest.name : 'maister';
  } catch {
    return 'maister';
  }
}

// ---------------------------------------------------------------------------
// OpenCode: the models a block names, every source naming one, the model list
// ---------------------------------------------------------------------------

/**
 * Every OpenCode model a block names, with where: each rung's and preset's
 * `opencode` cell and each entry's pinned `model` that is an OpenCode model,
 * at every scope, and in a frozen block under `overlay`, `profile` and
 * `handed_in` too. `inherit` names none.
 */
function opencodeCells(block, prefix = '') {
  const found = [];
  const at = key => (prefix === '' ? key : `${prefix}.${key}`);
  if (!isMap(block)) return found;
  for (const key of ['tiers', 'presets']) {
    if (!isMap(block[key])) continue;
    for (const [name, cell] of Object.entries(block[key])) {
      if (isMap(cell) && isOpencodeModel(cell.opencode)) found.push({ model: cell.opencode, at: at(`${key}.${name}.opencode`) });
    }
  }
  const entries = (agents, where) => {
    if (!isMap(agents)) return;
    for (const [name, entry] of Object.entries(agents)) {
      if (isMap(entry) && isOpencodeModel(entry.model)) found.push({ model: entry.model, at: `${where}.${name}.model` });
    }
  };
  if (isMap(block.default) && isOpencodeModel(block.default.model)) found.push({ model: block.default.model, at: at('default.model') });
  entries(block.agents, at('agents'));
  if (isMap(block.workflows)) {
    for (const [workflow, body] of Object.entries(block.workflows)) {
      if (!isMap(body)) continue;
      entries(body.agents, at(`workflows.${workflow}.agents`));
      if (!isMap(body.nodes)) continue;
      for (const [node, scoped] of Object.entries(body.nodes)) if (isMap(scoped)) entries(scoped.agents, at(`workflows.${workflow}.nodes.${node}.agents`));
    }
  }
  for (const layer of ['overlay', 'profile', 'handed_in']) found.push(...opencodeCells(block[layer], at(layer)));
  return found;
}

/** The OpenCode models a block names, each once, in the order the block names them. */
export function opencodeModelsOf(block) {
  return [...new Set(opencodeCells(block).map(each => each.model))];
}

/** The statuses of a run that has ended, as the resume check reads them. */
const ENDED = new Set(['completed', 'failed', 'stopped']);

/**
 * Every OpenCode model a source the plugin registers hidden copies from names,
 * each as `{model, source, frozen}`: the project's `config.yml`, every overlay
 * under `.maister/workflows/` and each of its profiles, the ladder handed to
 * the session, and the frozen `subagents` of every run that has not ended.
 * `source` names the file (relative to the project, a profile after its
 * overlay's path) or the handed-in ladder's variable; `frozen` marks a run's
 * state, whose block no write changes. The plugin registers a copy for each,
 * and the freeze refuses a block clashing with one (`opencodeCopyClash`), so
 * both read this one list. A source that cannot be read names nothing.
 */
export function opencodeNamedModels({ project, env = process.env }) {
  const named = [];
  const shown = file => path.relative(project, file).split(path.sep).join('/');
  const add = (block, source, frozen = false) => {
    for (const model of opencodeModelsOf(block)) named.push({ model, source, frozen });
  };
  const config = readConfigBlock(project);
  add(config.block, shown(config.file));
  const workflows = path.join(project, '.maister', 'workflows');
  let files = [];
  try {
    files = fs.readdirSync(workflows).filter(name => /\.ya?ml$/.test(name)).sort();
  } catch {
    files = [];
  }
  for (const name of files) {
    const file = path.join(workflows, name);
    let doc = null;
    try {
      doc = parseDefinition(fs.readFileSync(file, 'utf8'), file).doc;
    } catch {
      doc = null;
    }
    const { own, profiles } = overlayLayers({ file, doc });
    for (const layer of own) add(layer.block, shown(file));
    for (const layer of profiles) add(layer.block, `${shown(file)}, profile ${layer.name}`);
  }
  const handed = readHandedIn({ project, env });
  if (handed !== null && handed.text !== null) {
    try {
      add(JSON.parse(handed.text), HANDED_IN_ENV);
    } catch {
      // A ladder that is not JSON names nothing; the freeze refuses it on its own.
    }
  }
  for (const dir of runFolders(project)) {
    const file = path.join(dir, 'orchestrator-state.yml');
    let doc;
    try {
      doc = parseState(fs.readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    if (!isMap(doc) || (isMap(doc.task) && ENDED.has(doc.task.status))) continue;
    const options = isMap(doc.orchestrator) && isMap(doc.orchestrator.options) ? doc.orchestrator.options : {};
    add(options.subagents, shown(file), true);
  }
  return named;
}

/**
 * Why a run freezing `block` on OpenCode would share a hidden copy's name with
 * a model another source names, or null: the first model of the block whose
 * slug a different model of `opencodeNamedModels` gives, both shown with
 * their source. A frozen run's model cannot be changed, so the way out then
 * is the configuration or finishing that run.
 */
export function opencodeCopyClash(block, { project, env = process.env }) {
  const named = opencodeNamedModels({ project, env });
  for (const model of opencodeModelsOf(block)) {
    const slug = opencodeSlug(model);
    const other = named.find(each => each.model !== model && opencodeSlug(each.model) === slug);
    if (other === undefined) continue;
    const own = named.find(each => each.model === model && !each.frozen) ?? { source: "this run's subagents block", frozen: false };
    const way = own.frozen || other.frozen
      ? "that run's model is fixed: change the model in your configuration, or finish that run, then start this run again"
      : 'change one of them, then start the run again';
    return `${copyClash(`${model} (${own.source})`, `${other.model} (${other.source})`, slug)}; ${way}`;
  }
  return null;
}

/** How long the model list may take: `opencode models --standalone` starts a server of its own. */
const LIST_TIMEOUT_MS = 15_000;

/**
 * The models OpenCode can run, as `{models, fault}`: `models` a set of
 * `provider/model` ids, or null with `fault` saying why the list could not be
 * read. The list is the file `MAISTER_OPENCODE_MODELS` names when it is set
 * (the tests' seam), else what `<MAISTER_OPENCODE_BIN or opencode> models
 * --standalone` prints — one id per line, no variants — run with no shell;
 * `--standalone` keeps it from starting OpenCode's background service.
 */
export function opencodeModelList({ env = process.env } = {}) {
  const seam = typeof env[OPENCODE_MODELS_VARIABLE] === 'string' ? env[OPENCODE_MODELS_VARIABLE].trim() : '';
  let text;
  try {
    if (seam !== '') {
      text = fs.readFileSync(seam, 'utf8');
    } else {
      const given = typeof env[OPENCODE_BIN_VARIABLE] === 'string' ? env[OPENCODE_BIN_VARIABLE].trim() : '';
      text = execFileSync(given === '' ? 'opencode' : given, ['models', '--standalone'], {
        encoding: 'utf8', timeout: LIST_TIMEOUT_MS, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, env,
      });
    }
  } catch (err) {
    return { models: null, fault: err.code === 'ETIMEDOUT' ? `no answer within ${LIST_TIMEOUT_MS / 1000} seconds` : (err.code ?? err.message) };
  }
  const models = new Set(text.split(/\r?\n/).map(line => line.trim()).filter(line => /^[^\s/]+\/\S+$/.test(line)));
  return { models, fault: null };
}

/**
 * The OpenCode models of `models` the list does not hold, and the warnings
 * owed: `{unavailable, warnings}`. A `provider/model#variant` is listed when
 * its `provider/model` is. With no model to check, no list is read; a list
 * that cannot be read is one warning, and every model is used as set.
 */
export function opencodeAvailability(models, { env = process.env } = {}) {
  if (!models.length) return { unavailable: [], warnings: [] };
  const list = opencodeModelList({ env });
  if (list.models === null) {
    return { unavailable: [], warnings: [`opencode-models-unreadable — the list opencode models gives could not be read (${list.fault}), so the models are used as set`] };
  }
  const unavailable = models.filter(model => !list.models.has(model.split('#')[0]));
  return {
    unavailable,
    warnings: unavailable.map(model => `opencode-model-unavailable:${model} — opencode models does not list it, so every agent set to it runs on the session's model, dispatched as its base agent`),
  };
}

// ---------------------------------------------------------------------------
// small predicates
// ---------------------------------------------------------------------------

/** A model a Claude Code call takes: one of its aliases, or `inherit`. */
function isClaudeModel(value) {
  return value === INHERIT || CLAUDE_ALIASES.includes(value);
}

/**
 * An OpenCode model: `provider/model` with an optional `#variant`, the
 * reasoning level. A Claude alias, a Copilot id with no provider and anything
 * holding whitespace are not one.
 */
const OPENCODE_MODEL = /^[A-Za-z0-9._@-]+\/[A-Za-z0-9._:@/-]*[A-Za-z0-9._@-](?:#[A-Za-z0-9._-]+)?$/;

function isOpencodeModel(value) {
  return typeof value === 'string' && OPENCODE_MODEL.test(value);
}

/** What an `opencode` cell takes: an OpenCode model, or `inherit`. */
function isOpencodeCell(value) {
  return value === INHERIT || isOpencodeModel(value);
}

function opencodeRefusal(value) {
  return `${describe(value)} is not an OpenCode model: write provider/model, with an optional #variant, or ${INHERIT}`;
}

/**
 * Which pinned models each host's call takes: Claude Code an alias, OpenCode
 * a `provider/model`, Copilot none — there a pinned entry is passed over and
 * the next level answers.
 */
export const PIN_TAKEN = Object.freeze({
  claude: isClaudeModel,
  copilot: () => false,
  opencode: isOpencodeModel,
});

/** An effort the block takes: one of `EFFORTS`, or `inherit` to send none. */
function isEffort(value) {
  return value === INHERIT || EFFORTS.includes(value);
}

function effortRefusal(value) {
  return `${describe(value)} is not an effort: expected one of ${EFFORTS.join(', ')} or ${INHERIT}`;
}

function claudeRefusal(value) {
  return `${describe(value)} is not a model a Claude Code call takes: write one of ${CLAUDE_ALIASES.join(', ')} or ${INHERIT}, since a full model id is refused before the agent launches`;
}

function isModel(value) {
  return typeof value === 'string' && MODEL.test(value);
}

function isMap(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function describe(value) {
  if (value === null || value === undefined) return 'nothing';
  return Array.isArray(value) ? `[${value.join(', ')}]` : JSON.stringify(value);
}
