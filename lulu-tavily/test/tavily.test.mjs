// Tests for lulu-tavily's server: the request it builds, the answers it reads, the
// stdio loop with a fake network, and the proxy tunnel. The fixtures follow the
// shapes in https://docs.tavily.com/documentation/api-reference/endpoint/search; no test touches the network.

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import net from 'node:net';
import { handleMessage, SUPPORTED_PROTOCOLS } from '../server/lib.mjs';
import { buildRequest, ENDPOINT, makeSearch, parseResponse } from '../server/main.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(join(here, 'fixtures', name), 'utf8');
const KEY = 'tvly-secret-key-123';

// --- the request ---

test('buildRequest posts the documented body to /search with the key as a Bearer token', () => {
  const request = buildRequest({ query: 'node test runner', maxResults: 5, apiKey: KEY, version: '0.2.0' });
  assert.equal(request.url, 'https://api.tavily.com/search');
  assert.equal(request.url, ENDPOINT);
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.authorization, `Bearer ${KEY}`);
  assert.equal(request.headers['content-type'], 'application/json');
  assert.equal(request.headers['user-agent'], 'lulu-tavily/0.2.0');
  assert.deepEqual(JSON.parse(request.body), JSON.parse(fixture('request.json')));
});

test('buildRequest maps max_results to max_results and escapes the query as JSON', () => {
  const body = JSON.parse(buildRequest({ query: 'say "hi"\nthere', maxResults: 20, apiKey: KEY }).body);
  assert.equal(body.max_results, 20);
  assert.equal(body.query, 'say "hi"\nthere');
});

// --- the answer ---

test('parseResponse reads titles, URLs and snippets, and drops a result with no URL', () => {
  const results = parseResponse(200, fixture('response.json'), 10, KEY);
  assert.equal(results.length, 3);
  assert.deepEqual(results[0], {
    title: 'Test runner | Node.js v26 Documentation',
    url: 'https://nodejs.org/api/test.html',
    snippet: 'The node:test module facilitates the creation of JavaScript tests. Subtests can be created with the t.test() method.',
  });
  assert.equal(results[1].title, 'A guide to node --test');
  assert.equal(results[1].snippet, 'A short guide to the built-in test runner.');
  assert.ok(results[2].snippet.length <= 200);
  assert.ok(results[2].snippet.endsWith('...'));
});

test('parseResponse ignores the answer, images and raw content a reply may carry', () => {
  const results = parseResponse(200, JSON.stringify({ answer: 'x', images: [], results: [{ title: 'T', url: 'https://e.com', content: 'c', raw_content: 'R'.repeat(5000), score: 0.9 }] }), 10, KEY);
  assert.deepEqual(results, [{ title: 'T', url: 'https://e.com', snippet: 'c' }]);
});

test('parseResponse keeps at most max_results', () => {
  assert.equal(parseResponse(200, fixture('response.json'), 1, KEY).length, 1);
});

test('parseResponse of an empty answer is an empty list', () => {
  assert.deepEqual(parseResponse(200, fixture('response-empty.json'), 10, KEY), []);
});

test('parseResponse turns each failure into a short message the model can act on', () => {
  assert.throws(() => parseResponse(401, fixture('error-401.json'), 10, KEY), /refused the API key \(status 401\)\. Set a valid TAVILY_API_KEY.*Unauthorized: missing or invalid API key/);
  assert.throws(() => parseResponse(432, fixture('error-432.json'), 10, KEY), /usage limit is used up \(status 432\)\. This request exceeds your plan/);
  assert.throws(() => parseResponse(433, '{"detail":{"error":"pay as you go limit"}}', 10, KEY), /status 433/);
  assert.throws(() => parseResponse(429, '{}', 10, KEY), /rate limiting.*429/);
  assert.throws(() => parseResponse(503, 'bad gateway', 10, KEY), /server error \(status 503\)/);
  assert.throws(() => parseResponse(400, '{"detail":{"error":"Invalid topic"}}', 10, KEY), /refused the search \(status 400\)\. Invalid topic/);
  assert.throws(() => parseResponse(422, fixture('error-422.json'), 10, KEY), /status 422\)\. Field required/);
});

test('parseResponse refuses an answer that is not a result list', () => {
  assert.throws(() => parseResponse(200, 'not json', 10, KEY), /cannot read/);
  assert.throws(() => parseResponse(200, '{"results":"x"}', 10, KEY), /cannot read/);
  assert.throws(() => parseResponse(200, '[]', 10, KEY), /cannot read/);
});

test('an error never carries the key, even when Tavily echoes it', () => {
  const echoed = JSON.stringify({ detail: { error: `bad key ${KEY}` } });
  assert.throws(
    () => parseResponse(401, echoed, 10, KEY),
    (error) => !error.message.includes(KEY) && error.message.includes('***'),
  );
});

// --- the search function ---

test('makeSearch sends the built request with the environment and returns the results', async () => {
  let sent;
  const search = makeSearch({
    env: { TAVILY_API_KEY: KEY, HTTPS_PROXY: 'http://127.0.0.1:1' },
    request: async (call) => {
      sent = call;
      return { status: 200, text: fixture('response.json') };
    },
    version: '0.2.0',
  });
  const results = await search({ query: 'node test runner', maxResults: 5 });
  assert.equal(results.length, 3);
  assert.ok(sent.url.startsWith(ENDPOINT));
  assert.equal(sent.env.HTTPS_PROXY, 'http://127.0.0.1:1');
});

test('makeSearch without a key says where to set it and never calls the network', async () => {
  let called = false;
  const search = makeSearch({ env: {}, request: async () => { called = true; } });
  await assert.rejects(search({ query: 'x', maxResults: 1 }), /No Tavily API key.*TAVILY_API_KEY/);
  assert.equal(called, false);
});

test('makeSearch hides the key if a network error names it', async () => {
  const search = makeSearch({
    env: { TAVILY_API_KEY: KEY },
    request: async () => {
      throw new Error(`failed with ${KEY}`);
    },
  });
  await assert.rejects(search({ query: 'x', maxResults: 1 }), (error) => !error.message.includes(KEY));
});

test('a search through the MCP handler yields the numbered text', async () => {
  const search = makeSearch({
    env: { TAVILY_API_KEY: KEY },
    request: async () => ({ status: 200, text: fixture('response.json') }),
  });
  const reply = await handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'node test runner', max_results: 3 } } },
    { name: 'lulu-tavily', version: '0', search },
  );
  const text = reply.result.content[0].text;
  assert.match(text, /^1\. Test runner \| Node\.js v26 Documentation\n   https:\/\/nodejs\.org\/api\/test\.html\n   The node:test module/);
  assert.match(text, /\n2\. A guide to node --test\n/);
  assert.ok(text.length <= 3000);
});

test('an empty answer reads "No results", not an error', async () => {
  const search = makeSearch({
    env: { TAVILY_API_KEY: KEY },
    request: async () => ({ status: 200, text: fixture('response-empty.json') }),
  });
  const reply = await handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'zzzz' } } },
    { name: 'lulu-tavily', version: '0', search },
  );
  assert.equal(reply.result.isError, undefined);
  assert.equal(reply.result.content[0].text, 'No results for zzzz.');
});

// --- the real program ---

/** Run `node server/main.mjs`, send `lines`, and return what it printed. */
function runServer(lines, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(here, '..', 'server', 'main.mjs')], {
      env: { PATH: process.env.PATH, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr, replies: stdout.split('\n').filter(Boolean).map((line) => JSON.parse(line)) }));
    for (const line of lines) child.stdin.write(`${JSON.stringify(line)}\n`);
    child.stdin.end();
  });
}

const initialize = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } } };
const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };

test('contract: the program offers exactly one tool, `search`, with the agreed schema', async () => {
  const { code, replies, stderr } = await runServer([initialize, initialized, { jsonrpc: '2.0', id: 2, method: 'tools/list' }]);
  assert.equal(code, 0, stderr);
  assert.equal(replies.length, 2);
  assert.equal(replies[0].result.serverInfo.name, 'lulu-tavily');
  assert.equal(replies[0].result.serverInfo.version, JSON.parse(readFileSync(join(here, '..', 'plugin.json'), 'utf8')).version);
  assert.equal(replies[0].result.protocolVersion, '2025-06-18');
  const { tools } = replies[1].result;
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, 'search');
  assert.deepEqual(tools[0].inputSchema.required, ['query']);
  assert.deepEqual(Object.keys(tools[0].inputSchema.properties).sort(), ['max_results', 'query']);
  assert.equal(tools[0].inputSchema.properties.query.type, 'string');
  assert.equal(tools[0].inputSchema.properties.max_results.type, 'integer');
  assert.equal(tools[0].inputSchema.properties.max_results.minimum, 1);
  assert.equal(tools[0].inputSchema.properties.max_results.maximum, 20);
});

test('contract: a call with no key is a tool error, and stdout holds protocol lines only', async () => {
  const { replies, stdout } = await runServer([
    initialize,
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: 'x' } } },
  ]);
  assert.equal(replies[1].result.isError, true);
  assert.match(replies[1].result.content[0].text, /TAVILY_API_KEY/);
  for (const line of stdout.split('\n').filter(Boolean)) assert.equal(JSON.parse(line).jsonrpc, '2.0');
});

test('contract: with HTTPS_PROXY set the program tunnels through it and never connects directly', async () => {
  const seen = [];
  const proxy = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (chunk) => {
      seen.push(chunk.toString('latin1').split('\r\n')[0]);
      socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n');
    });
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    const { replies } = await runServer(
      [initialize, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: 'x' } } }],
      { TAVILY_API_KEY: KEY, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}` },
    );
    assert.deepEqual(seen, ['CONNECT api.tavily.com:443 HTTP/1.1']);
    assert.equal(replies[1].result.isError, true);
    assert.match(replies[1].result.content[0].text, /proxy refused the connection to api\.tavily\.com \(status 403\)/);
    assert.ok(!JSON.stringify(replies).includes(KEY));
  } finally {
    await new Promise((resolve) => proxy.close(resolve));
  }
});

test('contract: lulu\'s own protocol version gets a version this server supports', async () => {
  const { replies } = await runServer([
    { ...initialize, params: { ...initialize.params, protocolVersion: '2026-07-28' } },
    { jsonrpc: '2.0', id: 2, method: 'tools/list' },
  ]);
  assert.ok(SUPPORTED_PROTOCOLS.includes(replies[0].result.protocolVersion), replies[0].result.protocolVersion);
  assert.equal(replies[1].result.tools[0].name, 'search');
});

test('contract: a client reply with no method is ignored, not answered with an error', async () => {
  const { replies } = await runServer([
    initialize,
    { jsonrpc: '2.0', id: 'x', result: {} },
    { jsonrpc: '2.0', id: 3, method: 'ping' },
  ]);
  assert.deepEqual(replies.map((reply) => reply.id), [1, 3]);
});

test('contract: with HTTPS_PROXY set a search succeeds through the tunnel and only through it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lulu-tavily-test-'));
  const made = spawnSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
      '-subj', '/CN=api.tavily.com', '-addext', 'subjectAltName=DNS:api.tavily.com',
    ],
    { stdio: 'ignore' },
  );
  if (made.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    return; // no openssl: the 403 test above still covers the tunnel's refusal
  }
  const seenRequests = [];
  let originConnections = 0;
  const origin = https.createServer(
    { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) },
    (request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        seenRequests.push({ method: request.method, path: request.url, key: request.headers.authorization, body });
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(fixture('response.json'));
      });
    },
  );
  origin.on('connection', () => (originConnections += 1));
  await new Promise((resolve) => origin.listen(0, '127.0.0.1', resolve));
  const connects = [];
  const proxy = net.createServer((client) => {
    client.on('error', () => {});
    client.once('data', (chunk) => {
      connects.push(chunk.toString('latin1').split('\r\n')[0]);
      const upstream = net.connect(origin.address().port, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 Connection established\r\n\r\n');
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    });
  });
  await new Promise((resolve) => proxy.listen(0, '127.0.0.1', resolve));
  try {
    // api.tavily.com is not reachable from a test: only the proxy maps it to the fake origin.
    const { replies } = await runServer(
      [initialize, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: 'node test runner', max_results: 5 } } }],
      { TAVILY_API_KEY: KEY, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NODE_EXTRA_CA_CERTS: join(dir, 'cert.pem') },
    );
    assert.deepEqual(connects, ['CONNECT api.tavily.com:443 HTTP/1.1']);
    assert.equal(originConnections, 1);
    assert.equal(seenRequests.length, 1);
    assert.equal(seenRequests[0].method, 'POST');
    assert.equal(seenRequests[0].path, '/search');
    assert.equal(seenRequests[0].key, `Bearer ${KEY}`);
    assert.deepEqual(JSON.parse(seenRequests[0].body), JSON.parse(fixture('request.json')));
    assert.equal(replies[1].result.isError, undefined);
    assert.match(replies[1].result.content[0].text, /^1\. Test runner \| Node\.js v26 Documentation\n/);
  } finally {
    proxy.close();
    origin.closeAllConnections();
    await new Promise((resolve) => origin.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
