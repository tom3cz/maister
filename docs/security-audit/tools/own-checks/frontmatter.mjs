// Reads the frontmatter keys that decide what a skill, agent or command may use.
const GRANT_KEYS = ['tools', 'allowed-tools', 'disallowedTools', 'disallowed-tools', 'model', 'effort', 'permissionMode', 'hooks', 'mcpServers'];

export function readFrontmatter(text) {
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  if (lines[0] !== '---') return null;
  const end = lines.indexOf('---', 1);
  if (end < 0) return null;
  const keys = [];
  for (let i = 1; i < end; i += 1) {
    const match = lines[i].match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    for (let j = i + 1; j < end && /^\s+\S|^- /.test(lines[j]); j += 1) value += ` ${lines[j].trim()}`;
    keys.push({ key: match[1], value: value.trim(), line: i + 1 });
  }
  return { closingLine: end + 1, keys, grants: keys.filter((k) => GRANT_KEYS.includes(k.key)) };
}
