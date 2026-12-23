/**
 * Raw HTTP for the probes: the request line and headers are sent as written, so
 * a path with dot segments or encoded separators and an unusual Host header reach
 * the server unchanged (Node's own client would normalise or refuse some).
 */

import net from 'node:net';

/**
 * Send one request to 127.0.0.1:`port` and resolve to `{status, headers, body}`;
 * `host` null sends no Host header at all.
 */
export function rawRequest(port, { method = 'GET', target = '/', host = `127.0.0.1:${port}`, version = 'HTTP/1.1', headers = {} } = {}) {
  return new Promise(resolve => {
    const socket = net.connect(port, '127.0.0.1');
    let data = Buffer.alloc(0);
    const timer = setTimeout(() => socket.destroy(), 5000);
    socket.on('connect', () => {
      const lines = [`${method} ${target} ${version}`];
      if (host !== null) lines.push(`Host: ${host}`);
      for (const [name, value] of Object.entries(headers)) lines.push(`${name}: ${value}`);
      lines.push('Connection: close', '', '');
      socket.write(lines.join('\r\n'));
    });
    socket.on('data', chunk => { data = Buffer.concat([data, chunk]); });
    let done = false;
    const finish = error => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const text = data.toString('latin1');
      const split = text.indexOf('\r\n\r\n');
      const head = split >= 0 ? text.slice(0, split) : text;
      const [statusLine = '', ...headerLines] = head.split('\r\n');
      const status = Number.parseInt(statusLine.split(' ')[1], 10) || null;
      const parsed = {};
      for (const line of headerLines) {
        const at = line.indexOf(':');
        if (at > 0) parsed[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
      }
      resolve({ status, headers: parsed, body: split >= 0 ? data.subarray(Buffer.byteLength(text.slice(0, split + 4), 'latin1')).toString('utf8') : '', error: error ? String(error.message) : null });
    };
    socket.on('error', finish);
    socket.on('close', () => finish());
  });
}
