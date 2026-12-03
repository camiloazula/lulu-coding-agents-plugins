// Tests for lulu-brave's server: the request it builds, the answers it reads, the
// stdio loop with a fake network, and the proxy tunnel. The fixtures follow the
// shapes in https://api-dashboard.search.brave.com/api-reference/web/search/get; no test touches the network.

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
import { buildRequest, ENDPOINT, makeSearch, parseResponse, plain, queryProblem } from '../server/main.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (name) => readFileSync(join(here, 'fixtures', name), 'utf8');
const KEY = 'BSA-secret-key-123';

// --- the request ---

test('buildRequest is a GET to the web search endpoint with the key in X-Subscription-Token', () => {
  const request = buildRequest({ query: 'node test runner', maxResults: 5, apiKey: KEY, version: '0.2.0' });
  const url = new URL(request.url);
  assert.equal(`${url.origin}${url.pathname}`, ENDPOINT);
  assert.equal(ENDPOINT, 'https://api.search.brave.com/res/v1/web/search');
  assert.equal(request.method, 'GET');
  assert.equal(request.body, undefined);
  assert.deepEqual(Object.fromEntries(url.searchParams), JSON.parse(fixture('request.json')));
  assert.equal(request.headers['x-subscription-token'], KEY);
  assert.equal(request.headers.accept, 'application/json');
  assert.equal(request.headers['user-agent'], 'lulu-brave/0.2.0');
  assert.ok(!request.url.includes(KEY));
});

test('buildRequest maps max_results to count and encodes the query', () => {
  const url = new URL(buildRequest({ query: 'a&b=c d/é', maxResults: 20, apiKey: KEY }).url);
  assert.equal(url.searchParams.get('count'), '20');
  assert.equal(url.searchParams.get('q'), 'a&b=c d/é');
  assert.equal([...url.searchParams.keys()].filter((key) => key === 'q').length, 1);
});

// --- the answer ---

test('plain drops only the decoration tags and decodes the common entities', () => {
  assert.equal(plain('a <strong>b</strong> &amp; c &lt;d&gt; &#x27;e&#39; &quot;f&quot;'), "a b & c <d> 'e' \"f\"");
  assert.equal(plain('<b>x</b> <em>y</em> <I>z</I>'), 'x y z');
  assert.equal(plain('&hellip; &mdash; &ndash; &lsquo;a&rsquo; &ldquo;b&rdquo; a&nbsp;b'), '\u2026 \u2014 \u2013 \u2018a\u2019 \u201cb\u201d a b');
  assert.equal(plain('&#8212; &#x2014; &#128512;'), '\u2014 \u2014 \u{1F600}');
  assert.equal(plain('&unknown; &#0; &#xZZ; &#xD83D;'), '&unknown; &#0; &#xZZ; &#xD83D;');
  assert.equal(plain(undefined), '');
});

test('plain leaves ordinary text with angle brackets alone', () => {
  assert.equal(plain('if a<b and c>d then Vec<String> and 1 < 2 > 0'), 'if a<b and c>d then Vec<String> and 1 < 2 > 0');
  assert.equal(plain('use <code>x</code> and <a href="u">link</a>'), 'use <code>x</code> and <a href="u">link</a>');
});

test('parseResponse reads titles, URLs and snippets from web.results, and drops a result with no URL', () => {
  const results = parseResponse(200, fixture('response.json'), 10, KEY);
  assert.equal(results.length, 3);
  assert.deepEqual(results[0], {
    title: 'Test runner | Node.js v26 Documentation',
    url: 'https://nodejs.org/api/test.html',
    snippet: "The node:test module facilitates the creation of JavaScript tests & more. It's built in.",
  });
  assert.equal(results[1].title, 'A guide to node --test');
  assert.equal(results[1].snippet, '');
  assert.ok(results[2].snippet.length <= 200);
  assert.ok(results[2].snippet.endsWith('...'));
});

test('parseResponse keeps at most max_results', () => {
  assert.equal(parseResponse(200, fixture('response.json'), 1, KEY).length, 1);
});

test('parseResponse of an answer with no web section is an empty list', () => {
  assert.deepEqual(parseResponse(200, fixture('response-empty.json'), 10, KEY), []);
});

test('only a bad key is called a bad key: the error code decides, not the status', () => {
  const body = (code, detail = 'x') => JSON.stringify({ type: 'ErrorResponse', error: { id: 'e', status: 0, code, detail, meta: {} }, time: 0 });
  assert.throws(() => parseResponse(422, body('VALIDATION', 'q is too long'), 10, KEY), (error) => /refused the search \(status 422\)\. VALIDATION: q is too long/.test(error.message) && !/API key/.test(error.message));
  assert.throws(() => parseResponse(422, '{}', 10, KEY), (error) => /refused the search \(status 422\)/.test(error.message) && !/API key/.test(error.message));
  for (const code of ['OPTION_NOT_IN_PLAN', 'RESOURCE_NOT_ALLOWED']) {
    assert.throws(() => parseResponse(403, body(code), 10, KEY), (error) => /plan does not allow that \(status 403\)/.test(error.message) && error.message.includes(code) && !/API key/.test(error.message));
  }
  assert.throws(() => parseResponse(403, '{}', 10, KEY), (error) => /refused the search \(status 403\)/.test(error.message) && !/API key/.test(error.message));
  assert.throws(() => parseResponse(401, '{}', 10, KEY), /refused the API key \(status 401\)/);
  assert.throws(() => parseResponse(422, body('SUBSCRIPTION_TOKEN_INVALID'), 10, KEY), /refused the API key \(status 422\)/);
});

test('a query over 600 characters or 75 words is refused before any network call', async () => {
  let called = 0;
  const search = makeSearch({ env: { BRAVE_API_KEY: KEY }, request: async () => { called += 1; return { status: 200, text: fixture('response.json') }; } });
  for (const query of ['a'.repeat(601), Array.from({ length: 76 }, (_, i) => `w${i}`).join(' '), '\u{1F600}'.repeat(601)]) {
    await assert.rejects(search({ query, maxResults: 5 }), /The query is too long for Brave: keep it under 600 characters and 75 words\./);
  }
  assert.equal(called, 0);
  // At the limits it goes through.
  await search({ query: 'a'.repeat(600), maxResults: 5 });
  await search({ query: Array.from({ length: 75 }, (_, i) => `w${i}`).join(' '), maxResults: 5 });
  await search({ query: '\u{1F600}'.repeat(600), maxResults: 5 });
  assert.equal(called, 3);
  assert.equal(queryProblem('short'), null);
});

test('parseResponse turns each failure into a short message the model can act on', () => {
  assert.throws(() => parseResponse(422, fixture('error-422.json'), 10, KEY), /refused the API key \(status 422\)\. Set a valid BRAVE_API_KEY.*SUBSCRIPTION_TOKEN_INVALID: The provided API key is invalid/);
  assert.throws(() => parseResponse(429, fixture('error-429.json'), 10, KEY), /limited this key \(status 429\).*QUOTA_LIMITED: Request quota limit exceeded/);
  assert.throws(() => parseResponse(404, '{}', 10, KEY), /no plan for this key \(status 404\)/);
  assert.throws(() => parseResponse(401, '{}', 10, KEY), /refused the API key \(status 401\)/);
  assert.throws(() => parseResponse(503, 'bad gateway', 10, KEY), /server error \(status 503\)/);
  assert.throws(() => parseResponse(400, '{"error":{"detail":"q is empty"}}', 10, KEY), /refused the search \(status 400\)\. q is empty/);
});

test('parseResponse refuses an answer that is not a result list', () => {
  assert.throws(() => parseResponse(200, 'not json', 10, KEY), /cannot read/);
  assert.throws(() => parseResponse(200, '{"web":{"results":"x"}}', 10, KEY), /cannot read/);
  assert.throws(() => parseResponse(200, 'null', 10, KEY), /cannot read/);
});

test('an error never carries the key, even when Brave echoes it', () => {
  const echoed = JSON.stringify({ error: { code: 'SUBSCRIPTION_TOKEN_INVALID', detail: `bad key ${KEY}` } });
  assert.throws(
    () => parseResponse(422, echoed, 10, KEY),
    (error) => !error.message.includes(KEY) && error.message.includes('***'),
  );
});

// --- the search function ---

test('makeSearch sends the built request with the environment and returns the results', async () => {
  let sent;
  const search = makeSearch({
    env: { BRAVE_API_KEY: KEY, HTTPS_PROXY: 'http://127.0.0.1:1' },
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
  await assert.rejects(search({ query: 'x', maxResults: 1 }), /No Brave API key.*BRAVE_API_KEY/);
  assert.equal(called, false);
});

test('makeSearch hides the key if a network error names it', async () => {
  const search = makeSearch({
    env: { BRAVE_API_KEY: KEY },
    request: async () => {
      throw new Error(`failed with ${KEY}`);
    },
  });
  await assert.rejects(search({ query: 'x', maxResults: 1 }), (error) => !error.message.includes(KEY));
});

test('a search through the MCP handler yields the numbered text', async () => {
  const search = makeSearch({
    env: { BRAVE_API_KEY: KEY },
    request: async () => ({ status: 200, text: fixture('response.json') }),
  });
  const reply = await handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'node test runner', max_results: 3 } } },
    { name: 'lulu-brave', version: '0', search },
  );
  const text = reply.result.content[0].text;
  assert.match(text, /^1\. Test runner \| Node\.js v26 Documentation\n   https:\/\/nodejs\.org\/api\/test\.html\n   The node:test module/);
  assert.match(text, /\n2\. A guide to node --test\n/);
  assert.ok(text.length <= 3000);
});

test('an empty answer reads "No results", not an error', async () => {
  const search = makeSearch({
    env: { BRAVE_API_KEY: KEY },
    request: async () => ({ status: 200, text: fixture('response-empty.json') }),
  });
  const reply = await handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search', arguments: { query: 'zzzz' } } },
    { name: 'lulu-brave', version: '0', search },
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
  assert.equal(replies[0].result.serverInfo.name, 'lulu-brave');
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
  assert.match(replies[1].result.content[0].text, /BRAVE_API_KEY/);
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
      { BRAVE_API_KEY: KEY, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}` },
    );
    assert.deepEqual(seen, ['CONNECT api.search.brave.com:443 HTTP/1.1']);
    assert.equal(replies[1].result.isError, true);
    assert.match(replies[1].result.content[0].text, /proxy refused the connection to api\.search\.brave\.com \(status 403\)/);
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

test('contract: with HTTPS_PROXY set a search succeeds through the tunnel and only through it', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'lulu-brave-test-'));
  const made = spawnSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
      '-subj', '/CN=api.search.brave.com', '-addext', 'subjectAltName=DNS:api.search.brave.com',
    ],
    { stdio: 'ignore' },
  );
  if (made.status !== 0) {
    rmSync(dir, { recursive: true, force: true });
    t.skip('openssl is not available');
    return;
  }
  const seenRequests = [];
  let originConnections = 0;
  const origin = https.createServer(
    { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) },
    (request, response) => {
      let body = '';
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        seenRequests.push({ method: request.method, path: request.url, key: request.headers['x-subscription-token'], body });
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
    // api.search.brave.com is not reachable from a test: only the proxy maps it to the fake origin.
    const { replies } = await runServer(
      [initialize, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: 'node test runner', max_results: 5 } } }],
      { BRAVE_API_KEY: KEY, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}`, NODE_EXTRA_CA_CERTS: join(dir, 'cert.pem') },
    );
    assert.deepEqual(connects, ['CONNECT api.search.brave.com:443 HTTP/1.1']);
    assert.equal(originConnections, 1);
    assert.equal(seenRequests.length, 1);
    assert.equal(seenRequests[0].method, 'GET');
    assert.equal(seenRequests[0].key, KEY);
    const sent = new URL(`https://api.search.brave.com${seenRequests[0].path}`);
    assert.equal(sent.pathname, '/res/v1/web/search');
    assert.deepEqual(Object.fromEntries(sent.searchParams), JSON.parse(fixture('request.json')));
    assert.equal(replies[1].result.isError, undefined);
    assert.match(replies[1].result.content[0].text, /^1\. Test runner \| Node\.js v26 Documentation\n/);
  } finally {
    proxy.close();
    origin.closeAllConnections();
    await new Promise((resolve) => origin.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  }
});
