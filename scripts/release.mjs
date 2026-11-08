// `node scripts/release.mjs <plugin> <version>`: bump, check, commit, tag.
//
// Run it as `moon run registry:release -- <plugin> <version>` on a clean
// branch. The plugin's `CHANGELOG.md` must already have a `## <version>`
// heading: the notes are the author's, and so is the version of any hook
// package (`index.mjs` asserts it equals `plugin.json`'s). It sets
// `plugin.json`'s version, runs the plugin's `check`, rebuilds `index.json`,
// commits both and tags the commit `<plugin>/v<version>`. It never pushes:
// `main` changes only through a pull request. When the version is already the
// plugin's and untagged (a first release), it only checks and tags.

import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { check } from './check.mjs';
import { build } from './index.mjs';
import { root } from './lulu.mjs';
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
const tag = `${plugin}/v${version}`;
if (git('status', '--porcelain') !== '') fail('the working tree is not clean');
if (git('tag', '--list', tag) !== '') fail(`${tag} already exists`);
if (!releasedVersions(plugin).includes(version)) {
  fail(`${plugin}/CHANGELOG.md has no "## ${version}" heading: write the notes first`);
}

const manifestPath = join(root, plugin, 'plugin.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
manifest.version = version;
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

if (check(plugin) !== 0) {
  git('checkout', '--', manifestPath);
  fail(`lulu plugin check failed for ${plugin}; nothing was committed`);
}
const { text, problems } = build();
if (problems.length > 0) {
  git('checkout', '--', manifestPath);
  fail(problems.join('\n'));
}
writeFileSync(join(root, 'index.json'), text);

git('add', manifestPath, join(root, 'index.json'));
if (git('diff', '--cached', '--name-only') !== '') {
  git('commit', '--quiet', '-m', `${plugin} ${version}`);
}
git('tag', '-a', tag, '-m', `${plugin} ${version}`);
console.log(
  `tagged ${tag}. Open a pull request from this branch and merge it with a merge commit, ` +
    `not a squash, so the tag stays on main; then push the tag: git push origin ${tag}`,
);
