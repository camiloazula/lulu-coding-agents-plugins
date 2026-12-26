// `node scripts/pins.mjs`: write `pins.json`, the commit of every release.
//
// lulu installs a name from the commit `pins.json` gives for the version, so a
// moved tag or a new commit on `main` does not change what a user gets. The
// script adds the pins `index.json` lists and the file lacks. It keeps every
// pin already there: a pin is never rewritten, and it stops rather than drop
// one. A pin is a full 40-character commit id, so the repository must use
// SHA-1.
//
// `pinProblems` is what `node scripts/index.mjs --check` holds the file to.
// Both need the full history, not a shallow clone.

import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './lulu.mjs';
import { isMain, readJson } from './plugins.mjs';

export const pinsPath = join(root, 'pins.json');

const COMMIT = /^[0-9a-f]{40}$/;

/** Run git in the repository: its output, or a throw when it exits non-zero. */
export function repositoryGit(...args) {
  return execFileSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** The output of a git call, or `null` when git exits non-zero. */
function ask(git, ...args) {
  try {
    return git(...args);
  } catch {
    return null;
  }
}

const isTable = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The commit `commits` gives `plugin` `version`, or `undefined`. */
export function pinOf(commits, plugin, version) {
  const table = Object.hasOwn(commits, plugin) ? commits[plugin] : undefined;
  return isTable(table) && Object.hasOwn(table, version) ? table[version] : undefined;
}

/** `plugin.json` of `plugin` as it is at `commit`, or `null`. */
function manifestAt(git, commit, plugin) {
  const text = ask(git, 'cat-file', 'blob', `${commit}:${plugin}/plugin.json`);
  try {
    return text === null ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The commit of one release: the one already pinned, else the commit its tag
 * names, else (for the newest version only) the last commit of the plugin's
 * folder, when that commit holds the version and the folder is clean.
 */
export function pinFor({ plugin, version, newest, existing, git }) {
  if (existing) return existing;
  const tag = `refs/tags/${plugin}/v${version}^{commit}`;
  const tagged = ask(git, 'rev-parse', '--verify', '--quiet', tag);
  if (tagged) return tagged;
  if (version !== newest) {
    throw new Error(
      `${plugin} ${version}: no tag and not the newest version; add its commit by hand`,
    );
  }
  const last = git('log', '-1', '--format=%H', '--', plugin);
  const held = last ? manifestAt(git, last, plugin) : null;
  if (held?.name !== plugin || held?.version !== version) {
    throw new Error(
      `${plugin} ${version}: no tag, and the last commit of ${plugin}/ does not hold that version: release it`,
    );
  }
  if (git('status', '--porcelain', '--', plugin) !== '') {
    throw new Error(`${plugin} ${version}: ${plugin}/ has changes that are not committed`);
  }
  return last;
}

/** `pins.json` as text: plugins by name, versions in the index's order. */
export function pinsText(index, commits) {
  const ordered = {};
  for (const plugin of Object.keys(index.plugins).sort()) {
    const pinned = index.plugins[plugin].versions
      .map((version) => [version, pinOf(commits, plugin, version)])
      .filter(([, commit]) => commit !== undefined);
    if (pinned.length > 0) ordered[plugin] = Object.fromEntries(pinned);
  }
  return `${JSON.stringify({ version: 1, commits: ordered }, null, 2)}\n`;
}

/** The pins of the file, empty when there is no file yet. */
export function readPins() {
  return existsSync(pinsPath) ? readJson(pinsPath) : { version: 1, commits: {} };
}

/**
 * The text of a complete `pins.json`: the pins there are, plus one for every
 * version `index.json` lists and they lack.
 */
export function buildPins({
  index = readJson(join(root, 'index.json')),
  pins = readPins(),
  git = repositoryGit,
} = {}) {
  // `pinsText` writes only listed versions, so it would drop these pins.
  const dropped = brokenPins(pins.commits, pins.commits, listedIn(index));
  if (dropped.length > 0) throw new Error(dropped.join('\n'));
  const commits = {};
  for (const [plugin, { versions }] of Object.entries(index.plugins)) {
    commits[plugin] = {};
    for (const version of versions) {
      const existing = pinOf(pins.commits, plugin, version);
      commits[plugin][version] = pinFor({
        plugin,
        version,
        newest: versions[0],
        existing,
        git,
      });
    }
  }
  return pinsText(index, commits);
}

/** The branch whose pins must not change: `origin/main`, else `main`. */
export function baseRef(git) {
  const refs = ['refs/remotes/origin/main', 'refs/heads/main'];
  return refs.find((ref) => ask(git, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`)) ?? null;
}

/** Why one pin is not the release it says it is, or `null`. */
function commitProblem({ plugin, version, commit, newest, git }) {
  const pin = `pins.json: ${plugin} ${version}`;
  if (typeof commit !== 'string' || !COMMIT.test(commit)) {
    return `${pin} is not a full 40-character commit`;
  }
  // The type, not `<id>^{commit}`: a tag object's id would peel to a commit,
  // and lulu checks out exactly the id it is given.
  if (ask(git, 'cat-file', '-t', commit) !== 'commit') {
    return `${pin}: there is no commit ${commit} here (the check needs the full history)`;
  }
  // GitHub serves any commit of a fork network by its id, so a pin must be one
  // of this branch's own.
  if (ask(git, 'merge-base', '--is-ancestor', commit, 'HEAD') === null) {
    return `${pin}: the commit ${commit} is not an ancestor of HEAD`;
  }
  const manifest = manifestAt(git, commit, plugin);
  if (manifest?.name !== plugin || manifest?.version !== version) {
    return `${pin}: plugin.json at ${commit} does not say ${plugin} ${version}`;
  }
  // Tree ids, not `git diff`: a diff can be told to leave submodules out.
  const folder = (rev) => ask(git, 'rev-parse', '--verify', '--quiet', `${rev}:${plugin}`);
  if (version === newest && folder(commit) !== folder('HEAD')) {
    return `${plugin} changed since ${version} was pinned: release a new version`;
  }
  return null;
}

/** The listed versions of a plugin of `index`, `undefined` for any other. */
const listedIn = (index) => (plugin) =>
  Object.hasOwn(index.plugins, plugin) ? index.plugins[plugin].versions : undefined;

/**
 * How `commits` breaks the pins of `before`: a release that is no longer listed,
 * has lost its commit or has another one. `versionsOf` gives a plugin's listed
 * versions, or `undefined` once it left the registry, which takes its pins with
 * it.
 */
export function brokenPins(before, commits, versionsOf) {
  const problems = [];
  for (const [plugin, table] of Object.entries(before)) {
    const listed = versionsOf(plugin);
    if (listed === undefined) continue;
    for (const [version, commit] of Object.entries(table)) {
      const now = pinOf(commits, plugin, version);
      if (!listed.includes(version)) {
        problems.push(
          `${plugin} ${version} is pinned and no longer listed: ` +
            'a release is never removed, so keep its CHANGELOG.md heading',
        );
      } else if (now === undefined) {
        problems.push(
          `pins.json drops the commit of ${plugin} ${version}: a pin is never rewritten`,
        );
      } else if (now !== commit) {
        problems.push(
          `pins.json changes the commit of ${plugin} ${version}: a pin is never rewritten`,
        );
      }
    }
  }
  return problems;
}

/** How `commits` breaks the pins of the `base` branch (`brokenPins`). */
export function rewrittenPins(commits, versionsOf, git, base = baseRef(git)) {
  if (base === null) {
    return ['there is no origin/main or main to compare pins.json with'];
  }
  // A base from before `pins.json` has no pin to keep.
  if (ask(git, 'ls-tree', '--name-only', base, '--', 'pins.json') === '') return [];
  let before;
  try {
    before = JSON.parse(git('cat-file', 'blob', `${base}:pins.json`)).commits;
  } catch {
    before = undefined;
  }
  if (!isTable(before)) return [`pins.json of ${base} cannot be read`];
  return brokenPins(before, commits, versionsOf);
}

/** What is wrong with `pins` for the releases `index` lists. */
export function pinProblems({ index, pins, git, base = baseRef(git) }) {
  if (pins?.version !== 1 || !isTable(pins.commits)) {
    return ['pins.json is not version 1 with a `commits` table'];
  }
  const problems = [];
  for (const [plugin, { versions }] of Object.entries(index.plugins)) {
    for (const version of versions) {
      if (pinOf(pins.commits, plugin, version) === undefined) {
        problems.push(
          `pins.json has no commit for ${plugin} ${version}: run \`moon run registry:pin\``,
        );
      }
    }
  }
  for (const [plugin, table] of Object.entries(pins.commits)) {
    if (!isTable(table)) {
      problems.push(`pins.json: ${plugin} is not a table of versions`);
      continue;
    }
    const listed = Object.hasOwn(index.plugins, plugin) ? index.plugins[plugin].versions : [];
    for (const [version, commit] of Object.entries(table)) {
      if (!listed.includes(version)) {
        problems.push(`pins.json pins ${plugin} ${version}, which index.json does not list`);
        continue;
      }
      const problem = commitProblem({ plugin, version, commit, newest: listed[0], git });
      if (problem) problems.push(problem);
    }
  }
  problems.push(...rewrittenPins(pins.commits, listedIn(index), git, base));
  return problems;
}

/**
 * The problems of the checked-in `pins.json` in this repository. lulu reads the
 * file more strictly than `JSON.parse` (no link, no repeated key, `1` and not
 * `1.0`, at most 4 MiB), so it must be a regular file that holds exactly the
 * text these scripts write.
 */
export function treePinProblems(index, { path = pinsPath, git = repositoryGit } = {}) {
  let text;
  let pins;
  try {
    if (!lstatSync(path).isFile()) return ['pins.json is not a regular file'];
    text = readFileSync(path, 'utf8');
    pins = JSON.parse(text);
  } catch (error) {
    if (error.code === 'ENOENT') return ['pins.json is missing: run `moon run registry:pin`'];
    return [`pins.json cannot be read: ${error.message}`];
  }
  const problems = pinProblems({ index, pins, git });
  if (isTable(pins?.commits) && text !== pinsText(index, pins.commits)) {
    problems.push(
      'pins.json is not the text the scripts write, so lulu may refuse it: ' +
        'run `moon run registry:pin`, which rewrites it',
    );
  }
  return problems;
}

if (isMain(import.meta.url)) {
  try {
    writeFileSync(pinsPath, buildPins());
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
