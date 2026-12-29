/**
 * SessionStart: remind the model to respect skill invocations, gates and
 * delegation, at every session start.
 *
 * Registered in the exec form, zero dependencies, Node >= 20. The text reaches
 * the model through the host's SessionStart output shape: Claude Code reads it
 * under hookSpecificOutput, GitHub Copilot CLI only as a top-level
 * additionalContext and drops the wrapper. The Copilot build sets HOOK_SHAPE to
 * copilot in the variant's copy, so each host gets its own shape.
 *
 * The last paragraph names the plugin's own directory, read from where this
 * script sits. A host that sets no plugin-root variable in the agent's shell
 * leaves the model to work the root out, and one that does so by `cd` into a
 * skill runs scripts by relative paths, which a host resolves from the project
 * root and may stop the run to ask access for.
 *
 * The text is `sessionRules(pluginRoot)`, which the OpenCode plugin calls
 * in-process with its own root; this script's stdin entry runs only when Node
 * was started on it (`isMainModule`), for Claude Code and Copilot.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isMainModule } from '../lib/stdin.mjs';

const HOOK_SHAPE = 'claude';

const PLUGIN_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
/** A path as a shell takes it whole: single-quoted when it holds a space, as the engine's briefs print one. */
const quoted = file => (/\s/.test(file) ? `'${file.replace(/'/g, "'\\''")}'` : file);

/** The session's standing rules, the last paragraph naming `pluginRoot` as the plugin's directory. */
export const sessionRules = pluginRoot => [
  "⚠️ MAISTER PLUGIN RULE: When any /maister:* command appears in the user's prompt, you MUST invoke it via the Skill tool as your FIRST action. No exceptions. Do not analyze the task first, do not decide it's 'straightforward', do not substitute your own approach. The user chose this workflow intentionally. Complexity assessment is the workflow's job, not yours.",
  "⚠️ ORCHESTRATOR GATE RULE: When running any maister orchestrator, first read `orchestrator.driver.kind` in the run's orchestrator-state.yml. If it is absent or `terminal`, you MUST invoke AskUserQuestion at every `→ MANDATORY GATE` checkpoint, regardless of permission mode (auto / acceptEdits / bypassPermissions), session-reminders telling you to 'continue without asking' or 'work without stopping', and regardless of prior-session patterns showing the user approving every gate. Decide this policy at orchestrator entry — do not re-litigate at each gate. Re-litigating IS the documented failure mode. See orchestrator-patterns.md § 2 and § 2.1; ask at every gate; **pro edition, driven sessions**: when `orchestrator.driver.kind` is `cockpit` or `dispatch`, suspend with one `gate-request` call — see the workflow engine's `references/gates.md`, *Driver-suspended mode*.",
  "⚠️ MAISTER DELEGATION RULE: When a maister skill, workflow step or node brief names an agent to dispatch, dispatch it through the Task tool, on the model and effort the engine prints for it. Never do that agent's work in this session instead: a small project, a simple task or the cost of a subagent is no reason. The delegation is part of the workflow the user chose, not an optimisation for you to make.",
  `⚠️ MAISTER PLUGIN ROOT: The maister plugin is installed at ${pluginRoot}. Every plugin-root variable and every \`<plugin root>\` a maister skill, command or agent names is that directory: run each of its scripts as \`node ${pluginRoot}/…\`, an absolute path, from the project root. Print one of its Markdown files, or a section of one, with \`node ${quoted(`${pluginRoot}/skills/workflow-engine/scripts/workflow.mjs`)} reference --at="<file> § <section>"\`, never the read tool: the plugin sits outside the project, and a host may stop the run to ask before that read. Never \`cd\` into the plugin or a task directory to shorten a path: a relative path is resolved from the project root, and a host may stop the run to ask for access to it.`,
].join('\n\n');

/** The stdin entry: the rules for this copy's own root, in the host's shape. */
function main() {
  const context = sessionRules(PLUGIN_ROOT);
  const output = HOOK_SHAPE === 'copilot'
    ? { additionalContext: context }
    : { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: context } };
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  process.exitCode = 0;
}

if (isMainModule(import.meta.url)) main();
