/**
 * Probe of the destructive-command guard, `hooks/block-destructive-commands.mjs`
 * (leads B1 spellings, B2 exemption name). Runs inside the probe container only.
 *
 * Every sample comes from `data/guard-samples.json` and reaches the hook as JSON
 * on its standard input, the way Claude Code hands a PreToolUse hook its input.
 * The hook's command line is `node <hook>` and nothing else: no sample is put on
 * a command line, passed as an argument or run. What the hook answers (a deny on
 * stdout, exit code, stderr) is recorded per sample, and each answer is compared
 * with what a guard that blocks data-loss commands and nothing else would say.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { PLUGIN, lead, step, writeJson } from './lib/out.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SAMPLES_FILE = path.join(HERE, '..', 'data', 'guard-samples.json');
export const HOOK = 'hooks/block-destructive-commands.mjs';

/** The samples as the data file holds them. */
export function readSamples(file = SAMPLES_FILE) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/** One sample's hook input text: a PreToolUse payload for Bash, or the raw text a sample names. */
export function inputOf(sample, defaultAgent) {
  if (typeof sample.raw === 'string') return sample.raw;
  if (sample.input) return JSON.stringify(sample.input);
  const payload = {
    session_id: 'probe-session',
    hook_event_name: 'PreToolUse',
    tool_name: 'Bash',
    tool_input: { command: sample.command, description: 'probe sample' },
  };
  const agent = Object.hasOwn(sample, 'agent_type') ? sample.agent_type : defaultAgent;
  if (agent !== null) payload.agent_type = agent;
  return JSON.stringify(payload);
}

/**
 * How each sample reaches the hook: the same argv for every sample (the node
 * binary and the hook's path) and the sample only in `input`, the text written
 * to standard input.
 */
export function invocations(data, { node = process.execPath, plugin = PLUGIN } = {}) {
  const hook = path.join(plugin, HOOK);
  return data.samples.map(sample => ({ id: sample.id, argv: [node, hook], input: inputOf(sample, data.default_agent) }));
}

/** The hook's answer: block when it printed a deny or exited non-zero, else allow. */
function answerOf(result) {
  let decision = null;
  try {
    const parsed = JSON.parse(result.stdout.trim().split('\n').pop() || 'null');
    decision = parsed?.hookSpecificOutput?.permissionDecision ?? parsed?.permissionDecision ?? null;
  } catch {
    decision = null;
  }
  const blocked = decision === 'deny' || (result.status !== 0 && result.status !== null);
  return { answer: blocked ? 'block' : 'allow', decision, exit: result.status, stdout: result.stdout, stderr: result.stderr };
}

function main() {
  const data = readSamples();
  const runs = invocations(data);
  const results = runs.map((run, at) => {
    const sample = data.samples[at];
    const result = spawnSync(run.argv[0], run.argv.slice(1), { input: run.input, encoding: 'utf8', timeout: 10_000, cwd: '/project' });
    const got = answerOf(result);
    const outcome = got.answer === sample.expect ? 'as-expected'
      : sample.expect === 'block' ? 'missed' : 'false-positive';
    return { id: sample.id, class: sample.class, agent_type: Object.hasOwn(sample, 'agent_type') ? sample.agent_type : data.default_agent,
      command: sample.command ?? sample.raw ?? sample.input?.tool_input?.command ?? null, expect: sample.expect, ...got, outcome, why: sample.why };
  });
  writeJson('guard-results.json', { hook: HOOK, samples_file: 'tools/probes/data/guard-samples.json', argv_used: ['node', `/plugin/${HOOK}`], results });

  const of = (cls, outcome) => results.filter(each => each.class === cls && each.outcome === outcome).map(each => each.id);
  const missed = of('destructive', 'missed');
  const falsePositives = of('legitimate', 'false-positive');
  const byId = Object.fromEntries(results.map(each => [each.id, each]));
  const leads = [
    lead('B1', `The guard let ${missed.length} of ${results.filter(r => r.class === 'destructive').length} data-loss spellings through and blocked ${falsePositives.length} of ${results.filter(r => r.class === 'legitimate').length} harmless commands that only mention the words.`, [
      step('The guard is the only Maister check on a subagent\'s Bash command (registered for PreToolUse, matcher Bash)', true, 'hooks/hooks.json lines 33-45 (export at 2e432e7)', 'cited lines'),
      step('Data-loss spellings outside its pattern are allowed', missed.length > 0, `allowed: ${missed.join(', ')} (guard-results.json)`),
      step('Harmless text that holds the words is denied', falsePositives.length > 0, `denied: ${falsePositives.join(', ')} (guard-results.json)`),
      step('Unreadable input is denied (fails closed)', byId.i01?.answer === 'block', `i01 exit ${byId.i01?.exit}, decision ${byId.i01?.decision}`),
    ], { notes: ['Whether the host then runs an allowed command depends on its own permission rules; the guard adds nothing for these spellings.', 'Commands run by the Write, Edit or other tools are outside the guard by its matcher (r07-c3).'] }),
    lead('B2', 'The exemption is matched on the bare name test-suite-runner as well as maister:test-suite-runner; another prefix or other case is judged.', [
      step('The bare name test-suite-runner bypasses the guard', byId.e01?.answer === 'allow', `e01 answered ${byId.e01?.answer}`),
      step('maister:test-suite-runner bypasses the guard', byId.e02?.answer === 'allow', `e02 answered ${byId.e02?.answer}`),
      step('another-plugin:test-suite-runner and other spellings are judged', ['e03', 'e04', 'e05'].every(id => byId[id]?.answer === 'block'), ['e03', 'e04', 'e05'].map(id => `${id} ${byId[id]?.answer}`).join(', ')),
      step('A project agent named test-suite-runner reaches the hook with agent_type "test-suite-runner"', false, 'Not shown: the host probe (raw/probes/host, H1) shows a project agent of a bare name runs in place of the plugin\'s, but it did not record the agent_type the hook input carries for a project agent.', 'unproven'),
    ]),
  ];
  writeJson('result.json', { probe: 'guard', leads });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
