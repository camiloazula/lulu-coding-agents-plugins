// Tests for the name checks (scripts/names.mjs): each rule fails on a plugin
// broken on purpose, and the real tree passes. No folder is touched.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nameProblems, pluginNameProblems, serverNameProblem } from '../names.mjs';
import { egressProblem, pluginNames } from '../plugins.mjs';

const server = { type: 'stdio', command: 'node' };
const mcp = (...names) => ({ mcpServers: Object.fromEntries(names.map((n) => [n, server])) });
const alias = (tool, name = 'lulu-acme') => ({
  tools: { web_search: { server: name, tool, args: {} } },
});

test('a plugin that follows the rules has no problem', () => {
  const hooks = {
    egress_proxy: { server: 'lulu-acme', env: 'HTTPS_PROXY' },
    outside_sandbox: [{ server: 'lulu-acme', why: 'x' }],
    secrets: [{ server: 'lulu-acme', env: 'ACME_KEY' }],
    ...alias('search'),
  };
  assert.deepEqual(nameProblems('lulu-acme', mcp('lulu-acme'), hooks), []);
  assert.deepEqual(nameProblems('lulu-acme', mcp('lulu-acme', 'extra'), undefined), []);
  assert.deepEqual(nameProblems('lulu-skills', undefined, undefined), []);
});

test('1: a server name lulu would refuse is named', () => {
  for (const bad of ['a__b', '-a', 'a-', '_a', 'a_', 'a.b', 'a b', 'é', '', 'a/b', 'a'.repeat(65)]) {
    assert.ok(serverNameProblem(bad), `${JSON.stringify(bad)} must be refused`);
  }
  for (const good of ['a', 'ab', 'lulu-exa', 'a_b', 'a-b_c9', 'A1', 'a'.repeat(64)]) {
    assert.equal(serverNameProblem(good), null, `${good} must pass`);
  }
  const problems = nameProblems('lulu-acme', mcp('lulu-acme', 'bad__name'), undefined);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^lulu-acme\/mcp\.json: server "bad__name" must not hold `__`$/);
});

test('2: a plugin with an mcp.json has a server named like the plugin', () => {
  const problems = nameProblems('lulu-acme', mcp('acme'), undefined);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^lulu-acme\/mcp\.json: no server named "lulu-acme"/);
  // An mcp.json with no server at all fails the same way.
  assert.equal(nameProblems('lulu-acme', { mcpServers: {} }, undefined).length, 1);
  // No mcp.json: nothing to name.
  assert.deepEqual(nameProblems('lulu-acme', undefined, undefined), []);
});

test('2: a plugin name with a dot is exempt, since no server name can hold one', () => {
  assert.deepEqual(nameProblems('acme.tools', mcp('main'), undefined), []);
  assert.equal(nameProblems('acme-tools', mcp('main'), undefined).length, 1);
});

test('3: an alias tool must not repeat the vendor, in any case', () => {
  for (const tool of ['web_search_acme', 'ACME_search', 'AcmeSearch']) {
    const problems = nameProblems('lulu-acme', mcp('lulu-acme'), alias(tool));
    assert.equal(problems.length, 1, tool);
    assert.match(problems[0], /^lulu-acme\/dev\.lulu\/hooks\.json: tools\.web_search names the tool/);
    assert.match(problems[0], /repeats the vendor "acme"/);
  }
  assert.deepEqual(nameProblems('lulu-acme', mcp('lulu-acme'), alias('search')), []);
  // The vendor word is the whole name when there is no `lulu-` prefix.
  assert.equal(nameProblems('acme', mcp('acme'), alias('acme_search', 'acme')).length, 1);
  // Only a leading `lulu-` is dropped: "lulu" alone is not the vendor word.
  assert.deepEqual(nameProblems('lulu-acme', mcp('lulu-acme'), alias('lulu_search')), []);
});

test('3: an alias names a server mcp.json has', () => {
  const problems = nameProblems('lulu-acme', mcp('lulu-acme'), alias('search', 'other'));
  assert.equal(problems.length, 1);
  assert.match(problems[0], /tools\.web_search names the server "other", which mcp\.json does not have/);
});

test('4: every server field of hooks.json names a server of mcp.json', () => {
  const ghost = (stanzas) => nameProblems('lulu-acme', mcp('lulu-acme'), stanzas);
  const cases = {
    egress_proxy: { egress_proxy: { server: 'ghost', env: 'HTTPS_PROXY' } },
    'outside_sandbox[1]': {
      outside_sandbox: [{ server: 'lulu-acme', why: 'x' }, { server: 'ghost', why: 'x' }],
    },
    'secrets[0]': { secrets: [{ server: 'ghost', env: 'K' }] },
    'tools.web_search': alias('search', 'ghost'),
  };
  for (const [where, hooks] of Object.entries(cases)) {
    const problems = ghost(hooks);
    assert.equal(problems.length, 1, where);
    assert.equal(
      problems[0],
      `lulu-acme/dev.lulu/hooks.json: ${where} names the server "ghost", which mcp.json does not have`,
    );
  }
});

test('the real tree follows the rules', () => {
  for (const name of pluginNames()) {
    assert.deepEqual(pluginNameProblems(name), [], name);
    assert.equal(egressProblem(name), null, name);
  }
});
