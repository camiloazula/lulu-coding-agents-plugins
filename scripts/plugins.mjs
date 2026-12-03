// What the registry's scripts share: finding the plugins and reading them.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { root } from './lulu.mjs';

/**
 * Whether the module at `url` (its `import.meta.url`) is the script node was
 * asked to run. Both sides are real paths, so a checkout under a link or a
 * folder with a space in its name still runs the script instead of doing
 * nothing and exiting 0.
 */
export function isMain(url) {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

/** Every plugin folder at the root: a folder with a `plugin.json`. */
export function pluginNames() {
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .filter((entry) => existsSync(join(root, entry.name, 'plugin.json')))
    .map((entry) => entry.name)
    .sort();
}

export const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

/** The released versions: the `## x.y.z` headings of the plugin's changelog. */
export function releasedVersions(name) {
  const path = join(root, name, 'CHANGELOG.md');
  if (!existsSync(path)) return [];
  const text = readFileSync(path, 'utf8');
  return [...text.matchAll(/^##\s+\[?(\d+\.\d+\.\d+)\]?/gm)].map((match) => match[1]);
}

/** The hook points a plugin declares in `dev.lulu/hooks.json`. */
export function hookPoints(name) {
  const path = join(root, name, 'dev.lulu', 'hooks.json');
  if (!existsSync(path)) return [];
  return Object.keys(readJson(path).hooks ?? {}).sort();
}

const LANGUAGES = [
  ['.ts', 'typescript'],
  ['.js', 'javascript'],
  ['.mjs', 'javascript'],
  ['.py', 'python'],
  ['.go', 'go'],
  ['.rs', 'rust'],
];

/**
 * The language a plugin's hooks are written in, from the `moon.yml`'s
 * `language:` line, else from the hook programs' extensions. `null` when the
 * plugin declares no hook.
 */
export function hookLanguage(name) {
  if (hookPoints(name).length === 0) return null;
  const moon = join(root, name, 'moon.yml');
  if (existsSync(moon)) {
    const match = readFileSync(moon, 'utf8').match(/^language:\s*['"]?([a-z]+)['"]?/m);
    if (match && match[1] !== 'unknown') return match[1];
  }
  const files = execFileSync('git', ['ls-files', `${name}/dev.lulu`], {
    cwd: root,
    encoding: 'utf8',
  }).split('\n');
  for (const [extension, language] of LANGUAGES) {
    if (files.some((file) => file.endsWith(extension))) return language;
  }
  return null;
}

/**
 * The version each hook package of a plugin carries: every tracked
 * `package.json`, `Cargo.toml` (`[package]`) and `pyproject.toml`
 * (`[project]`) in its folder. Each must equal `plugin.json`'s version.
 */
export function packageVersions(name) {
  const files = execFileSync('git', ['ls-files', '--', name], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter((file) => ['package.json', 'Cargo.toml', 'pyproject.toml'].includes(basename(file)));
  return files.map((file) => {
    const text = readFileSync(join(root, file), 'utf8');
    if (file.endsWith('package.json')) {
      return { file, version: JSON.parse(text).version ?? null };
    }
    const section = file.endsWith('Cargo.toml') ? 'package' : 'project';
    return { file, version: tomlVersion(text, section) };
  });
}

/** `version = "x"` in the `[section]` table of a TOML file, else `null`. */
function tomlVersion(text, section) {
  let inside = false;
  for (const line of text.split('\n')) {
    const table = line.match(/^\s*\[([^\]]+)\]\s*$/);
    if (table) {
      inside = table[1].trim() === section;
      continue;
    }
    const version = inside && line.match(/^\s*version\s*=\s*"([^"]*)"/);
    if (version) return version[1];
  }
  return null;
}

/**
 * Why a plugin's `egress_proxy` guards nothing, or `null`: it must name a
 * `stdio` server of the plugin's `mcp.json`. lulu only reports such a stanza,
 * and the server then runs unguarded, so the registry refuses it. A server that
 * `mcp.json` does not have is reported with every other `server` field by
 * `nameProblems` (names.mjs), not here.
 */
export function egressProblem(name) {
  const hooksPath = join(root, name, 'dev.lulu', 'hooks.json');
  if (!existsSync(hooksPath)) return null;
  const stanza = readJson(hooksPath).egress_proxy;
  if (stanza === undefined) return null;
  const mcpPath = join(root, name, 'mcp.json');
  const servers = existsSync(mcpPath) ? (readJson(mcpPath).mcpServers ?? {}) : {};
  const server = Object.hasOwn(servers, stanza?.server) ? servers[stanza.server] : undefined;
  if (!server) return null;
  if ((server.type ?? 'stdio') !== 'stdio') {
    return `egress_proxy names the server ${stanza.server}, which is not a stdio server lulu spawns`;
  }
  return null;
}
