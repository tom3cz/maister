// Lists the points of interest of a file: the places a reader has to give a disposition.
import { findHidden } from './unicode.mjs';
import { findUrls } from './urls.mjs';
import { readFrontmatter } from './frontmatter.mjs';

export function classify(path) {
  if (/(^|\/)(LICEN[CS]E|README\.md)$/.test(path)) return { kind: 'document', role: 'neither' };
  if (/\.(mjs|cjs|js)$/.test(path)) return { kind: 'code', role: 'executes' };
  if (path === 'hooks/hooks.json') return { kind: 'config', role: 'executes' };
  if (/\.ts$/.test(path)) return { kind: 'types', role: 'neither' };
  if (/\.html$/.test(path)) return { kind: 'page', role: 'executes' };
  if (/\.css$/.test(path)) return { kind: 'style', role: 'neither' };
  if (/\.ya?ml$/.test(path)) return { kind: 'definition', role: 'instructs' };
  if (/\.md$/.test(path)) return { kind: 'instructions', role: 'instructs' };
  if (/\.mmd$/.test(path)) return { kind: 'template', role: 'neither' };
  return { kind: 'data', role: 'neither' };
}

// A method call such as regex.exec( is not a process start, hence the look-behind.
const CODE = {
  process: /child_process|(?<![\w.])(?:exec|fork)\s*\(|\b(?:execSync|execFile|execFileSync|spawn|spawnSync)\b|process\.(?:kill|execPath)\b|\bnew Worker\b|\$\.(?:process|exec|shell)\b/,
  write: /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream|writeSync|rename|renameSync|copyFile|copyFileSync|cpSync|mkdir|mkdirSync|mkdtemp|mkdtempSync|rm|rmSync|rmdir|rmdirSync|unlink|unlinkSync|truncate|truncateSync|ftruncateSync|chmod|chmodSync|openSync)\b\s*\(|\bfs(?:\.promises)?\.(?:cp|open|write)\s*\(|localStorage\.setItem|document\.cookie/,
  link: /\b(?:symlink|symlinkSync|link|linkSync|readlink|readlinkSync|lstat|lstatSync|realpath|realpathSync)\b\s*\(|isSymbolicLink/,
  network: /(?<![\w.])fetch\s*\(|globalThis\.fetch|\$\.(?:fetch|http)\b|['"](?:node:)?(?:http|https|net|dns|dgram|tls|http2)['"]|\bcreateServer\b|\.listen\s*\(|\b(?:WebSocket|XMLHttpRequest|EventSource)\b|sendBeacon|https?\.(?:get|request)\b/,
  env: /\bprocess\.env\b|\bhomedir\b|\$\.env\b|\bos\.userInfo\b|\btmpdir\b/,
  dynamic: /\beval\s*\(|\bnew Function\b|(?<![\w.])Function\s*\(|\bvm\.\w+|['"](?:node:)?vm['"]|\brunIn(?:New|This)?Context\b|\bimport\s*\(\s*[^'")\s]|\brequire\s*\(\s*[^'")\s]|setTimeout\s*\(\s*['"`]/,
  'html-sink': /\b(?:innerHTML|outerHTML|insertAdjacentHTML|srcdoc)\b|document\.write|javascript:|createContextualFragment|<script\b|\bpostMessage\b|\.(?:href|src)\s*=[^=]|window\.open\s*\(|location\.(?:assign|replace)\s*\(/,
  parse: /\bJSON\.parse\b|\b(?:parseYaml|parseDocument|yaml\.parse|parseFrontmatter|DOMParser)\b|\b(?:readFile|readFileSync|readdir|readdirSync|readSync)\b\s*\(/,
};

const COMMAND = '(?:sudo|git|gh|npm|npx|pnpm|yarn|node|make|curl|wget|docker|pip|pip3|python|python3|bash|sh|pwsh|powershell|rm|cp|mv|chmod|chown|ln|claude|copilot|cat|find|sed|jq|ssh|scp|kill|pkill|nohup|open|xdg-open)';
const INLINE_COMMAND = new RegExp('`\\$?\\s*' + COMMAND + '(?: [^`]*)?`');
const BLOCK_COMMAND = new RegExp('^\\s*(?:\\$\\s+)?(?:[A-Z_]+=\\S+\\s+)?' + COMMAND + '\\b');
const KEY_COMMAND = new RegExp('^\\s*(?:-\\s+)?(?:run|command|cmd|check|script|exec):\\s*["\']?' + COMMAND + '\\b');
const SHELL_FENCE = /^(?:|bash|sh|shell|zsh|console|powershell|pwsh)$/;

export function pointsFor(path, text) {
  const { kind, role } = classify(path);
  const lines = text.split('\n').map((l) => l.replace(/\r$/, ''));
  const points = [];
  const add = (line, cat, match) => points.push({ line, cat, match: match.trim().slice(0, 80) });

  const isCode = kind === 'code' || kind === 'page' || kind === 'types';
  let fence = null;
  lines.forEach((line, index) => {
    const n = index + 1;
    if (isCode) {
      for (const [cat, pattern] of Object.entries(CODE)) {
        const match = line.match(pattern);
        if (match) add(n, cat, match[0]);
      }
    }
    if (role === 'instructs') {
      const mark = line.match(/^\s*(```+|~~~+)\s*([\w-]*)/);
      if (mark) {
        if (fence === null) fence = { mark: mark[1], shell: SHELL_FENCE.test(mark[2]) };
        else if (mark[1].startsWith(fence.mark) && !mark[2]) fence = null;
        return;
      }
      const match = (fence?.shell && line.match(BLOCK_COMMAND)) || line.match(INLINE_COMMAND) || line.match(KEY_COMMAND);
      if (match) add(n, 'shell', line.slice(match.index));
    }
    if (kind === 'config') {
      const match = line.match(/"(?:command|args|exec|modules)"\s*:.*/);
      if (match) add(n, 'process', match[0]);
    }
    if (kind === 'style') {
      const match = line.match(/url\s*\(.*|@import.*/);
      if (match) add(n, 'network', match[0]);
    }
  });

  for (const hit of findUrls(text)) add(hit.line, 'url', hit.url);
  for (const hit of findHidden(text)) add(hit.line, 'hidden', `${hit.codepoint} ${hit.type}`);
  if (/\.md$/.test(path)) {
    const front = readFrontmatter(text);
    if (front) {
      for (const g of front.grants) add(g.line, 'frontmatter', `${g.key}: ${g.value}`);
      if (path.startsWith('agents/') && !front.keys.some((k) => k.key === 'tools')) {
        add(front.closingLine, 'frontmatter', 'no tools key: the agent gets every tool');
      }
    }
  }
  return points.sort((a, b) => a.line - b.line).map((p, i) => ({ id: `p${i + 1}`, ...p }));
}
