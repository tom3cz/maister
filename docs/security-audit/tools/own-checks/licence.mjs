// Collects the licence statements of the plugin: licence files, manifest field and per-file notices.
const NOTICE = /SPDX-License-Identifier|\bcopyright\b|©|\(c\)\s*\d{4}|\blicen[cs]ed under\b|\b(?:MIT|Apache|GPL|BSD|MPL) licen[cs]e\b/i;

export function licenceReport(files) {
  const licenceFiles = [];
  const manifest = [];
  const notices = [];
  for (const { path, text } of files) {
    if (/(^|\/)(LICEN[CS]E|COPYING|NOTICE)(\.\w+)?$/i.test(path)) {
      licenceFiles.push({ path, firstLine: text.split('\n').find((l) => l.trim())?.trim() ?? '' });
    }
    if (path === '.claude-plugin/plugin.json') {
      const value = JSON.parse(text).license ?? null;
      manifest.push({ path, license: value });
    }
    text.split('\n').forEach((line, index) => {
      if (NOTICE.test(line)) notices.push({ path, line: index + 1, text: line.trim().slice(0, 200) });
    });
  }
  return { licenceFiles, manifest, notices };
}
