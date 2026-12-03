// The names a plugin gives lulu: its MCP servers and the tools it aliases.
//
// lulu names a plugin's tool `mcp__{plugin}__{tool}` when the plugin's MCP
// server is named exactly like the plugin, and `mcp__{plugin}__{server}__{tool}`
// otherwise. A weak local model does best with the short form and with tool
// names that do not repeat the vendor, so the registry holds every plugin to
// both. The functions here are pure (they take the parsed files) so a test can
// break a plugin without touching a folder; `namesProblems` reads a real one.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './lulu.mjs';
import { readJson } from './plugins.mjs';

/** lulu's longest server name. */
export const MAX_SERVER_NAME = 64;

/** Why lulu would refuse the MCP server name, or `null`. */
export function serverNameProblem(server) {
  if (server.length > MAX_SERVER_NAME) {
    return `longer than ${MAX_SERVER_NAME} characters`;
  }
  if (!/^[A-Za-z0-9]([A-Za-z0-9_-]*[A-Za-z0-9])?$/.test(server)) {
    return 'must be ASCII letters, digits, `-` and `_`, starting and ending with a letter or digit';
  }
  if (server.includes('__')) return 'must not hold `__`';
  return null;
}

/** The plugin's vendor word: its name without a leading `lulu-`. */
export const vendorWord = (plugin) => plugin.replace(/^lulu-/, '');

/**
 * What is wrong with a plugin's names: one line each, naming the plugin and the
 * file. `mcp` and `hooks` are the parsed `mcp.json` and `dev.lulu/hooks.json`,
 * or `undefined` when the plugin has none.
 */
export function nameProblems(plugin, mcp, hooks) {
  const problems = [];
  const servers = Object.keys(mcp?.mcpServers ?? {});

  // 1. Every server name is one lulu accepts.
  for (const server of servers) {
    const why = serverNameProblem(server);
    if (why) problems.push(`${plugin}/mcp.json: server ${JSON.stringify(server)} ${why}`);
  }

  // 2. The main server is named like the plugin. A `.` cannot be in a server
  // name, so lulu can never give such a plugin a main server: it is exempt.
  if (mcp !== undefined && !plugin.includes('.') && !servers.includes(plugin)) {
    problems.push(
      `${plugin}/mcp.json: no server named ${JSON.stringify(plugin)}, so lulu cannot give its tools the short name mcp__${plugin}__<tool>`,
    );
  }

  if (hooks === undefined || hooks === null) return problems;
  const file = `${plugin}/dev.lulu/hooks.json`;

  // 4. Every `server` field names a server of mcp.json.
  const names = (stanza, where) => {
    if (stanza?.server === undefined || servers.includes(stanza.server)) return;
    problems.push(
      `${file}: ${where} names the server ${JSON.stringify(stanza.server)}, which mcp.json does not have`,
    );
  };
  if (hooks.egress_proxy !== undefined) names(hooks.egress_proxy, 'egress_proxy');
  (hooks.outside_sandbox ?? []).forEach((stanza, i) => names(stanza, `outside_sandbox[${i}]`));
  (hooks.secrets ?? []).forEach((stanza, i) => names(stanza, `secrets[${i}]`));
  for (const [alias, stanza] of Object.entries(hooks.tools ?? {})) {
    names(stanza, `tools.${alias}`);
    // 3. The alias tool does not repeat the vendor.
    const word = vendorWord(plugin).toLowerCase();
    if (typeof stanza?.tool === 'string' && word && stanza.tool.toLowerCase().includes(word)) {
      problems.push(
        `${file}: tools.${alias} names the tool ${JSON.stringify(stanza.tool)}, which repeats the vendor ${JSON.stringify(vendorWord(plugin))}: name the tool for what it does`,
      );
    }
  }
  return problems;
}

/** The name problems of the plugin folder `plugin` at the root. */
export function pluginNameProblems(plugin) {
  const read = (...parts) => {
    const path = join(root, plugin, ...parts);
    return existsSync(path) ? readJson(path) : undefined;
  };
  return nameProblems(plugin, read('mcp.json'), read('dev.lulu', 'hooks.json'));
}
