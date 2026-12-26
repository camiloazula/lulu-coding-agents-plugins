// `node scripts/release.mjs <plugin> <version>`: bump, check, commit, pin, tag.
//
// Run it as `moon run registry:release -- <plugin> <version>` on a clean
// branch. The plugin's `CHANGELOG.md` must already have a `## <version>`
// heading above every other: the notes are the author's, and so is the version
// of any hook package (`index.mjs` asserts it equals `plugin.json`'s). It sets
// `plugin.json`'s version, runs the plugin's `check`, rebuilds `index.json` and
// commits both. A second commit pins that commit in `pins.json` (`pins.mjs`),
// and then the first is tagged `<plugin>/v<version>`. It never pushes: `main`
// changes only through a pull request. When the version is already the plugin's
// and untagged (a first release), it only checks, pins and tags.
//
// Before writing anything it refuses a version that is pinned (a pin is never
// rewritten) or not newer than every pinned one, and a pin whose changelog
// heading went. It ends with the registry's pin check, and exits non-zero when
// that fails. When it stops partway, it says how to go on.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check } from './check.mjs';
import { build } from './index.mjs';
import { root } from './lulu.mjs';
import {
  brokenPins,
  pinOf,
  pinsPath,
  pinsText,
  readPins,
  repositoryGit,
  rewrittenPins,
  treePinProblems,
} from './pins.mjs';
import { pluginNames, releasedVersions } from './plugins.mjs';

const [plugin, version] = process.argv.slice(2);
const fail = (message) => {
  console.error(message);
  process.exit(1);
};
if (!plugin || !/^\d+\.\d+\.\d+$/.test(version ?? '')) {
  console.error('usage: node scripts/release.mjs <plugin> <x.y.z>');
  process.exit(2);
}
if (!pluginNames().includes(plugin)) fail(`${plugin} is not a plugin of this repository`);

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

/** Put `paths` back as HEAD has them; what is left to say if that fails too. */
function restore(...paths) {
  const args = ['restore', '--source=HEAD', '--staged', '--worktree', '--', ...paths];
  try {
    git(...args);
    return '';
  } catch {
    return `\nFirst put the files back: git ${args.join(' ')}`;
  }
}

/** Whether the `x.y.z` version `a` is greater than `b`. */
function isNewer(a, b) {
  const [x, y] = [a, b].map((version) => version.split('.').map(Number));
  const at = x.findIndex((part, i) => part !== y[i]);
  return at !== -1 && x[at] > y[at];
}

const tag = `${plugin}/v${version}`;
const tagCommand = (commit) => `git tag -a ${tag} ${commit} -m '${plugin} ${version}'`;

// Every refusal comes before the first write.
if (git('status', '--porcelain') !== '') fail('the working tree is not clean');
if (git('tag', '--list', tag) !== '') fail(`${tag} already exists`);
const headings = releasedVersions(plugin);
if (!headings.includes(version)) {
  fail(`${plugin}/CHANGELOG.md has no "## ${version}" heading: write the notes first`);
}
const pins = readPins();
const pinned = pinOf(pins.commits, plugin, version);
if (pinned !== undefined) {
  fail(
    `${plugin} ${version} is already pinned in pins.json: release a new version\n` +
      `(if a release stopped before its tag, make it: ${tagCommand(pinned)})`,
  );
}
if (headings[0] !== version) {
  fail(
    `${version} is not the first heading of ${plugin}/CHANGELOG.md (${headings[0]} is): ` +
      'a release is the newest version',
  );
}
const newer = Object.keys(pins.commits[plugin] ?? {}).find((old) => !isNewer(version, old));
if (newer !== undefined) {
  fail(`${plugin} ${newer} is already pinned: a release must be newer than ${newer}`);
}
const listed = (name) => (pluginNames().includes(name) ? releasedVersions(name) : undefined);
const broken = new Set([
  ...brokenPins(pins.commits, pins.commits, listed),
  ...rewrittenPins(pins.commits, listed, repositoryGit),
]);
if (broken.size > 0) fail([...broken].join('\n'));

const start = git('rev-parse', 'HEAD');
const manifestFile = `${plugin}/plugin.json`;
let text;
try {
  const manifestPath = join(root, manifestFile);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  manifest.version = version;
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (check(plugin) !== 0) throw new Error(`lulu plugin check failed for ${plugin}`);
  const built = build();
  if (built.problems.length > 0) throw new Error(built.problems.join('\n'));
  text = built.text;
  writeFileSync(join(root, 'index.json'), text);

  git('add', manifestFile, 'index.json');
  if (git('diff', '--cached', '--name-only') !== '') {
    git('commit', '--quiet', '-m', `${plugin} ${version}`);
  }
} catch (error) {
  const left = restore(manifestFile, 'index.json');
  fail(`${error.message}\nnothing was committed; fix it and run the release again${left}`);
}

// The release commit cannot name itself, so its pin is a commit of its own.
const commit = git('rev-parse', 'HEAD');
const index = JSON.parse(text);
try {
  pins.commits[plugin] = { ...pins.commits[plugin], [version]: commit };
  writeFileSync(pinsPath, pinsText(index, pins.commits));
  git('add', 'pins.json');
  git('commit', '--quiet', '-m', `Pin ${plugin} ${version}`);
} catch (error) {
  const left = restore('pins.json');
  fail(
    `${error.message}\n${plugin} ${version} is not pinned or tagged; the release is commit ` +
      `${commit}. Keep it, fix the cause and run the same command again, which pins and ` +
      `tags it: moon run registry:release -- ${plugin} ${version}${left}`,
  );
}

// Last, so that a run that stops earlier leaves no tag in the way of the next.
try {
  git('tag', '-a', tag, commit, '-m', `${plugin} ${version}`);
} catch (error) {
  fail(
    `${error.message}\n${plugin} ${version} is committed and pinned, but not tagged. Fix the ` +
      `cause, then run: ${tagCommand(commit)}\nand check: moon run registry:check`,
  );
}

const problems = treePinProblems(index);
if (problems.length > 0) {
  fail(
    `${problems.join('\n')}\n${plugin} ${version} is committed, pinned and tagged, but the pin ` +
      'check fails (above). Do not open the pull request until `moon run registry:check` ' +
      'passes; another plugin that changed needs a release of its own. To drop what this run ' +
      `made instead: git tag -d ${tag} && git reset --keep ${start}`,
  );
}
console.log(
  `pinned ${commit} and tagged it ${tag}. Open a pull request from this branch and merge it ` +
    `with a merge commit, not a squash, so the tag stays on main; then push the tag: ` +
    `git push origin ${tag}\n` +
    'The pin, not the tag, is what lulu installs; ' +
    'a squash or rebase merge loses the pinned commit.',
);
