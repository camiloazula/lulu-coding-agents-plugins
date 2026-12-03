// Tests for the shared search-server library: arguments, the short text, and the
// MCP conversation over stdio. No network.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  clip,
  cut,
  formatResults,
  handleMessage,
  MAX_RESULTS,
  parseArguments,
  scrub,
  SEARCH_TOOL,
  serve,
  SUPPORTED_PROTOCOLS,
  TEXT_LIMIT,
} from '../lib.mjs';

const results = (count, extra = {}) =>
  Array.from({ length: count }, (_, i) => ({
    title: `Title ${i + 1}`,
    url: `https://example.com/${i + 1}`,
    snippet: `Snippet ${i + 1}`,
    ...extra,
  }));

// --- arguments ---

test('parseArguments needs a non-empty string query', () => {
  for (const args of [{}, { query: '' }, { query: '   ' }, { query: 3 }, { query: null }, [], 'x']) {
    assert.match(parseArguments(args).error, /query/);
  }
  assert.match(parseArguments(undefined).error, /query/);
});

test('parseArguments trims the query and defaults max_results to 10', () => {
  assert.deepEqual(parseArguments({ query: '  rust async  ' }), { query: 'rust async', maxResults: 10 });
  assert.deepEqual(parseArguments({ query: 'x', max_results: null }), { query: 'x', maxResults: 10 });
});

test('parseArguments takes whole numbers 1 to 20, and a whole number sent as text', () => {
  assert.equal(parseArguments({ query: 'x', max_results: 1 }).maxResults, 1);
  assert.equal(parseArguments({ query: 'x', max_results: MAX_RESULTS }).maxResults, MAX_RESULTS);
  assert.equal(parseArguments({ query: 'x', max_results: '7' }).maxResults, 7);
});

test('parseArguments refuses a bad max_results with a short message', () => {
  for (const bad of [0, -1, 21, 2.5, 'many', '2.5', '', true, [], {}]) {
    const out = parseArguments({ query: 'x', max_results: bad });
    assert.match(out.error, /max_results/, JSON.stringify(bad));
  }
});

test('parseArguments refuses a very long query and ignores extra arguments', () => {
  assert.match(parseArguments({ query: 'a'.repeat(1001) }).error, /too long/);
  assert.deepEqual(parseArguments({ query: 'x', region: 'us' }), { query: 'x', maxResults: 10 });
});

// --- the tool contract ---

test('the one tool is `search` with the agreed schema', () => {
  assert.equal(SEARCH_TOOL.name, 'search');
  const { inputSchema } = SEARCH_TOOL;
  assert.equal(inputSchema.type, 'object');
  assert.deepEqual(inputSchema.required, ['query']);
  assert.deepEqual(Object.keys(inputSchema.properties).sort(), ['max_results', 'query']);
  assert.equal(inputSchema.properties.query.type, 'string');
  assert.equal(inputSchema.properties.max_results.type, 'integer');
  assert.equal(inputSchema.properties.max_results.minimum, 1);
  assert.equal(inputSchema.properties.max_results.maximum, 20);
  assert.equal(inputSchema.properties.max_results.default, 10);
  assert.equal(inputSchema.additionalProperties, false);
});

// --- the short text ---

test('formatResults numbers each entry: title, URL, snippet', () => {
  const text = formatResults('q', results(2));
  assert.equal(
    text,
    '1. Title 1\n   https://example.com/1\n   Snippet 1\n2. Title 2\n   https://example.com/2\n   Snippet 2',
  );
});

test('formatResults says so when there are no results, and that is not an error', () => {
  assert.equal(formatResults('rust  async', []), 'No results for rust async.');
  assert.equal(formatResults('q', undefined), 'No results for q.');
});

test('formatResults cuts a snippet to about 200 characters and joins its lines', () => {
  const text = formatResults('q', [{ title: 'T', url: 'https://e.com', snippet: `word\n${'x'.repeat(500)}` }]);
  const snippet = text.split('\n')[2].trim();
  assert.ok(snippet.length <= 200, String(snippet.length));
  assert.ok(snippet.endsWith('...'));
  assert.equal(text.split('\n').length, 3);
});

test('formatResults falls back to the URL for a missing title and skips an empty snippet', () => {
  const text = formatResults('q', [{ url: 'https://e.com/a' }]);
  assert.equal(text, '1. https://e.com/a\n   https://e.com/a');
});

test('formatResults keeps the whole text within the cap and says how many it dropped', () => {
  const many = results(20, { snippet: 'y'.repeat(300), title: 't'.repeat(250) });
  const text = formatResults('q', many);
  assert.ok(text.length <= TEXT_LIMIT, String(text.length));
  assert.match(text, /\n\(\d+ more not shown\)$/);
  assert.match(text, /^1\. /);
  const shown = text.split('\n').filter((line) => /^\d+\. /.test(line)).length;
  assert.match(text, new RegExp(`\\(${20 - shown} more not shown\\)$`));
});

test('formatResults never exceeds a smaller cap, whatever the entries', () => {
  for (const limit of [50, 120, 400]) {
    const text = formatResults('q', results(10), limit);
    assert.ok(text.length <= limit, `${limit}: ${text.length}`);
  }
});

test('clip', () => {
  assert.equal(clip('abc', 5), 'abc');
  assert.equal(clip('abcdefghij', 8), 'abcde...');
  assert.equal(clip('abcdefghij', 2), 'ab');
});

test('scrub removes a secret wherever it appears', () => {
  assert.equal(scrub('key abc and abc', 'abc'), 'key *** and ***');
  assert.equal(scrub('nothing', undefined), 'nothing');
});

// --- handleMessage ---

const server = (search) => ({ name: 'lulu-test', version: '1.2.3', search });
const call = (args, name = 'search') => ({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } });

test('initialize echoes a supported protocol version and names the server', async () => {
  for (const version of SUPPORTED_PROTOCOLS) {
    const reply = await handleMessage(
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: version } },
      server(),
    );
    assert.equal(reply.result.protocolVersion, version);
    assert.deepEqual(reply.result.serverInfo, { name: 'lulu-test', version: '1.2.3' });
    assert.deepEqual(reply.result.capabilities, { tools: {} });
    assert.equal(reply.id, 1);
  }
});

test('initialize answers its own newest version when the client asks for an unknown one', async () => {
  const reply = await handleMessage(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '1999-01-01' } },
    server(),
  );
  assert.equal(reply.result.protocolVersion, SUPPORTED_PROTOCOLS[0]);
  const none = await handleMessage({ jsonrpc: '2.0', id: 2, method: 'initialize' }, server());
  assert.equal(none.result.protocolVersion, SUPPORTED_PROTOCOLS[0]);
});

test('ping and tools/list answer; notifications do not', async () => {
  assert.deepEqual((await handleMessage({ jsonrpc: '2.0', id: 3, method: 'ping' }, server())).result, {});
  const list = await handleMessage({ jsonrpc: '2.0', id: 4, method: 'tools/list' }, server());
  assert.deepEqual(list.result.tools, [SEARCH_TOOL]);
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, server()), null);
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'notifications/cancelled', params: {} }, server()), null);
});

test('an unknown method is a JSON-RPC error; an unknown notification is ignored', async () => {
  const reply = await handleMessage({ jsonrpc: '2.0', id: 5, method: 'resources/list' }, server());
  assert.equal(reply.error.code, -32601);
  assert.equal(reply.id, 5);
  assert.equal(await handleMessage({ jsonrpc: '2.0', method: 'something/else' }, server()), null);
});

test('a malformed request is an invalid-request error', async () => {
  assert.equal((await handleMessage([], server())).error.code, -32600);
  assert.equal((await handleMessage({ id: 9 }, server())).error.code, -32600);
  assert.equal((await handleMessage(null, server())).error.code, -32600);
});

test('tools/call returns the short text and passes the checked arguments', async () => {
  let seen;
  const reply = await handleMessage(
    call({ query: ' hello ', max_results: '3' }),
    server(async (args) => {
      seen = args;
      return results(1);
    }),
  );
  assert.deepEqual(seen, { query: 'hello', maxResults: 3 });
  assert.equal(reply.result.isError, undefined);
  assert.equal(reply.result.content.length, 1);
  assert.equal(reply.result.content[0].type, 'text');
  assert.match(reply.result.content[0].text, /^1\. Title 1\n/);
});

test('tools/call with no results is an answer, not an error', async () => {
  const reply = await handleMessage(call({ query: 'nothing here' }), server(async () => []));
  assert.equal(reply.result.isError, undefined);
  assert.equal(reply.result.content[0].text, 'No results for nothing here.');
});

test('tools/call with bad arguments is an isError result and never searches', async () => {
  let searched = false;
  const reply = await handleMessage(
    call({ max_results: 5 }),
    server(async () => {
      searched = true;
      return [];
    }),
  );
  assert.equal(searched, false);
  assert.equal(reply.result.isError, true);
  assert.match(reply.result.content[0].text, /query/);
});

test('a failing search is an isError result with the short message', async () => {
  const reply = await handleMessage(
    call({ query: 'x' }),
    server(async () => {
      throw new Error('Exa is down.\nTry later.');
    }),
  );
  assert.equal(reply.result.isError, true);
  assert.equal(reply.result.content[0].text, 'Exa is down. Try later.');
});

test('tools/call of another tool is a JSON-RPC error', async () => {
  const reply = await handleMessage(call({ query: 'x' }, 'fetch'), server());
  assert.equal(reply.error.code, -32602);
});

// --- the stdio loop ---

function harness(search) {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines = [];
  let buffer = '';
  output.on('data', (chunk) => {
    buffer += chunk.toString();
    let index;
    while ((index = buffer.indexOf('\n')) !== -1) {
      lines.push(JSON.parse(buffer.slice(0, index)));
      buffer = buffer.slice(index + 1);
    }
  });
  const logs = [];
  const done = serve(server(search), { input, output, log: (text) => logs.push(text) });
  return { input, lines, logs, done };
}

test('serve answers each line with one line, in a conversation', async () => {
  const h = harness(async () => results(2));
  h.input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: SUPPORTED_PROTOCOLS[1] } })}\n`);
  h.input.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  h.input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  h.input.write(`${JSON.stringify(call({ query: 'x', max_results: 2 }))}\n`);
  h.input.end();
  await h.done;
  assert.equal(h.lines.length, 3);
  assert.equal(h.lines[0].result.protocolVersion, SUPPORTED_PROTOCOLS[1]);
  assert.equal(h.lines[1].result.tools[0].name, 'search');
  assert.match(h.lines[2].result.content[0].text, /^1\. Title 1/);
  assert.ok(h.lines.every((line) => line.jsonrpc === '2.0'));
});

test('serve handles a message split across chunks, blank lines, and a last line with no newline', async () => {
  const h = harness();
  const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
  h.input.write(ping.slice(0, 10));
  h.input.write(`${ping.slice(10)}\n\n`);
  h.input.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }));
  h.input.end();
  await h.done;
  assert.deepEqual(h.lines.map((line) => line.id), [1, 2]);
});

test('serve answers garbage with a parse error and keeps going', async () => {
  const h = harness();
  h.input.write('not json\n');
  h.input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`);
  h.input.end();
  await h.done;
  assert.equal(h.lines[0].error.code, -32700);
  assert.equal(h.lines[0].id, null);
  assert.equal(h.lines[1].id, 1);
});

test('serve waits for a slow call after its input ends', async () => {
  const h = harness(
    () => new Promise((resolve) => setTimeout(() => resolve(results(1)), 50)),
  );
  h.input.write(`${JSON.stringify(call({ query: 'x' }))}\n`);
  h.input.end();
  await h.done;
  assert.equal(h.lines.length, 1);
  assert.match(h.lines[0].result.content[0].text, /Title 1/);
});

test('serve writes only protocol lines to its output', async () => {
  const h = harness(async () => {
    throw new Error('boom');
  });
  h.input.write(`${JSON.stringify(call({ query: 'x' }))}\n`);
  h.input.end();
  await h.done;
  assert.equal(h.lines.length, 1);
  assert.equal(h.lines[0].result.isError, true);
});

// --- text that is always well formed ---

const EMOJI = '\u{1F600}'; // two UTF-16 units
const lone = (text) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text);

test('cut and clip never stop inside a surrogate pair, whichever side the cut falls', () => {
  for (let before = 0; before < 6; before += 1) {
    const text = `${'a'.repeat(before)}${EMOJI}${'b'.repeat(10)}`;
    for (let limit = 0; limit < text.length; limit += 1) {
      assert.ok(!lone(cut(text, limit)), `cut ${before}/${limit}`);
      assert.ok(!lone(clip(text, limit)), `clip ${before}/${limit}`);
      assert.ok(clip(text, limit).length <= Math.max(limit, 0), `length ${before}/${limit}`);
    }
  }
});

test('an emoji straddling the cut of a title, URL, snippet or the total leaves the text well formed', () => {
  for (let before = 190; before < 205; before += 1) {
    const pad = 'a'.repeat(before);
    const text = formatResults('q', [
      { title: pad + EMOJI + EMOJI, url: `https://e.com/${'u'.repeat(280)}${EMOJI}`, snippet: pad + EMOJI + EMOJI },
    ]);
    assert.ok(!lone(text), `entry ${before}`);
  }
  for (let before = 2900; before < 3010; before += 1) {
    const results = [{ title: 'T', url: 'https://e.com', snippet: 'x' }];
    // One huge entry would be cut by the title and snippet caps, so fill the total with many.
    const many = Array.from({ length: 30 }, (_, i) => ({ title: `${'t'.repeat(before % 200)}${EMOJI}`, url: `https://e.com/${i}`, snippet: EMOJI.repeat(100) }));
    const text = formatResults('q', many.concat(results));
    assert.ok(!lone(text), `total ${before}`);
    assert.ok(text.length <= TEXT_LIMIT);
  }
  for (let before = 195; before < 205; before += 1) {
    const text = formatResults(`${'q'.repeat(before)}${EMOJI}${EMOJI}`, []);
    assert.ok(!lone(text), `query ${before}`);
  }
});

test('whatever reaches the output is well formed, even a lone surrogate in a result or an error', async () => {
  const bad = 'x\ud83dy';
  const reply = await handleMessage(call({ query: 'x' }), server(async () => [{ title: bad, url: `https://e.com/${bad}`, snippet: bad }]));
  assert.ok(!lone(reply.result.content[0].text));
  const failed = await handleMessage(call({ query: 'x' }), server(async () => { throw new Error(`broke ${bad}`); }));
  assert.ok(!lone(failed.result.content[0].text));
});

test('serve writes no lone surrogate escape, so a strict JSON reader accepts every line', async () => {
  const h = harness(async () => [{ title: 'T\ud83d', url: 'https://e.com', snippet: `${'a'.repeat(198)}${EMOJI}` }]);
  const raw = [];
  h.input.write(`${JSON.stringify(call({ query: 'x' }))}\n`);
  h.input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: `m${'z'.repeat(78)}${EMOJI}` })}\n`);
  h.input.end();
  await h.done;
  for (const line of h.lines) raw.push(JSON.stringify(line));
  assert.equal(raw.length, 2);
  assert.ok(raw.every((line) => !/\\ud[89ab][0-9a-f]{2}(?!\\ud[c-f])/i.test(line)), raw.join('\n'));
});

test('a JSON-RPC reply from the client (no method) is ignored', async () => {
  assert.equal(await handleMessage({ jsonrpc: '2.0', id: 1, result: {} }, server()), null);
  assert.equal(await handleMessage({ jsonrpc: '2.0', id: 1, error: { code: -1, message: 'x' } }, server()), null);
});

test('on a Node without toWellFormed the library says so in one line and exits', () => {
  const lib = fileURLToPath(new URL('../lib.mjs', import.meta.url));
  const run = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', `delete String.prototype.toWellFormed; await import(${JSON.stringify(lib)});`],
    { encoding: 'utf8' },
  );
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^This search server needs Node\.js 20 or newer \(this is v\d+\.\d+\.\d+\)\.\n$/);
  assert.equal(run.stdout, '');
});
