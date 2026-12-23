// Lists every URL, scp-style git address, IP address and bare domain with its line.
const PATTERNS = [
  ['url', /\b(?:https?|wss?|git|ssh|ftp|file):\/\/[^\s"'`<>()\[\]|\\]*(?:\[[0-9a-f:]+\][^\s"'`<>()|\\]*)?/gi],
  ['scp', /\b[\w.-]+@[\w-]+(?:\.[\w-]+)+:[\w.\/-]+/g],
  ['ip', /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g],
  ['host', /\blocalhost(?::\d+)?\b/g],
  ['domain', /(?<![\w.@\/-])(?:[a-z0-9][a-z0-9-]*\.)+(?:com|org|net|io|dev|ai|app|cloud|co)(?![\w(-])(?!\.\w)(?:\/[^\s"'`<>()\[\]|\\]*)?/gi],
];

export function findUrls(text) {
  const hits = [];
  text.split('\n').forEach((line, index) => {
    const taken = [];
    const found = [];
    for (const [form, pattern] of PATTERNS) {
      for (const match of line.matchAll(pattern)) {
        const start = match.index;
        const end = start + match[0].length;
        if (taken.some(([a, b]) => start < b && end > a)) continue;
        taken.push([start, end]);
        const url = match[0].replace(/[.,;:!?*_}]+$/, '');
        const rest = url.replace(/^[a-z]+:\/\//i, '').replace(/^[^/@]*@/, '');
        found.push({ start, hit: { line: index + 1, url, host: rest.split(/[/?#]/)[0].split(form === 'scp' ? ':' : '\0')[0], form } });
      }
    }
    found.sort((a, b) => a.start - b.start).forEach((f) => hits.push(f.hit));
  });
  return hits;
}
