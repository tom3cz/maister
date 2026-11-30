/**
 * Autonomous mode: the one predicate every engine reader of it shares.
 *
 * A development run started with `--autonomous` on Claude Code records
 * `orchestrator.options.autonomous: true` at its freeze. While the run is
 * watched from its own terminal, the engine takes an eligible recommended
 * checkpoint answer itself (node-brief), prints the mode line on every brief,
 * names the in-step asks as autonomous, credits the verification loop's own
 * "Continue as is" when only warnings are open (runner) and projects the badge
 * (dashboard). The rules are `references/autonomous-mode.md`.
 *
 * The predicate is false on the Copilot build (`SHIPPED_HOST`, which the build
 * rewrites), under any driver that is not the terminal, and whenever the key
 * is not `true`, so every path it gates runs exactly as before. It refuses
 * nothing and writes nothing.
 *
 * Zero dependencies, `node:` builtins only, Node >= 20.
 */

import { SHIPPED_HOST } from '../../../../lib/host.mjs';
import { isTerminalDriver } from './driver.mjs';

/**
 * Whether `doc` is an autonomous run on this host: the plugin ships for Claude
 * Code, the run is driven from its terminal, and its options record
 * `autonomous: true`, exactly.
 */
export function autonomousRun(doc, host = SHIPPED_HOST) {
  const options = doc?.orchestrator?.options;
  return host === 'claude' && isTerminalDriver(doc) && options !== null && typeof options === 'object' && options.autonomous === true;
}

/**
 * The line an autonomous continue shows and records as the gate's headline:
 * "<X> approved autonomously" for an "Approve <x>" title, else
 * `"<title>" continued autonomously` — the wording `configContinueLine` uses
 * for the project's config.
 */
export function autonomousContinueLine(title) {
  const text = typeof title === 'string' ? title.trim() : '';
  const match = /^approve\s+(.+)$/i.exec(text);
  if (match) return `${match[1][0].toUpperCase()}${match[1].slice(1)} approved autonomously`;
  return `"${text}" continued autonomously`;
}
