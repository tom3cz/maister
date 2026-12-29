/**
 * The host this copy of the plugin ships for. The source tree is Claude Code's
 * plugin; the Copilot CLI build and the OpenCode build each rewrite the one
 * line below, to `'copilot'` and `'opencode'`, and stop when it is not there.
 * The plugin's name is the same on every host, so the name cannot say which
 * host a copy is for.
 */
export const SHIPPED_HOST = 'claude';
