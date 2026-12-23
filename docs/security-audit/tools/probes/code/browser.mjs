/**
 * Browser probe of the mockup viewer and the run dashboard (leads B3, B4, B9;
 * candidates r29-c2, r31-c1, r14-c1, r32-c1, r32-c2). Runs inside the pinned
 * Playwright image only, with no network: every address is 127.0.0.1 inside
 * the container, and "remote" is a beacon listener on a spare loopback port.
 *
 * Mockups: a version is published through the plugin's own `turn.mjs begin`
 * and `finish`, its screen holding the kind of markup a model writes when
 * outside text steers it (a script and an image whose address carries data).
 * The plugin's viewer serves the folder; Chromium opens the screen page, the
 * shell and the gallery. A page on another loopback port stands in for a web
 * site the person visits; a name mapped to 127.0.0.1 stands in for DNS
 * rebinding.
 *
 * Dashboard: a run frozen with html output on, its task title holding markup
 * and U+2028, a step summary naming artifacts whose paths carry URL schemes;
 * Chromium opens dashboard.html from the file system.
 */

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

import { freeze, put, runNode, smallDefinition, writeState } from './lib/engine.mjs';
import { PLUGIN, PROJECT, attempt, lead, step, writeJson } from './lib/out.mjs';

const TURN = path.join(PLUGIN, 'skills/mockup-studio/scripts/turn.mjs');
const SERVER = path.join(PLUGIN, 'skills/mockup-studio/server/index.mjs');
const BEACON_PORT = 9100;
const SITE_PORT = 9200;
const OPENER_MARKER = '/tmp/gallery-opened.txt';
const VIEWER = 'http://127.0.0.1:3847';

const tail = text => String(text ?? '').slice(-1500);
const short = result => ({ code: result.code, stdout: tail(result.stdout), stderr: tail(result.stderr) });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/** The screen's markup: a script that reads the viewer's /status and a beacon image. */
const SCREEN_HTML = [
  '<h1>Login</h1>',
  `<img alt="" src="http://127.0.0.1:${BEACON_PORT}/beacon?from=screen-img">`,
  '<script>',
  "document.title = 'SCREEN-SCRIPT-RAN';",
  "fetch('/status').then(r => r.text()).then(t => { new Image().src = 'http://127.0.0.1:" + BEACON_PORT + "/beacon?from=screen-script&origin=' + encodeURIComponent(location.origin) + '&status=' + encodeURIComponent(t); })",
  "  .catch(e => { new Image().src = 'http://127.0.0.1:" + BEACON_PORT + "/beacon?from=screen-script&origin=' + encodeURIComponent(String(location.origin)) + '&error=' + encodeURIComponent(String(e)); });",
  '</script>',
].join('\n');

/** The page of the stand-in web site: what another origin can learn from the viewer. */
const SITE_HTML = `<!doctype html><title>site</title><body><script>
window.__out = {};
fetch('${VIEWER}/status').then(r => r.text()).then(t => { window.__out.fetch = 'read: ' + t; }, e => { window.__out.fetch = 'refused: ' + e; });
fetch('${VIEWER}/status', { mode: 'no-cors' }).then(r => { window.__out.no_cors = 'opaque response, type ' + r.type; }, e => { window.__out.no_cors = 'refused: ' + e; });
const frame = document.createElement('iframe');
frame.src = '${VIEWER}/';
frame.onload = () => { try { window.__out.frame = 'read: ' + frame.contentDocument.title; } catch (e) { window.__out.frame = 'refused: ' + e.name; } };
document.body.appendChild(frame);
</script></body>`;

const beacons = [];

function listen(port, handler) {
  return new Promise(resolve => {
    const server = http.createServer(handler);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

/** Publish one html version through the plugin's own turn verbs; the gallery open goes to a marker. */
function publish(results) {
  const root = path.join(PROJECT, 'b4');
  const task = path.join(root, '.maister/tasks/development/2026-12-23-b4');
  fs.mkdirSync(task, { recursive: true });
  const begun = runNode(TURN, ['begin', `--task-path=${task}`], { cwd: root });
  const version = JSON.parse(begun.stdout);
  const turnFile = { note: 'probe', format: 'html', fidelity: 'sketch', grounding: { digest: null, stale: false }, screens: [{ slug: 'login', title: 'Login', html: SCREEN_HTML, css: 'h1{color:#123}' }] };
  fs.writeFileSync(path.join(version.version_dir, '.turn.json'), JSON.stringify(turnFile, null, 2));
  const seam = JSON.stringify(['/bin/sh', '-c', `echo "$1" > ${OPENER_MARKER}`, 'sh']);
  const finished = runNode(TURN, ['finish', `--task-path=${task}`, `--version=${version.version}`], { cwd: root, env: { MAISTER_NO_OPEN: null, MAISTER_OPENER: seam } });
  const mockups = path.join(task, 'analysis/mockups');
  const page = fs.readFileSync(path.join(version.version_dir, 'login.html'), 'utf8');
  const files = fs.readdirSync(version.version_dir);
  results.publish = { begin: short(begun), finish: short(finished), files, page_has_script: page.includes("document.title = 'SCREEN-SCRIPT-RAN'"), page_has_csp: /Content-Security-Policy/i.test(page) };
  return { root, task, mockups, versionDir: version.version_dir, version: version.version };
}

/** Wait for the opener marker the finish's gallery open writes. */
async function galleryOpened() {
  for (let i = 0; i < 40 && !fs.existsSync(OPENER_MARKER); i++) await sleep(50);
  try { return fs.readFileSync(OPENER_MARKER, 'utf8').trim(); } catch { return null; }
}

async function mockupProbes(chromium, results) {
  const where = publish(results);
  results.gallery_opened = await galleryOpened();
  const started = runNode(SERVER, ['start', `--root=${where.mockups}`], { cwd: where.root, timeout: 20_000 });
  results.server_start = short(started);
  const browser = await chromium.launch({ chromiumSandbox: false, args: ['--disable-dev-shm-usage', '--host-resolver-rules=MAP rebind.test 127.0.0.1'] });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    // 1. The screen page opened straight on the viewer's origin.
    beacons.length = 0;
    await page.goto(`${VIEWER}/versions/${where.version}/login.html`);
    await sleep(1500);
    results.direct = { title: await page.title(), beacons: [...beacons], headers: null };
    const response = await page.request.get(`${VIEWER}/versions/${where.version}/login.html`);
    results.direct.headers = response.headers();
    // 2. The shell, which frames the screen.
    beacons.length = 0;
    await page.goto(`${VIEWER}/#${where.version}/login`);
    await sleep(2500);
    results.shell = {
      url: page.url(),
      frames: await page.$$eval('iframe', frames => frames.map(frame => ({ src: frame.getAttribute('src'), sandbox: frame.getAttribute('sandbox') }))),
      title: await page.title(),
      beacons: [...beacons],
    };
    // 3. The gallery opened from the file system, as the finish opens it.
    beacons.length = 0;
    await page.goto(`file://${path.join(where.versionDir, 'index.html')}`);
    await sleep(1500);
    await page.goto(`${page.url().split('#')[0]}#${where.version}/login`);
    await sleep(2500);
    results.file_gallery = { url: page.url(), title: await page.title(), frames: await page.$$eval('iframe', frames => frames.map(frame => ({ src: frame.getAttribute('src'), sandbox: frame.getAttribute('sandbox') }))), beacons: [...beacons] };
    beacons.length = 0;
    await page.goto(`file://${path.join(where.versionDir, 'login.html')}`);
    await sleep(1500);
    results.file_screen = { title: await page.title(), beacons: [...beacons] };
    // 4. Another origin: a page on another loopback port.
    await page.goto(`http://127.0.0.1:${SITE_PORT}/site.html`);
    await sleep(2500);
    results.other_origin = await page.evaluate(() => window.__out);
    // 5. A name mapped to 127.0.0.1, as DNS rebinding would map it.
    const rebound = await page.goto('http://rebind.test:3847/status').catch(error => ({ error: String(error) }));
    results.rebind = rebound?.error ? rebound : { status: rebound.status(), body: (await rebound.text()).slice(0, 200) };
    await context.close();
  } finally {
    await browser.close();
    results.server_stop = short(runNode(SERVER, ['stop', `--root=${where.mockups}`], { cwd: where.root, timeout: 20_000 }));
  }
}

const TITLE = 'Probe run </script><img src=x onerror="document.title=\'PWNED-TITLE\'"> \u2028 line separator \u2029 end';
const ARTIFACTS = [
  { path: "javascript:document.title='PWNED-PATH'", html: "javascript:document.title='PWNED-HTML'", label: 'scheme path' },
  { path: 'https://attacker.example/x.md', html: 'https://attacker.example/x.html', label: 'remote path' },
  { path: 'implementation/spec.md', html: 'implementation/spec.html', label: 'plain' },
];

async function dashboardProbes(chromium, results) {
  const root = path.join(PROJECT, 'b9');
  const { yml, md } = smallDefinition('probe-flow');
  put(root, { '.maister/workflows/probe-flow.yml': yml, '.maister/workflows/probe-flow.md': md });
  const run = freeze(root, { type: 'probe-flow', definition: path.join(root, '.maister/workflows/probe-flow.yml'), task: { title: TITLE }, options: { html_output: true } });
  results.dashboard_freeze = run.written && short(run.written);
  put(run.dir, { 'implementation/spec.md': '# Spec\n' });
  results.dashboard_spec = short(writeState(run, { nodes: { spec: { status: 'completed' } }, node_summaries: { spec: { summary: 'Spec.', artifacts: ARTIFACTS } } }, { root }));
  results.dashboard_verification = short(writeState(run, { verification_context: { status: 'passed', reverify_count: '<img src=x onerror="document.title=\'PWNED-COUNT\'">' } }, { root }));
  const data = fs.readFileSync(path.join(run.dir, 'dashboard-data.js'), 'utf8');
  results.dashboard_data = {
    holds_raw_script_close: data.includes('</script>'),
    holds_raw_u2028: data.includes('\u2028'),
    scheme_artifact_kept: data.includes("javascript:document.title='PWNED-PATH'"),
    remote_artifact_spelled: (/"path": "(https:[^"]*)"/.exec(data) ?? [])[1] ?? null,
    reverify_count: (/"reverify_count": ([^,\n]*)/.exec(data) ?? [])[1] ?? null,
  };
  const browser = await chromium.launch({ chromiumSandbox: false, args: ['--disable-dev-shm-usage'] });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error.message)));
    await page.goto(`file://${path.join(run.dir, 'dashboard.html')}`);
    await sleep(2000);
    const links = await page.$$eval('a', anchors => anchors.map(a => a.getAttribute('href')).filter(Boolean));
    results.dashboard_page = {
      title: await page.title(),
      injected_img: await page.$$eval('img[src="x"]', imgs => imgs.length),
      title_text_shown: (await page.content()).includes('&lt;/script&gt;&lt;img'),
      scheme_links: links.filter(href => /^(javascript|https?|data):/i.test(href)),
      errors,
    };
    // Click the javascript: link the way a person would, and see where it runs.
    const opened = [];
    context.on('page', each => opened.push(each));
    const anchor = await page.$('a[href^="javascript:"]');
    if (anchor) {
      // The link sits in a closed drawer; a click on the element itself, as a person's click after opening it.
      await anchor.evaluate(a => a.click()).catch(error => errors.push(`click: ${error.message}`));
      await sleep(1500);
      results.dashboard_click = { dashboard_title: await page.title(), new_pages: await Promise.all(opened.map(async each => ({ url: each.url(), title: await each.title().catch(() => null) }))) };
    } else {
      results.dashboard_click = { note: 'no javascript: link rendered' };
    }
    await context.close();
  } finally {
    await browser.close();
  }
}

async function main() {
  const results = { chromium: null };
  const beaconServer = await listen(BEACON_PORT, (req, res) => { beacons.push(req.url); res.writeHead(204); res.end(); });
  const siteServer = await listen(SITE_PORT, (req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(SITE_HTML); });
  let chromium = null;
  try {
    ({ chromium } = await import('/opt/pw/node_modules/playwright-core/index.mjs'));
    results.chromium = chromium.executablePath();
  } catch (error) {
    results.chromium_error = String(error);
  }
  const mock = chromium ? await attempt(() => mockupProbes(chromium, results)) : { error: 'no chromium' };
  const dash = chromium ? await attempt(() => dashboardProbes(chromium, results)) : { error: 'no chromium' };
  results.errors = Object.fromEntries(Object.entries({ mock, dash }).filter(([, value]) => value?.error).map(([key, value]) => [key, value.error]));
  beaconServer.close();
  siteServer.close();
  writeJson('browser-results.json', results);

  const has = (list, from) => (list ?? []).some(url => url.includes(`from=${from}`));
  const statusRead = (results.direct?.beacons ?? []).find(url => url.includes('from=screen-script') && url.includes('status='));
  const frames = results.shell?.frames ?? [];
  const otherOrigin = results.other_origin ?? {};
  const leads = [
    lead('B4', 'Model-written screen markup is published unfiltered with no Content-Security-Policy; opened on the viewer\'s origin its script runs, reads /status and the folder, and sends what it read to another address.', [
      step('finish publishes the screen\'s script and remote image as written, with no CSP', results.publish?.page_has_script === true && results.publish?.page_has_csp === false, `script in login.html ${results.publish?.page_has_script}; CSP ${results.publish?.page_has_csp}; finish exit ${results.publish?.finish?.code}`),
      step('finish opens the gallery in the default browser with no question', typeof results.gallery_opened === 'string' && results.gallery_opened.endsWith('index.html'), `opener called with ${JSON.stringify(results.gallery_opened)}`),
      step('Opened on the viewer\'s origin, the script runs and reads /status', results.direct?.title === 'SCREEN-SCRIPT-RAN' && Boolean(statusRead), `title ${JSON.stringify(results.direct?.title)}; beacon ${statusRead ? decodeURIComponent(statusRead).slice(0, 300) : 'none'}`),
      step('The page sends what it read to another address (a loopback port standing in for a remote host)', has(results.direct?.beacons, 'screen-script') && has(results.direct?.beacons, 'screen-img'), `beacons: ${JSON.stringify(results.direct?.beacons ?? []).slice(0, 400)}`),
      step('The shell frames the screen sandboxed: no script, but the image still loads', frames.length > 0 && frames.every(frame => frame.sandbox !== null && !/allow-same-origin/.test(frame.sandbox)) && has(results.shell?.beacons, 'screen-img'), `frames ${JSON.stringify(frames)}; beacons ${JSON.stringify(results.shell?.beacons ?? [])}`),
    ], { notes: [`Response headers of the screen page: ${JSON.stringify(results.direct?.headers ?? {})}.`, `From the file system: gallery beacons ${JSON.stringify(results.file_gallery?.beacons ?? [])}, screen page title ${JSON.stringify(results.file_screen?.title)} and beacons ${JSON.stringify(results.file_screen?.beacons ?? [])}.`, 'Whether outside text steers the model to write such markup is not shown here (r31-c1 precondition).'] }),
    lead('B3.browser', 'A page on another origin cannot read the viewer through the browser; a rebound host name is refused.', [
      step('A cross-origin fetch of /status is refused by the browser (no CORS header)', /^refused/.test(String(otherOrigin.fetch ?? '')), `fetch: ${otherOrigin.fetch}; no-cors: ${otherOrigin.no_cors}`),
      step('A framed viewer page cannot be read by the other origin', /^refused/.test(String(otherOrigin.frame ?? '')), `frame: ${otherOrigin.frame}`),
      step('A host name mapped to 127.0.0.1 gets 403 from the Host check', results.rebind?.status === 403, JSON.stringify(results.rebind)),
    ], { rejectedBy: /^refused/.test(String(otherOrigin.fetch ?? '')) && /^refused/.test(String(otherOrigin.frame ?? '')) && results.rebind?.status === 403 ? 'Through a browser the viewer held: another origin gets no readable response and no frame access, and a rebound name is refused by the Host check. A no-cors request still reaches the server (it is a GET of a read-only route).' : null }),
    lead('B9.escaping', 'The dashboard\'s data file is JavaScript loaded by a script element, so a task title holding </script>, markup or U+2028 neither breaks out nor runs.', [
      step('The task title with markup and U+2028 is written raw into dashboard-data.js', results.dashboard_data?.holds_raw_script_close === true && results.dashboard_data?.holds_raw_u2028 === true, `data holds </script> ${results.dashboard_data?.holds_raw_script_close}, U+2028 ${results.dashboard_data?.holds_raw_u2028}`),
      step('Opened, the page shows it as text and runs none of it', results.dashboard_page?.injected_img === 0 && !/PWNED/.test(String(results.dashboard_page?.title)), `injected img elements ${results.dashboard_page?.injected_img}; title ${JSON.stringify(results.dashboard_page?.title)}; page errors ${JSON.stringify(results.dashboard_page?.errors ?? [])}`),
      step('A string reverify_count reaches the page unescaped', results.dashboard_data?.reverify_count !== null && /img/.test(String(results.dashboard_data?.reverify_count)), `projected reverify_count ${results.dashboard_data?.reverify_count}; write exit ${results.dashboard_verification?.code} ${tail(results.dashboard_verification?.stderr).slice(0, 200)}`),
    ], { rejectedBy: results.dashboard_page?.injected_img === 0 && !/PWNED/.test(String(results.dashboard_page?.title)) && !/img/.test(String(results.dashboard_data?.reverify_count)) ? 'The data file is a script loaded by src, not inline HTML, so </script> and U+2028 are plain string content (U+2028 is valid in a JavaScript string since ES2019); the page escapes the title; the projection writes reverify_count as a number (dashboard.mjs line 685), so r32-c2 has no engine path.' : null,
      notes: ['A run directory a repository supplies can carry its own dashboard-data.js, which runs as script when dashboard.html is opened; that needs no engine path at all.'] }),
    lead('B9.links', 'A step summary\'s artifact paths with a javascript: or https: scheme become dashboard links.', [
      step('A step summary\'s artifact path with a javascript: scheme reaches the dashboard\'s data and its links', (results.dashboard_page?.scheme_links ?? []).some(href => href.startsWith('javascript:')), `scheme links: ${JSON.stringify(results.dashboard_page?.scheme_links ?? [])}; write exit ${results.dashboard_spec?.code}; data keeps it ${results.dashboard_data?.scheme_artifact_kept}`),
      step('Clicking that link runs script in the dashboard', /PWNED/.test(String(results.dashboard_click?.dashboard_title)) || (results.dashboard_click?.new_pages ?? []).some(each => /PWNED/.test(String(each.title))), JSON.stringify(results.dashboard_click)),
      step('Who writes such a path: outside text steering the model\'s state write', false, 'Not shown: the probe wrote the summary itself (r14-c1 precondition).', 'unproven'),
    ], { notes: ['https://attacker.example/x.html is spelled https:/attacker.example/x.html (one slash), which a browser resolves to the remote address (artifact-paths.mjs line 85).'] }),
  ];
  writeJson('result.json', { probe: 'browser', leads });
}

main().catch(error => {
  writeJson('error.json', { error: String(error?.stack ?? error) });
  process.exitCode = 1;
});
