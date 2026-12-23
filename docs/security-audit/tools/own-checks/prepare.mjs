// Exports the audited commit, runs the own checks and writes the reading groups and manifests.
//   node prepare.mjs --repo DIR --run DIR --work DIR [--plan FILE] [--installed DIR]
// --plan builds data/reading-groups.json from the reading groups of the implementation plan;
// without it the committed data/reading-groups.json is used.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findHidden } from './unicode.mjs';
import { findUrls } from './urls.mjs';
import { readFrontmatter } from './frontmatter.mjs';
import { licenceReport } from './licence.mjs';
import { classify, pointsFor } from './points.mjs';

export const COMMIT = '2e432e7';
const PLUGIN = 'plugins/maister';
const LIMITS = { groupBytes: 150_000, groupLines: 3000, soloBytes: 100_000, sectionLines: 1500, longLine: 2000, wrap: 1500 };

export const countLines = (text) => (text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0));
export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// A file too large for the group limits is allowed only when it is alone in its group.
export function checkGroups(groups, files) {
  const problems = [];
  const seen = new Set();
  for (const group of groups) {
    let bytes = 0;
    let lines = 0;
    for (const path of group.files) {
      if (!files[path]) { problems.push(`${group.id}: unknown file ${path}`); continue; }
      if (seen.has(path)) problems.push(`${group.id}: ${path} is listed more than once`);
      seen.add(path);
      bytes += files[path].bytes;
      lines += files[path].lines;
      if (files[path].bytes > LIMITS.soloBytes && group.files.length > 1) problems.push(`${group.id}: large file ${path} is not alone`);
    }
    if (group.files.length > 1 && bytes > LIMITS.groupBytes) problems.push(`${group.id}: ${bytes} bytes`);
    if (group.files.length > 1 && lines > LIMITS.groupLines) problems.push(`${group.id}: ${lines} lines`);
  }
  for (const path of Object.keys(files)) if (!seen.has(path)) problems.push(`${path} is in no group`);
  return problems;
}

function groupsFromPlan(plan) {
  const groups = [];
  for (const section of plan.split(/^### Task Group /m)) {
    const head = section.match(/^\d+: Reading (r\d\d): (.+?) \(\d+ files?, \d+ lines\)/);
    if (!head) continue;
    const step = section.split('\n').find((l) => / Read in full from the export/.test(l));
    const files = [...step.slice(step.indexOf('Read in full')).matchAll(/`([^`]+)`/g)].map((m) => m[1]);
    groups.push({ id: head[1], title: head[2], files });
  }
  return groups;
}

function walk(root, dir = root, out = new Map()) {
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) walk(root, path, out);
    else if (stat.isSymbolicLink()) out.set(relative(root, path), `link to ${readlinkSync(path)}`);
    else if (stat.isFile()) out.set(relative(root, path), sha256(readFileSync(path)));
    else out.set(relative(root, path), 'special file');
  }
  return out;
}

export const tildeHome = (value) => value.split(homedir()).join('~');

function compareInstalled(exported, installed) {
  const head = [`Installed copy: ${tildeHome(installed)}`, `Compared with: export of ${PLUGIN} at ${COMMIT} (read-only comparison)`];
  if (!existsSync(installed)) return [...head, 'Result: not compared, the folder does not exist'];
  const a = walk(exported);
  const b = walk(installed);
  const only = (x, y) => [...x.keys()].filter((k) => !y.has(k));
  const changed = [...a.keys()].filter((k) => b.has(k) && a.get(k) !== b.get(k));
  const list = (title, items) => [`${title}: ${items.length}`, ...items.map((i) => `  ${tildeHome(i)}`)];
  return [
    ...head,
    `Files in the export: ${a.size}; files in the installed copy: ${b.size}; identical: ${a.size - only(a, b).length - changed.length}`,
    ...list('Changed', changed),
    ...list('Only in the export', only(a, b)),
    ...list('Only in the installed copy', only(b, a)),
  ];
}

function wrapLongLines(text) {
  const out = [];
  const numbers = [];
  text.split('\n').forEach((line, index) => {
    if (line.length <= LIMITS.longLine) return;
    numbers.push(index + 1);
    for (let at = 0, part = 1; at < line.length; at += LIMITS.wrap, part += 1) {
      out.push(`${index + 1}.${part}| ${line.slice(at, at + LIMITS.wrap)}`);
    }
  });
  return { numbers, body: `${out.join('\n')}\n` };
}

// One point of interest per line, so that a large manifest can be read in parts.
function manifestText(manifest) {
  const files = manifest.files.map((file) => {
    const { points, ...rest } = file;
    const head = JSON.stringify(rest, null, 1).slice(0, -2);
    const body = points.map((p) => `   ${JSON.stringify(p)}`).join(',\n');
    return `${head},\n "points": [${body ? `\n${body}\n ` : ''}]\n}`;
  });
  const { files: _, ...rest } = manifest;
  return `${JSON.stringify(rest, null, 1).slice(0, -2)},\n "files": [\n${files.join(',\n')}\n]\n}\n`;
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].slice(2)] = argv[i + 1];
  const repo = resolve(args.repo);
  const run = resolve(args.run);
  const work = resolve(args.work);
  const audit = join(repo, 'docs/security-audit');
  const installed = args.installed ?? join(homedir(), '.claude/plugins/cache/maister-plugins/maister/3.1.0');
  const git = (...a) => execFileSync('git', ['-C', repo, ...a], { maxBuffer: 64 * 1024 * 1024 });
  const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
  const json = (path, value) => put(path, `${JSON.stringify(value, null, 1)}\n`);

  const commit = git('rev-parse', `${COMMIT}^{commit}`).toString().trim();
  const exportRoot = join(work, 'export');
  const plugin = join(exportRoot, PLUGIN);
  if (!existsSync(plugin)) {
    mkdirSync(exportRoot, { recursive: true });
    const tar = git('archive', '--format=tar', commit, PLUGIN);
    execFileSync('tar', ['-x', '-C', exportRoot], { input: tar });
  }
  const paths = git('ls-tree', '-r', '--name-only', commit, '--', PLUGIN).toString().trim().split('\n')
    .map((p) => p.slice(PLUGIN.length + 1));
  const files = {};
  const contents = [];
  for (const path of paths) {
    const data = readFileSync(join(plugin, path));
    const text = data.toString('utf8');
    contents.push({ path, text });
    files[path] = { bytes: data.length, lines: countLines(text), sha256: sha256(data) };
  }

  json(join(run, 'implementation/audit-paths.json'), {
    commit, repository: repo, work, export_root: exportRoot, plugin_root: plugin,
    audit_folder: audit, reading_folder: join(run, 'implementation/reading'), installed_copy: installed, files: paths.length,
  });

  const groupsFile = join(audit, 'data/reading-groups.json');
  const groups = args.plan
    ? groupsFromPlan(readFileSync(args.plan, 'utf8'))
    : JSON.parse(readFileSync(groupsFile, 'utf8')).groups;
  const problems = checkGroups(groups, files);
  if (groups.length !== 38) problems.push(`${groups.length} groups instead of 38`);
  if (problems.length) throw new Error(`reading groups:\n${problems.join('\n')}`);
  const total = (list, key) => list.reduce((sum, p) => sum + files[p][key], 0);
  json(groupsFile, {
    commit, limits: { bytes: LIMITS.groupBytes, lines: LIMITS.groupLines, solo_bytes: LIMITS.soloBytes, section_lines: LIMITS.sectionLines },
    groups: groups.map((g) => ({ id: g.id, title: g.title, bytes: total(g.files, 'bytes'), lines: total(g.files, 'lines'), files: g.files })),
  });

  const checks = join(audit, 'raw/own-checks');
  const byFile = (fn) => contents.flatMap(({ path, text }) => fn(text).map((hit) => ({ path, ...hit })));
  const hidden = byFile(findHidden);
  json(join(checks, 'hidden-characters.json'), { commit, files_checked: paths.length, hits: hidden });
  const urls = byFile(findUrls);
  json(join(checks, 'urls.json'), { commit, files_checked: paths.length, hits: urls });
  const front = contents.filter(({ path }) => path.endsWith('.md')).flatMap(({ path, text }) => {
    const found = readFrontmatter(text);
    return found ? [{ path, closing_line: found.closingLine, keys: found.keys.map((k) => k.key), grants: found.grants }] : [];
  });
  json(join(checks, 'frontmatter.json'), { commit, files: front });
  json(join(checks, 'licence.json'), { commit, ...licenceReport(contents) });

  const allPoints = [];
  for (const group of groups) {
    const manifest = {
      group: group.id, title: group.title, commit,
      record: join(run, `implementation/reading/${group.id}.json`),
      schema: join(audit, 'tools/schema.md'),
      files: group.files.map((path) => {
        const { text } = contents.find((c) => c.path === path);
        const points = pointsFor(path, text);
        allPoints.push(...points.map((p) => ({ path, ...p })));
        const entry = { path, absolute: join(plugin, path), sha256: files[path].sha256, bytes: files[path].bytes,
          lines_total: files[path].lines, ...classify(path) };
        if (files[path].bytes > LIMITS.soloBytes) entry.read_in_sections_of = LIMITS.sectionLines;
        const long = wrapLongLines(text);
        if (long.numbers.length) {
          const wrapped = join(work, 'wrapped', `${path.replaceAll('/', '__')}.txt`);
          put(wrapped, long.body);
          entry.long_lines = long.numbers;
          entry.wrapped = wrapped;
        }
        return { ...entry, points };
      }),
    };
    put(join(run, `implementation/reading/manifest-${group.id}.json`), manifestText(manifest));
  }
  const counts = {};
  for (const p of allPoints) counts[p.cat] = (counts[p.cat] ?? 0) + 1;
  json(join(checks, 'points.json'), { commit, total: allPoints.length, by_category: counts, points: allPoints });
  put(join(audit, 'raw/installed-copy.txt'), `${compareInstalled(plugin, installed).join('\n')}\n`);
  console.log(JSON.stringify({ files: paths.length, groups: groups.length, hidden: hidden.length, urls: urls.length, points: counts }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
