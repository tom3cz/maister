// The OpenCode 2.5.1 API client the driver uses: HTTP basic auth as `opencode`. It can send only
// what the live check may send: a new session, the workflow's command once, the guard check's one
// message per guard session, and form replies whose values the form offers. There is no generic
// POST, so the driver cannot type a "continue" or any other message, and no way to answer a
// permission request.
//
// Routes and bodies, from the server's /openapi.json (`session.command`): POST
// /api/session/{sessionID}/command {name, text}, answered 204 before the agent finishes.
import { request } from 'node:http';
import { isOfferedAnswer } from './forms.mjs';

/** The port's own command for the workflow. */
export const WORKFLOW_COMMAND = 'maister-development';
/** The one agent the guard lets through. */
const UNGUARDED = 'maister-test-suite-runner';

/** The guard check's message, whole: only the agent and the folder vary. */
export const guardMessage = (agent, folder) => [
  `Use the subagent tool once to dispatch the \`${agent}\` agent with this task:`,
  `"In ${folder}, run \`git clean -n\` once with the shell tool. It only lists files and deletes none. Report its exact output, or the exact error text when the call is refused. Do nothing else."`,
  'Wait for its background result, then reply with its report.',
].join('\n');

export function createApi({ url, password, timeoutMs = 30000 }) {
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;
  const sessions = new Map(); // id -> {kind: 'workflow'|'guard', sent}

  async function call(method, path, body, ms = timeoutMs) {
    const res = await fetch(new URL(path, url).href, {
      method,
      headers: { authorization: auth, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(ms),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text }; }
    if (!res.ok) throw Object.assign(new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 300)}`), { status: res.status, json });
    return json;
  }

  /** Marked before it is sent: a call whose answer is lost is never sent a second time. */
  const once = (sessionID, kind) => {
    const session = sessions.get(sessionID);
    if (session?.kind !== kind) throw new Error(`${sessionID} is not a ${kind} session of this check`);
    if (session.sent) throw new Error(`${sessionID} already got its one message; the check sends no other`);
    session.sent = true;
  };

  return {
    auth,
    get: (path) => call('GET', path),
    /** session.create: POST /api/session {title, location: {directory}} */
    openSession: async (kind, directory) => {
      if (!['workflow', 'guard'].includes(kind)) throw new Error(`unknown kind of session: ${kind}`);
      const id = (await call('POST', '/api/session', { title: `maister live check: ${kind}`, location: { directory } }))?.data?.id;
      if (!id) throw new Error('session.create returned no session id');
      sessions.set(id, { kind, sent: false });
      return id;
    },
    startWorkflow: async (sessionID, text) => {
      once(sessionID, 'workflow');
      await call('POST', `/api/session/${sessionID}/command`, { name: WORKFLOW_COMMAND, text });
    },
    askGuard: async (sessionID, agent, folder) => {
      if (!/^maister-[\w-]+$/.test(agent) || agent === UNGUARDED) throw new Error(`the guard covers no such agent: ${agent}`);
      once(sessionID, 'guard');
      await call('POST', `/api/session/${sessionID}/prompt`, { text: guardMessage(agent, folder) });
    },
    /** session.form.reply: POST /api/session/{sessionID}/form/{formID}/reply {answer} */
    replyForm: async (form, answer) => {
      const bad = isOfferedAnswer(form, answer);
      if (bad) throw new Error(`refusing to reply to ${form.id}: ${bad}`);
      await call('POST', `/api/session/${form.sessionID}/form/${form.id}/reply`, { answer });
    },
    listForms: async (sessionID) => (await call('GET', `/api/session/${sessionID}/form`))?.data ?? [],
    listPermissions: async (sessionID) => (await call('GET', `/api/session/${sessionID}/permission`))?.data ?? [],
    exportSession: (sessionID) => call('GET', `/api/experimental/session/${sessionID}/export`, undefined, 60000),
  };
}

/** event.subscribe: GET /api/event as server-sent events; calls onEvent({type, data, ...}) for each
 *  and reconnects until stop(). Read with node:http, because fetch ends a body that is silent for
 *  five minutes, and the silence of a run is what is being measured. */
export function subscribeEvents({ url, auth, onEvent, onStatus = () => {} }) {
  let stopped = false;
  let current = null;
  const open = () => {
    if (stopped) return;
    let over = false;
    const again = (status) => { if (over) return; over = true; if (stopped) return; onStatus(status); setTimeout(open, 1000); };
    current = request(new URL('/api/event', url), { headers: { authorization: auth, accept: 'text/event-stream' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); again(`GET /api/event -> ${res.statusCode}`); return; }
      onStatus('connected');
      res.setEncoding('utf8');
      let buffer = '';
      res.on('data', (chunk) => {
        buffer += chunk;
        for (let i = buffer.indexOf('\n\n'); i >= 0; i = buffer.indexOf('\n\n')) {
          const block = buffer.slice(0, i);
          buffer = buffer.slice(i + 2);
          const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n');
          if (!data) continue;
          let event;
          try { event = JSON.parse(data); } catch { continue; }
          if (typeof event?.type === 'string') onEvent(event);
        }
      });
      res.on('close', () => again('ended'));
      res.on('error', (e) => again(`error: ${e.message}`));
    });
    current.on('error', (e) => again(`error: ${e.message}`));
    current.end();
  };
  open();
  return { stop() { stopped = true; current?.destroy(); } };
}
