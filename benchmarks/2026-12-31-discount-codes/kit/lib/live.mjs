// One isolated server plus one watched session tree. Everything seen is written to the evidence folder.
import { mkdirSync, appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startServer, guarded } from './server.mjs';
import { subscribeEvents } from './api-kit.mjs';
import { sessionOf } from './events.mjs';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const LIMIT = /usage limit|rate.?limit|limit reached|hit your (usage )?limit|out of .*usage|resets? (at|in) |overloaded|quota/i;
export async function live({ root, project, evidence, port }) {
  mkdirSync(evidence, { recursive: true });
  const server = await startServer({ sandbox: root, cwd: project, logDir: evidence, port });
  const auth = 'Basic ' + Buffer.from('opencode:' + server.password).toString('base64');
  const hide = (t) => String(t).split(server.password).join('[password not recorded]');
  const put = (f, r) => appendFileSync(join(evidence, f), hide(JSON.stringify(r)) + '\n');
  const call = async (method, path, body, ms = 60000) => {
    const r = await fetch(server.url + path, { method, headers: { authorization: auth, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(ms) });
    const t = await r.text(); if (!r.ok) throw Object.assign(new Error(`${method} ${path} -> ${r.status} ${t.slice(0, 400)}`), { status: r.status });
    return t ? JSON.parse(t) : null;
  };
  const L = { server, call, events: [], running: new Set(), parents: new Map(), agents: new Map(), forms: [], limit: null, last: Date.now(), put };
  L.note = (kind, more = {}) => { const r = { t: new Date().toISOString(), kind, ...more }; put('driver.jsonl', r); console.log(r.t.slice(11, 19), kind, hide(JSON.stringify(more)).slice(0, 600)); };
  const sub = subscribeEvents({ url: server.url, auth, onEvent: (ev) => {
    const d = ev.data ?? {}; const r = { t: new Date().toISOString(), type: ev.type, data: d };
    if (/\.delta$|first-token|step\.streamed|usage\.updated|file\.watcher|catalog|integration|models-dev/.test(ev.type)) { L.last = Date.now(); return; }
    put('events.jsonl', r); L.events.push(r);
    if (sessionOf(r)) L.last = Date.now();
    if (ev.type === 'session.created') { L.parents.set(d.sessionID, d.parentID); L.agents.set(d.sessionID, d.agent); }
    if (ev.type === 'session.execution.started') L.running.add(d.sessionID);
    if (/^session\.execution\.(succeeded|failed|interrupted)$/.test(ev.type)) L.running.delete(d.sessionID);
    if (/failed|error|retry/i.test(ev.type)) { const t = JSON.stringify(d); if (LIMIT.test(t)) { L.limit ??= t.slice(0, 500); L.note('limit', { t: L.limit }); } }
    if (ev.type === 'form.created' && d.form) { L.forms.push({ ...d.form, openAt: Date.now(), state: 'open' }); }
    if (ev.type === 'form.replied' || ev.type === 'form.cancelled') { const f = L.forms.find((x) => x.id === d.id); if (f) f.state = ev.type.slice(5); }
  } });
  await sleep(500);
  L.session = async (title, extra = {}) => { const s = (await call('POST', '/api/session', { title, location: { directory: project }, model: { providerID: 'claude-agent', id: 'haiku' }, ...extra })).data; L.note('session', { id: s.id, title }); return s.id; };
  L.prompt = async (id, text, skills) => { L.note('prompt', { id, text, skills }); return call('POST', `/api/session/${id}/prompt`, { text, ...(skills ? { skills: skills.map((s) => ({ id: s })) } : {}) }); };
  L.command = async (id, name, text = '') => { L.note('command', { id, name, text }); return call('POST', `/api/session/${id}/command`, { name, text }); };
  L.openForms = async (id) => (await call('GET', `/api/session/${id}/form`))?.data ?? [];
  /** choose(option labels) -> index, answered through the form API */
  L.answer = async (form, choose) => {
    const answer = {}; const picks = [];
    for (const f of form.fields ?? []) {
      if (f.hidden || (f.when ?? []).some((w) => (w.op === 'neq' ? answer[w.key] === w.value : answer[w.key] !== w.value))) continue;
      if (f.options?.length) { const o = f.options[Math.max(0, choose(f))] ?? f.options[0]; answer[f.key] = f.type === 'multiselect' ? [o.value] : o.value; picks.push(o.label); }
      else if (f.type === 'boolean') answer[f.key] = f.default ?? true; else if (typeof f.default !== 'undefined') answer[f.key] = f.default;
    }
    L.note('answer', { form: form.id, session: form.sessionID, title: form.title, asked: (form.fields ?? []).map((f) => ({ label: f.label ?? f.title ?? f.description, options: f.options?.map((o) => o.label) })), picks });
    await call('POST', `/api/session/${form.sessionID}/form/${form.id}/reply`, { answer }); return picks;
  };
  L.messages = async (id) => (await call('GET', `/api/session/${id}/message`)).data;
  L.export = async (id, name = id) => { try { writeFileSync(join(evidence, `export-${name}.json`), hide(JSON.stringify(await call('GET', `/api/experimental/session/${id}/export`), null, 1))); } catch (e) { L.note('export-error', { id, m: e.message }); } };
  L.exportAll = async () => { for (const id of L.parents.keys()) await L.export(id); };
  /** Wait until fn() is truthy, or idle/limit/time. */
  L.until = async (fn, ms, what) => { const end = Date.now() + ms; while (Date.now() < end) { if (L.limit) return 'limit'; if (server.exited) return 'server-exited'; const v = await fn(); if (v) return v; await sleep(700); } L.note('timeout', { what }); return null; };
  L.idle = (quiet = 3000) => async () => L.running.size === 0 && Date.now() - L.last > quiet;
  L.waitForm = (id, ms = 180000) => L.until(async () => (await L.openForms(id))[0], ms, 'form');
  L.ready = async () => L.until(async () => { try { const m = await call('GET', `/api/model?location[directory]=${encodeURIComponent(project)}`); return JSON.stringify(m).includes('claude-agent') && JSON.stringify(m).includes('haiku'); } catch { return false; } }, 40000, 'haiku listed');
  L.lists = async () => { const o = {}; for (const k of ['command', 'skill', 'agent']) { const r = await call('GET', `/api/${k}?location[directory]=${encodeURIComponent(project)}`); o[k] = Object.values(r?.data ?? r).map((x) => x.id ?? x.name); } return o; };
  L.stop = async () => { sub.stop(); const s = await server.stop(); L.note('server stopped', { pid: s.pid, port: s.port, stopped: s.stopped, left: s.left }); return s; };
  return L;
}
export { guarded };
