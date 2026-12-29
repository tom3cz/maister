/**
 * PreToolUse (Bash): block data-loss commands from subagents.
 *
 * Its scope is narrow on purpose. It judges subagents only: the main agent (no
 * `agent_type`) is always let through, and the user's own permissions govern
 * it. And it judges only commands that throw work away — a stash, a hard reset,
 * a checkout or clean of the tree, a forced push, `rm -rf`. It is not a guard
 * on the main session, and not on outward actions such as a commit, a push or a
 * pull request, which the host's permissions and the person decide.
 *
 * Registered in the exec form, zero dependencies, Node >= 20. A whitelist
 * approach: only an agent named below bypasses the check, so a new agent is
 * protected by default.
 *
 * Hook input (stdin): JSON with agent_type, tool_input.command, etc.
 * Hook output: a deny in the host's PreToolUse shape to block, or exit 0 with no
 * output to allow. Input that is not JSON cannot be judged, so it is denied with
 * exit 2, the reason on stderr as well (fail closed — never fail open).
 *
 * The deny goes out in the host's PreToolUse output shape: Claude Code reads it
 * under hookSpecificOutput, GitHub Copilot CLI as a top-level permissionDecision.
 * The Copilot build sets HOOK_SHAPE to copilot in its own copy. A host
 * names a plugin's agent with its plugin and a colon as a prefix, so the
 * whitelist is matched on the bare name or on this plugin's own spelling of it,
 * `maister:<name>`. An agent under any other prefix, another plugin's or a
 * project's of the same name, is judged like any other agent.
 *
 * The judgement itself is `judge`, which the OpenCode plugin calls in-process
 * with the host named. OpenCode registers every Maister agent as
 * `maister-<name>`, and a model's hidden copy as `maister-<name>--<slug>`, which
 * is judged as its base agent; there only a Maister agent is judged, and the
 * PowerShell and cmd forms of the same data loss are refused as well, since
 * its shell tool may be either on Windows. This script's stdin entry runs only
 * when Node was started on it (`isMainModule`), for Claude Code and Copilot.
 */

import fs from 'node:fs';

import { SHIPPED_HOST } from '../lib/host.mjs';
import { byHost } from '../lib/host-env.mjs';
import { isMainModule } from '../lib/stdin.mjs';

const HOOK_SHAPE = 'claude';

// Agents that need a command this hook blocks, each with its reason:
// - test-suite-runner: runs the project's own test and check commands as the
//   project spells them, which may clear output with one, and removes the
//   export of the base it re-runs failures in.
// Note: task-group-implementer is NOT whitelisted — destructive commands are
// blocked to prevent a rogue git stash/reset --hard from clobbering sibling
// implementers running in parallel waves.
const WHITELIST = ['test-suite-runner'];
const OWN_PREFIX = 'maister:';

// `git stash list` and `git stash show` only read the stash, so they pass;
// any other stash subcommand, a bare `git stash` included, is blocked.
const DESTRUCTIVE = /git\s+stash(?!\s+(?:list|show)\b)|git\s+reset\s+--hard|git\s+checkout\s+--\s+\.|git\s+checkout\s+\.\s*$|git\s+clean|git\s+push\s+(-f|--force)|rm\s+-rf/im;

/**
 * How each host names a Maister agent, and which agents and forms it judges:
 * `prefix`, this plugin's own spelling of an agent; `ownOnly`, whether only an
 * agent under that prefix is judged (on Claude Code and Copilot every subagent
 * is); `copies`, whether a `--<slug>` suffix names a model's copy of the base
 * agent; `windows`, whether the PowerShell and cmd forms are refused too.
 */
export const AGENT_NAMING = {
  claude: { prefix: OWN_PREFIX, ownOnly: false, copies: false, windows: false },
  copilot: { prefix: OWN_PREFIX, ownOnly: false, copies: false, windows: false },
  opencode: { prefix: 'maister-', ownOnly: true, copies: true, windows: true },
};

/** What separates an OpenCode agent's id from the model slug of its hidden copy. */
const COPY_MARK = '--';

// PowerShell: Remove-Item or one of its aliases, with a recurse switch (any
// prefix of -Recurse; nothing else Remove-Item takes starts with r) and a force
// switch (-fo and longer: a bare -f could be -Filter), in any order.
const REMOVE_ITEM = /(?:^|[\s"'({@&])(?:remove-item|rm|ri|del|erase|rd|rmdir)(?=$|[\s"')])/i;
const RECURSE = /(?:^|\s)-r(?:e(?:c(?:u(?:r(?:se?)?)?)?)?)?(?=$|[\s:"')])/i;
const FORCE = /(?:^|\s)-fo(?:r(?:ce?)?)?(?=$|[\s:"')])/i;
// cmd: rd or rmdir with /s; del or erase with /s and /q or /f. A switch
// cluster such as /S/Q is read switch by switch.
const RD = /(?:^|[\s"'(@&])(?:rd|rmdir)(?=$|[\s"'/])/i;
const DEL = /(?:^|[\s"'(@&])(?:del|erase)(?=$|[\s"'/])/i;
const SWITCHES = /(?:^|[\s"'])((?:\/[a-z](?=$|[\s"'/]))+)/gi;

/** The cmd switch letters a command segment carries, lowercased. */
function switchesOf(segment) {
  const letters = new Set();
  for (const match of segment.matchAll(SWITCHES)) {
    for (const letter of match[1].split('/').filter(Boolean)) letters.add(letter.toLowerCase());
  }
  return letters;
}

/**
 * Does `command` hold a PowerShell or cmd form of a recursive removal? Each
 * segment between `;`, `|`, `&` and line ends is judged alone, so a form inside
 * `cmd /c` or `powershell -Command` is found where it stands.
 */
function windowsForm(command) {
  return command.split(/[;|&\r\n]+/).some(segment => {
    if (REMOVE_ITEM.test(segment) && RECURSE.test(segment) && FORCE.test(segment)) return true;
    const switches = switchesOf(segment);
    if (!switches.has('s')) return false;
    return RD.test(segment) || (DEL.test(segment) && (switches.has('q') || switches.has('f')));
  });
}

/**
 * Judge one shell command a host's agent is about to run. `agent` is the
 * agent's id as the host reports it, empty for the main session; `host` is
 * `claude`, `copilot` or `opencode` (an unknown host throws). Returns the deny
 * reason the host shows the model — `Destructive command blocked for agent
 * '<agent>': <the command's first 80 characters>` — or null to let the call
 * through. A judged agent's command that is not a string cannot be read, and is
 * denied.
 */
export function judge({ agent, command, host }) {
  const naming = byHost(AGENT_NAMING, host);
  const id = typeof agent === 'string' ? agent : '';
  if (id === '') return null;
  const own = id.startsWith(naming.prefix);
  if (naming.ownOnly && !own) return null;
  let name = own ? id.slice(naming.prefix.length) : id;
  if (naming.copies && name.includes(COPY_MARK)) name = name.slice(0, name.indexOf(COPY_MARK));
  if (WHITELIST.includes(name)) return null;
  if (typeof command !== 'string') return `maister guard: the command of agent '${id}' cannot be read, so it is denied`;
  if (!DESTRUCTIVE.test(command) && !(naming.windows && windowsForm(command))) return null;
  const shown = Array.from(command).slice(0, 80).join('');
  return `Destructive command blocked for agent '${id}': ${shown}`;
}

/** One deny payload, in the host's shape. */
function denyJson(reason) {
  const decision = { permissionDecision: 'deny', permissionDecisionReason: reason };
  return JSON.stringify(HOOK_SHAPE === 'copilot' ? decision : { hookSpecificOutput: { hookEventName: 'PreToolUse', ...decision } });
}

/** The stdin entry: one hook payload in, a deny out or nothing. */
function main() {
  let input;
  try {
    input = JSON.parse(fs.readFileSync(0, 'utf8'));
  } catch {
    // The deny on stdout is what the model reads; the reason also goes to stderr,
    // which is the only channel the operator watching the terminal sees.
    process.stdout.write(`${denyJson('maister guard: unreadable hook input')}\n`);
    process.stderr.write('maister guard: the hook input is not JSON, so the call cannot be judged and is denied.\n');
    process.exit(2);
  }

  const agentType = typeof input?.agent_type === 'string' ? input.agent_type : '';
  const command = typeof input?.tool_input?.command === 'string' ? input.tool_input.command : '';
  const reason = judge({ agent: agentType, command, host: SHIPPED_HOST });
  if (reason !== null) process.stdout.write(`${denyJson(reason)}\n`);
  process.exitCode = 0;
}

if (isMainModule(import.meta.url)) main();
