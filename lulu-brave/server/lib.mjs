// The shared part of a lulu search plugin's MCP server.
//
// A search plugin's server (`<plugin>/server/main.mjs`) is one small file that
// knows its vendor's API. Everything else lives here: the MCP conversation over
// stdio, the one tool `search`, argument checks, the short text answer, and the
// HTTPS call (direct, or through the proxy lulu sets in HTTPS_PROXY).
//
// This file has no dependency outside Node. lulu copies a plugin folder as it is
// and runs no install step, and a plugin folder cannot import across plugins, so
// every plugin carries an identical copy at `server/lib.mjs`. This file is the
// one source: edit it, then run `moon run registry:sync`. `moon run
// registry:check` fails when a copy differs.
//
// stdout carries the protocol and nothing else. stderr is for diagnostics, and
// never holds a key.

import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';

// `toWellFormed` arrived in Node 20. Say so at start rather than crash on the
// first answer.
if (typeof String.prototype.toWellFormed !== 'function') {
  process.stderr.write(`This search server needs Node.js 20 or newer (this is ${process.version}).\n`);
  process.exit(1);
}

export const DEFAULT_RESULTS = 10;
export const MAX_RESULTS = 20;
export const MAX_QUERY_LENGTH = 1000;
export const SNIPPET_LENGTH = 200;
export const TEXT_LIMIT = 3000;
export const SUPPORTED_PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const BODY_LIMIT = 4 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 20_000;

/** The one tool a search server offers. */
export const SEARCH_TOOL = {
  name: 'search',
  description: 'Search the web. Returns numbered results with a title, a URL and a short snippet.',
  inputSchema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        minLength: 1,
        description: 'What to search for.',
      },
      max_results: {
        type: 'integer',
        minimum: 1,
        maximum: MAX_RESULTS,
        default: DEFAULT_RESULTS,
        description: `How many results to return, 1 to ${MAX_RESULTS}.`,
      },
    },
    required: ['query'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, openWorldHint: true },
};

// --- Arguments -------------------------------------------------------------

/**
 * Check the arguments of a `search` call. Returns `{ query, maxResults }`, or
 * `{ error }` with a short message the model can act on. Extra arguments are
 * ignored. A whole number sent as a string ("5") is accepted: small models do it.
 */
export function parseArguments(args) {
  if (args === undefined || args === null) args = {};
  if (typeof args !== 'object' || Array.isArray(args)) {
    return { error: 'The arguments must be an object with a "query".' };
  }
  const { query, max_results: count } = args;
  if (typeof query !== 'string' || query.trim() === '') {
    return { error: 'The "query" argument is required: a non-empty string.' };
  }
  if (query.length > MAX_QUERY_LENGTH) {
    return { error: `The "query" is too long (${query.length} characters). Keep it under ${MAX_QUERY_LENGTH}.` };
  }
  let maxResults = DEFAULT_RESULTS;
  if (count !== undefined && count !== null) {
    const number = typeof count === 'string' && /^\s*\d+\s*$/.test(count) ? Number(count) : count;
    if (!Number.isInteger(number) || number < 1 || number > MAX_RESULTS) {
      return { error: `"max_results" must be a whole number from 1 to ${MAX_RESULTS}.` };
    }
    maxResults = number;
  }
  return { query: query.trim(), maxResults };
}

// --- The short text answer -------------------------------------------------

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** `text` cut to at most `limit` characters, never inside a surrogate pair. */
export function cut(text, limit) {
  if (text.length <= limit) return text;
  let end = Math.max(0, limit);
  const last = text.charCodeAt(end - 1);
  if (end > 0 && last >= 0xd800 && last <= 0xdbff) end -= 1;
  return text.slice(0, end);
}

/** `text` cut to at most `limit` characters, with "..." when it was cut. */
export function clip(text, limit) {
  if (text.length <= limit) return text;
  if (limit <= 3) return cut(text, limit);
  return `${cut(text, limit - 3).trimEnd()}...`;
}

/**
 * The answer the model reads. `results` is a list of `{ title, url, snippet }`.
 * Entries read "N. Title", then the URL, then a snippet of about 200
 * characters, each on its own line. The whole text stays within `limit`.
 * No results is an answer, not an error.
 */
export function formatResults(query, results, limit = TEXT_LIMIT) {
  const list = Array.isArray(results) ? results : [];
  if (list.length === 0) return `No results for ${clip(oneLine(query), 200)}.`;
  const entries = list.map((result, index) => {
    const url = oneLine(result?.url);
    const title = clip(oneLine(result?.title) || url || '(untitled)', 200);
    const lines = [`${index + 1}. ${title}`];
    if (url) lines.push(`   ${clip(url, 300)}`);
    const snippet = clip(oneLine(result?.snippet), SNIPPET_LENGTH);
    if (snippet) lines.push(`   ${snippet}`);
    return lines.join('\n');
  });
  const kept = [];
  let size = 0;
  for (const [index, entry] of entries.entries()) {
    const left = entries.length - index - 1;
    // Leave room for the "more" line when an entry after this one is dropped.
    const room = limit - size - (kept.length > 0 ? 1 : 0) - (left > 0 ? 40 : 0);
    if (entry.length > room) break;
    kept.push(entry);
    size += entry.length + (kept.length > 1 ? 1 : 0);
  }
  if (kept.length === 0) return clip(entries[0], limit);
  const hidden = entries.length - kept.length;
  if (hidden > 0) kept.push(`(${hidden} more not shown)`);
  return clip(kept.join('\n'), limit);
}

// --- HTTPS, direct or through the proxy ------------------------------------

/**
 * The proxy lulu asked for: `HTTPS_PROXY` (or `https_proxy`), else `null`.
 * Only `http://host:port` proxies are supported: that is what lulu's egress
 * proxy is. Anything else throws, and a call that throws never connects.
 */
export function proxyFrom(env = process.env) {
  const value = env.HTTPS_PROXY || env.https_proxy;
  if (!value) return null;
  let url;
  try {
    url = new URL(value.includes('://') ? value : `http://${value}`);
  } catch {
    throw new Error('HTTPS_PROXY is not a valid address');
  }
  if (url.protocol !== 'http:') {
    throw new Error('HTTPS_PROXY must be an http:// address');
  }
  const port = Number(url.port || 80);
  let auth = null;
  if (url.username || url.password) {
    try {
      const login = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`;
      auth = `Basic ${Buffer.from(login).toString('base64')}`;
    } catch {
      throw new Error('The proxy address has a bad escape.');
    }
  }
  return { host: url.hostname.replace(/^\[|\]$/g, ''), port, auth };
}

/** `host` as it is written in a CONNECT line: an IPv6 literal gets brackets. */
const authority = (host, port) => `${host.includes(':') ? `[${host}]` : host}:${port}`;

/**
 * An HTTP CONNECT to `proxy` for `host:port`; resolves with the open socket.
 * `track(socket)` is called with the socket as soon as it exists, so the caller's
 * deadline can destroy it. It has no timer of its own: that deadline covers it.
 */
function connectThrough(proxy, host, port, track) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: proxy.host, port: proxy.port });
    track(socket);
    let head = Buffer.alloc(0);
    const fail = (message) => {
      socket.destroy();
      reject(new Error(message));
    };
    const onError = () => fail('Could not reach the proxy.');
    // The proxy hung up before it answered.
    const onHangUp = () => fail('The proxy closed the connection.');
    socket.once('error', onError);
    socket.once('close', onHangUp);
    socket.once('end', onHangUp);
    socket.once('connect', () => {
      const lines = [`CONNECT ${authority(host, port)} HTTP/1.1`, `Host: ${authority(host, port)}`];
      if (proxy.auth) lines.push(`Proxy-Authorization: ${proxy.auth}`);
      socket.write(`${lines.join('\r\n')}\r\n\r\n`);
    });
    const onData = (chunk) => {
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf('\r\n\r\n');
      if (end === -1) {
        if (head.length > 16 * 1024) fail('The proxy answered with too much.');
        return;
      }
      socket.off('data', onData);
      const status = head.subarray(0, head.indexOf('\r\n')).toString('latin1');
      const code = Number(/^HTTP\/1\.[01] (\d{3})/.exec(status)?.[1]);
      if (code !== 200) {
        fail(`The proxy refused the connection to ${host} (${code ? `status ${code}` : 'no valid answer'}).`);
        return;
      }
      // Bytes after the headers would belong to the tunnel. A proxy sends none
      // before the TLS handshake; refuse rather than guess.
      if (head.length > end + 4) {
        fail('The proxy sent data before the handshake.');
        return;
      }
      // Take off only our own listeners: the caller's stay.
      socket.off('error', onError);
      socket.off('close', onHangUp);
      socket.off('end', onHangUp);
      resolve(socket);
    };
    socket.on('data', onData);
  });
}

/**
 * One HTTPS request. Returns `{ status, text }`.
 *
 * With HTTPS_PROXY set the request goes through an HTTP CONNECT tunnel to that
 * proxy and TLS runs over the tunnel. If the tunnel fails, the call fails: there
 * is never a direct connection when a proxy was asked for, and a plain `http:`
 * address is refused rather than sent around the proxy. With no proxy it
 * connects directly.
 *
 * `timeoutMs` is one deadline for the whole call: connecting, the tunnel, the
 * request and the answer. When it passes, every socket is destroyed.
 * `options.env` replaces `process.env`. `options.ca`, for tests, replaces the
 * trusted root certificates.
 */
export async function httpsRequest({ url, method = 'GET', headers = {}, body, env, ca, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const target = new URL(url);
  const secure = target.protocol === 'https:';
  if (!secure && target.protocol !== 'http:') throw new Error('Only http and https addresses are supported.');
  const port = Number(target.port || (secure ? 443 : 80));
  const host = target.hostname.replace(/^\[|\]$/g, '');
  const proxy = proxyFrom(env ?? process.env);
  if (proxy && !secure) throw new Error('A plain http address is refused while HTTPS_PROXY is set.');

  return new Promise((resolve, reject) => {
    const sockets = new Set();
    let request;
    let done = false;
    const finish = (settle, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      // Whatever the outcome, nothing of ours stays open: not the TLS socket and
      // not the raw one under it.
      for (const socket of sockets) socket.destroy();
      request?.destroy();
      settle(value);
    };
    const abort = (error) => finish(reject, error);
    const timer = setTimeout(() => abort(new Error('The request timed out.')), timeoutMs);
    const track = (socket) => {
      sockets.add(socket);
      // A socket's error reaches the request; this keeps one from crashing us.
      socket.on('error', () => {});
      return socket;
    };

    const start = async () => {
      const requestOptions = {
        method,
        headers: { ...headers, ...(body === undefined ? {} : { 'content-length': Buffer.byteLength(body) }) },
        path: `${target.pathname}${target.search}`,
        host,
        port,
        servername: net.isIP(host) ? undefined : host,
        ca,
      };
      if (proxy) {
        const raw = track(await connectThrough(proxy, host, port, track));
        const secureSocket = track(
          tls.connect({ socket: raw, host, servername: net.isIP(host) ? undefined : host, ca }),
        );
        // A request on a default agent builds its own socket and ignores
        // `createConnection`; an agent of ours hands out the tunnelled one.
        const agent = new https.Agent({ keepAlive: false });
        agent.createConnection = () => secureSocket;
        requestOptions.agent = agent;
      } else {
        requestOptions.agent = false;
      }
      request = (secure ? https : http).request(requestOptions, (response) => {
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          size += chunk.length;
          if (size > BODY_LIMIT) {
            abort(new Error('The answer was too large.'));
            return;
          }
          chunks.push(chunk);
        });
        response.on('end', () =>
          finish(resolve, { status: response.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }),
        );
        response.on('error', () => abort(new Error('The connection broke while reading the answer.')));
      });
      request.on('socket', track);
      request.on('error', (error) => abort(new Error(`The request failed (${error.code ?? 'connection error'}).`)));
      if (body !== undefined) request.write(body);
      request.end();
    };
    start().catch((error) => abort(error instanceof Error ? error : new Error('The request failed.')));
  });
}

// --- MCP over stdio --------------------------------------------------------

const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const toolText = (text, isError = false) => ({
  content: [{ type: 'text', text: text.toWellFormed() }],
  ...(isError ? { isError: true } : {}),
});

/**
 * Handle one parsed message. Returns the response to write, or `null` for a
 * notification. `server` is `{ name, version, search }`: `search({ query,
 * maxResults })` resolves to `{ title, url, snippet }[]` and throws an `Error`
 * whose message is safe to show the model.
 */
export async function handleMessage(message, server) {
  // A reply to a request of ours (it has no method): nothing to answer.
  if (message && typeof message === 'object' && !Array.isArray(message) && typeof message.method !== 'string' && ('result' in message || 'error' in message)) return null;
  if (message === null || typeof message !== 'object' || Array.isArray(message) || typeof message.method !== 'string') {
    return rpcError(message && typeof message === 'object' && 'id' in message ? message.id : null, -32600, 'Invalid request');
  }
  const { id, method, params } = message;
  const isNotification = id === undefined || id === null;
  switch (method) {
    case 'initialize': {
      if (isNotification) return null;
      const asked = params?.protocolVersion;
      const protocolVersion = SUPPORTED_PROTOCOLS.includes(asked) ? asked : SUPPORTED_PROTOCOLS[0];
      return rpcResult(id, {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: server.name, version: server.version },
      });
    }
    case 'ping':
      return isNotification ? null : rpcResult(id, {});
    case 'tools/list':
      return isNotification ? null : rpcResult(id, { tools: [SEARCH_TOOL] });
    case 'tools/call': {
      if (isNotification) return null;
      if (params?.name !== 'search') {
        return rpcError(id, -32602, `Unknown tool: ${clip(String(params?.name), 80)}`);
      }
      const parsed = parseArguments(params.arguments);
      if (parsed.error) return rpcResult(id, toolText(parsed.error, true));
      try {
        const results = await server.search({ query: parsed.query, maxResults: parsed.maxResults });
        return rpcResult(id, toolText(formatResults(parsed.query, results)));
      } catch (error) {
        const text = clip(oneLine(error instanceof Error ? error.message : 'The search failed.'), 500);
        return rpcResult(id, toolText(text || 'The search failed.', true));
      }
    }
    default:
      if (method.startsWith('notifications/') || isNotification) return null;
      return rpcError(id, -32601, `Method not found: ${clip(method, 80)}`);
  }
}

/**
 * Run the server: newline-delimited JSON-RPC 2.0 on `input`, answers on
 * `output`. Resolves when `input` ends and every call has answered.
 */
export function serve(server, { input = process.stdin, output = process.stdout, log = (text) => process.stderr.write(`${text}\n`) } = {}) {
  return new Promise((resolve) => {
    const pending = new Set();
    let buffer = '';
    let ended = false;
    // A lone surrogate would be written as \\ud83d, which a Rust JSON reader
    // refuses, and the line would be dropped. Make every string well-formed.
    const send = (message) =>
      output.write(`${JSON.stringify(message, (_key, value) => (typeof value === 'string' ? value.toWellFormed() : value))}\n`);
    const finish = () => {
      if (ended && pending.size === 0) resolve();
    };
    const line = (text) => {
      if (text.trim() === '') return;
      let message;
      try {
        message = JSON.parse(text);
      } catch {
        send(rpcError(null, -32700, 'Parse error'));
        return;
      }
      const work = handleMessage(message, server)
        .then((reply) => {
          if (reply) send(reply);
        })
        .catch((error) => {
          log(`internal error: ${error instanceof Error ? error.message : 'unknown'}`);
          const id = message && typeof message === 'object' ? (message.id ?? null) : null;
          send(rpcError(id, -32603, 'Internal error'));
        })
        .finally(() => {
          pending.delete(work);
          finish();
        });
      pending.add(work);
    };
    input.setEncoding?.('utf8');
    input.on('data', (chunk) => {
      buffer += chunk;
      let index;
      while ((index = buffer.indexOf('\n')) !== -1) {
        line(buffer.slice(0, index));
        buffer = buffer.slice(index + 1);
      }
    });
    input.on('end', () => {
      line(buffer);
      buffer = '';
      ended = true;
      finish();
    });
  });
}

/** Replace every occurrence of a secret in `text`, so an echo never leaks it. */
export function scrub(text, secret) {
  return secret ? text.split(secret).join('***') : text;
}
