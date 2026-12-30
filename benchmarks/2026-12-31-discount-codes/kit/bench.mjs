// node bench.mjs <run id> <arm of arms.json> <minutes>: one run, answered as a person taking the recommended option.
// Run it from the work folder setup.sh made, never from the repository.
import { live, guarded, sleep } from './lib/live.mjs'; import { sandboxEnv, W, OPENCODE_BIN } from './lib/sandbox.mjs'; import { join } from 'node:path'; import { cpSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'; import { execFileSync } from 'node:child_process';
const [run, arm, minutes] = process.argv.slice(2); const BENCH = join(W, 'task'); const ticket = readFileSync(join(BENCH, 'ticket.md'), 'utf8').trim();
const root = { base: join(W, 'iso', run), config: join(W, 'config-' + arm) }, evidence = join(W, 'evidence', run), project = join(W, 'projects', run); let L;
const ARM = JSON.parse(readFileSync(join(W, 'kit', 'arms.json'), 'utf8'))[arm]; if (!ARM) throw new Error('no arm ' + arm);
const steps = ARM.steps.map((x) => ({ ...x, text: x.text.replace('$TICKET', () => ticket) }));
const choose = (f) => { const o = f.options.map((x) => x.label); const web = o.findIndex((x) => /disable web/i.test(x)); if (web >= 0) return web; const r = o.findIndex((x) => /recommended/i.test(x)); if (r >= 0) return r; const ok = o.findIndex((x) => !/^(stop|pause|more details|cancel|skip)/i.test(x)); return Math.max(0, ok); };
const status = () => { const t = join(project, '.maister3/tasks'); if (!existsSync(t)) return ''; const f = readdirSync(t, { recursive: true }).find((x) => String(x).endsWith('orchestrator-state.yml')); if (!f) return ''; const s = readFileSync(join(t, String(f)), 'utf8'); return `${s.match(/^task:[\s\S]*?\n  status: *(\S+)/m)?.[1]} ` + [...s.matchAll(/^    ([\w-]+): \{kind: [\w-]+, status: (\w+)/gm)].filter((m) => m[2] !== 'pending').map((m) => `${m[1]}=${m[2]}`).join(' '); };
await guarded(async () => {
  cpSync(join(BENCH, 'project'), project, { recursive: true }); if (ARM.openspec) { cpSync(join(W, 'tools/openspec-skills'), join(project, '.opencode/skills'), { recursive: true }); cpSync(join(W, 'tools/openspec-project'), join(project, 'openspec'), { recursive: true }); process.env.PATH = join(W, 'tools/openspec-cli/node_modules/.bin') + ':' + process.env.PATH; }
  const env = sandboxEnv(root); const git = (...a) => execFileSync('git', ['-C', project, ...a], { env, stdio: 'pipe' }); git('init', '-q', '-b', 'main'); git('config', 'user.name', 'Bench'); git('config', 'user.email', 'bench@example.invalid'); git('add', '-A'); git('commit', '-qm', 'Base');
  execFileSync(OPENCODE_BIN, ['auth', 'login', 'claude-agent', '--standalone'], { cwd: project, env, stdio: 'pipe', timeout: 60000 });
  L = await live({ root, project, evidence }); const haiku = await L.ready(); L.note('ready', { haiku }); if (haiku !== true) return; const o = await L.lists(); L.note('lists', { skills: o.skill?.filter((x) => /openspec|quick/.test(x)) });
  const start = Date.now(), end = start + Number(minutes) * 60000; let id = null, forms = 0, nudges = 0, reason, last = '';
  id = await L.session(run); const answered = new Set();
  for (const s of steps) {
    if (s.command) await L.command(id, s.command, s.text); else await L.prompt(id, s.text, s.skill ? [s.skill] : undefined); reason = null; let mine = 0; await sleep(5000);
    while (!reason) { await sleep(1500); if (L.limit) { reason = 'limit'; break; } if (L.server.exited) { reason = 'server ended'; break; } if (Date.now() > end) { reason = 'time'; break; }
      for (const sid of new Set([id, ...L.parents.keys()])) { let fs = []; try { fs = await L.openForms(sid); } catch {} for (const f of fs) if (!answered.has(f.id)) { answered.add(f.id); forms++; await L.answer(f, choose).catch((e) => L.note('answer failed', { m: e.message })); } }
      const st = status(); if (st !== last) { last = st; L.note('progress', { st: st.slice(-420) }); }
      if (L.running.size === 0 && Date.now() - L.last > (s.quietSeconds ?? 20) * 1000) { const over = s.until === 'maister3-run-over' ? /^(completed|stopped|failed)/.test(last) : !s.until || existsSync(join(project, s.until));
        if (!over && mine < (s.nudges ?? 0)) { mine++; nudges++; await L.prompt(id, s.nudgeText ?? 'Go on.'); await sleep(5000); } else reason = 'idle'; } }
    if (reason !== 'idle') break; }
  if (reason === 'idle' && !existsSync(join(project, 'src/discounts.mjs'))) L.note('NO CODE WRITTEN');
  writeFileSync(join(evidence, 'result.json'), JSON.stringify({ run, arm, reason, forms, nudges, seconds: Math.round((L.last - start) / 1000), status: last })); L.note('done', { reason, forms, nudges }); writeFileSync(join(evidence, 'messages.json'), JSON.stringify(await L.messages(id), null, 1));
}, async () => { await L?.stop(); });
