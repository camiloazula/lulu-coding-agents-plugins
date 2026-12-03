// Tests for the HTTPS call: direct, and through an HTTP CONNECT tunnel to the
// proxy lulu sets in HTTPS_PROXY. A fake proxy and a fake HTTPS server run on
// 127.0.0.1. The TLS ones need the `openssl` program to make a throwaway
// certificate; they are skipped when it is missing.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { httpsRequest, proxyFrom } from '../lib.mjs';

let dir;
let cert;
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'search-server-test-'));
  const made = spawnSync(
    'openssl',
    [
      'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
      '-keyout', join(dir, 'key.pem'), '-out', join(dir, 'cert.pem'),
      '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    ],
    { stdio: 'ignore' },
  );
  if (made.status === 0) {
    cert = { key: readFileSync(join(dir, 'key.pem')), cert: readFileSync(join(dir, 'cert.pem')) };
  }
});
after(() => rmSync(dir, { recursive: true, force: true }));

const listen = (server) =>
  new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => server.close(resolve));

/** An HTTPS server that records the requests it gets. */
async function fakeOrigin() {
  const seen = { connections: 0, requests: [] };
  const server = https.createServer(cert, (request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      seen.requests.push({ method: request.method, path: request.url, headers: request.headers, body });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"ok":true}');
    });
  });
  server.on('connection', () => (seen.connections += 1));
  const port = await listen(server);
  return { port, seen, stop: () => close(server) };
}

/**
 * A proxy that records the CONNECT it gets. `answer` is the status it sends; on
 * 200 it joins the client to `upstreamPort`.
 */
async function fakeProxy({ answer = 200, upstreamPort } = {}) {
  const seen = { connects: [] };
  const sockets = new Set();
  const server = net.createServer((client) => {
    sockets.add(client);
    client.on('close', () => sockets.delete(client));
    client.on('error', () => {});
    let head = '';
    const onData = (chunk) => {
      head += chunk.toString('latin1');
      if (!head.includes('\r\n\r\n')) return;
      client.off('data', onData);
      seen.connects.push(head.split('\r\n\r\n')[0]);
      if (answer !== 200) {
        client.end(`HTTP/1.1 ${answer} Refused\r\nContent-Length: 0\r\n\r\n`);
        return;
      }
      const upstream = net.connect({ host: '127.0.0.1', port: upstreamPort }, () => {
        client.write('HTTP/1.1 200 Connection established\r\n\r\n');
        client.pipe(upstream);
        upstream.pipe(client);
      });
      upstream.on('error', () => client.destroy());
      client.on('close', () => upstream.destroy());
    };
    client.on('data', onData);
  });
  const port = await listen(server);
  return {
    port,
    seen,
    stop: async () => {
      for (const socket of sockets) socket.destroy();
      await close(server);
    },
  };
}

const tlsTest = (name, fn) => test(name, async (t) => {
  if (!cert) {
    t.skip('openssl is not available');
    return;
  }
  await fn(t);
});

const post = (port, env) =>
  httpsRequest({
    url: `https://localhost:${port}/search?x=1`,
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{"query":"q"}',
    ca: cert?.cert,
    timeoutMs: 5000,
    env,
  });

// --- proxyFrom ---

test('proxyFrom: unset is no proxy; HTTPS_PROXY and https_proxy both count', () => {
  assert.equal(proxyFrom({}), null);
  assert.equal(proxyFrom({ HTTPS_PROXY: '' }), null);
  assert.deepEqual(proxyFrom({ HTTPS_PROXY: 'http://127.0.0.1:3128' }), { host: '127.0.0.1', port: 3128, auth: null });
  assert.deepEqual(proxyFrom({ https_proxy: 'http://127.0.0.1:3128/' }), { host: '127.0.0.1', port: 3128, auth: null });
  assert.equal(proxyFrom({ HTTPS_PROXY: '127.0.0.1:8080' }).port, 8080);
});

test('proxyFrom: credentials become a Basic header; other schemes and junk throw', () => {
  const proxy = proxyFrom({ HTTPS_PROXY: 'http://user:p%40ss@127.0.0.1:3128' });
  assert.equal(proxy.auth, `Basic ${Buffer.from('user:p@ss').toString('base64')}`);
  assert.throws(() => proxyFrom({ HTTPS_PROXY: 'https://127.0.0.1:3128' }), /http:\/\//);
  assert.throws(() => proxyFrom({ HTTPS_PROXY: 'socks5://127.0.0.1:1080' }), /http:\/\//);
  assert.throws(() => proxyFrom({ HTTPS_PROXY: 'http://' }), /not a valid/);
});

// --- the tunnel ---

tlsTest('with HTTPS_PROXY set the request goes through a CONNECT tunnel', async () => {
  const origin = await fakeOrigin();
  const proxy = await fakeProxy({ upstreamPort: origin.port });
  try {
    const answer = await post(origin.port, { HTTPS_PROXY: `http://127.0.0.1:${proxy.port}` });
    assert.equal(answer.status, 200);
    assert.equal(answer.text, '{"ok":true}');
    assert.equal(proxy.seen.connects.length, 1);
    const [requestLine, ...headers] = proxy.seen.connects[0].split('\r\n');
    assert.equal(requestLine, `CONNECT localhost:${origin.port} HTTP/1.1`);
    assert.deepEqual(headers, [`Host: localhost:${origin.port}`]);
    assert.equal(origin.seen.requests.length, 1);
    assert.equal(origin.seen.requests[0].method, 'POST');
    assert.equal(origin.seen.requests[0].path, '/search?x=1');
    assert.equal(origin.seen.requests[0].body, '{"query":"q"}');
  } finally {
    await proxy.stop();
    await origin.stop();
  }
});

tlsTest('the tunnel sends Proxy-Authorization when the proxy address has credentials', async () => {
  const origin = await fakeOrigin();
  const proxy = await fakeProxy({ upstreamPort: origin.port });
  try {
    await post(origin.port, { https_proxy: `http://u:p@127.0.0.1:${proxy.port}` });
    assert.match(proxy.seen.connects[0], /\r\nProxy-Authorization: Basic dTpw$/);
  } finally {
    await proxy.stop();
    await origin.stop();
  }
});

tlsTest('with no proxy set the request connects directly', async () => {
  const origin = await fakeOrigin();
  try {
    const answer = await post(origin.port, {});
    assert.equal(answer.status, 200);
    assert.equal(origin.seen.requests.length, 1);
  } finally {
    await origin.stop();
  }
});

tlsTest('a proxy that refuses the tunnel fails the call and nothing connects directly', async () => {
  const origin = await fakeOrigin();
  const proxy = await fakeProxy({ answer: 403 });
  try {
    await assert.rejects(
      post(origin.port, { HTTPS_PROXY: `http://127.0.0.1:${proxy.port}` }),
      /proxy refused the connection to localhost \(status 403\)/,
    );
    assert.equal(proxy.seen.connects.length, 1);
    assert.equal(origin.seen.connections, 0);
  } finally {
    await proxy.stop();
    await origin.stop();
  }
});

tlsTest('a proxy that cannot be reached fails the call and nothing connects directly', async () => {
  const origin = await fakeOrigin();
  const closed = net.createServer();
  const closedPort = await listen(closed);
  await close(closed);
  try {
    await assert.rejects(post(origin.port, { HTTPS_PROXY: `http://127.0.0.1:${closedPort}` }), /Could not reach the proxy/);
    assert.equal(origin.seen.connections, 0);
  } finally {
    await origin.stop();
  }
});

tlsTest('a proxy address that cannot be used fails the call and nothing connects directly', async () => {
  const origin = await fakeOrigin();
  try {
    await assert.rejects(post(origin.port, { HTTPS_PROXY: 'https://127.0.0.1:1' }), /http:\/\//);
    assert.equal(origin.seen.connections, 0);
  } finally {
    await origin.stop();
  }
});

// --- these need no certificate ---

test('a refusing proxy fails the call without a certificate too', async () => {
  const proxy = await fakeProxy({ answer: 407 });
  try {
    await assert.rejects(
      httpsRequest({
        url: 'https://api.example.test/search',
        env: { HTTPS_PROXY: `http://127.0.0.1:${proxy.port}` },
        timeoutMs: 3000,
      }),
      /status 407/,
    );
    assert.equal(proxy.seen.connects[0], 'CONNECT api.example.test:443 HTTP/1.1\r\nHost: api.example.test:443');
  } finally {
    await proxy.stop();
  }
});

test('a proxy that never answers times out', async () => {
  const silent = net.createServer((socket) => socket.resume());
  const port = await listen(silent);
  try {
    await assert.rejects(
      httpsRequest({ url: 'https://api.example.test/', env: { HTTPS_PROXY: `http://127.0.0.1:${port}` }, timeoutMs: 200 }),
      /did not answer in time/,
    );
  } finally {
    await close(silent);
  }
});
