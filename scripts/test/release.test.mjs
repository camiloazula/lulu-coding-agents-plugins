// Tests for scripts/release.mjs: it runs, with a lulu that accepts everything,
// in a throwaway repository that holds copies of these scripts and one plugin.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { root } from '../lulu.mjs';

/**
 * A repository with `lulu-acme` 0.1.0, pinned on `main` unless `first` says it
 * was never released. Removed when the test `t` ends.
 */
function registry(t, { first = false } = {}) {
  const outer = mkdtempSync(join(tmpdir(), 'release-test-'));
  t.after(() => rmSync(outer, { recursive: true, force: true }));
  const dir = join(outer, 'registry');
  const lulu = join(outer, 'lulu');
  writeFileSync(lulu, '#!/bin/sh\nexit 0\n');
  chmodSync(lulu, 0o755);
  const env = {
    ...process.env,
    LULU_BIN: lulu,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 't',
    GIT_AUTHOR_EMAIL: 't@example.com',
    GIT_COMMITTER_NAME: 't',
    GIT_COMMITTER_EMAIL: 't@example.com',
  };
  const run = (command, ...args) =>
    execFileSync(command, args, {
      cwd: dir,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const repo = {
    dir,
    git: (...args) => run('git', ...args),
    node: (...args) => run(process.execPath, ...args),
    read: (path) => readFileSync(join(dir, path), 'utf8'),
    write(path, text) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    },
    commit(message) {
      repo.git('add', '--all');
      repo.git('commit', '--quiet', '-m', message);
    },
    /** A new changelog heading above the others, committed. */
    notes(version, plugin = 'lulu-acme') {
      const path = `${plugin}/CHANGELOG.md`;
      repo.write(path, `## ${version}\n\n${repo.read(path)}`);
      repo.commit(`notes for ${version}`);
    },
    release: (version, plugin = 'lulu-acme') =>
      spawnSync(process.execPath, ['scripts/release.mjs', plugin, version], {
        cwd: dir,
        env,
        encoding: 'utf8',
      }),
    /** A hook that fails each commit whose message matches `pattern`. */
    refuseCommits(pattern) {
      const hook = join(dir, '.git', 'hooks', 'commit-msg');
      writeFileSync(hook, `#!/bin/sh\n! grep -q '${pattern}' "$1"\n`);
      chmodSync(hook, 0o755);
    },
    allowCommits: () => rmSync(join(dir, '.git', 'hooks', 'commit-msg')),
  };

  mkdirSync(dir);
  for (const path of ['scripts', 'shared/search-server/lib.mjs', '.gitignore']) {
    cpSync(join(root, path), join(dir, path), { recursive: true });
  }
  repo.git('init', '--quiet', '-b', 'main');
  repo.write('.moon/workspace.yml', 'projects:\n');
  const add = (plugin) => {
    const manifest = { name: plugin, version: '0.1.0' };
    repo.write('.moon/workspace.yml', `${repo.read('.moon/workspace.yml')}  ${plugin}: '${plugin}'\n`);
    repo.write(`${plugin}/plugin.json`, `${JSON.stringify(manifest, null, 2)}\n`);
    repo.write(`${plugin}/moon.yml`, 'tasks: {}\n');
    repo.write(`${plugin}/CHANGELOG.md`, '## 0.1.0\n');
  };
  add('lulu-acme');
  if (!first) add('lulu-other');
  repo.node('scripts/index.mjs');
  repo.write('pins.json', '{\n  "version": 1,\n  "commits": {}\n}\n');
  repo.commit('plugins 0.1.0');
  if (!first) {
    repo.node('scripts/pins.mjs');
    repo.commit('pins');
  }
  repo.git('checkout', '--quiet', '-b', 'work');
  return repo;
}

const head = (repo) => repo.git('rev-parse', 'HEAD');
const pinsOf = (repo) => JSON.parse(repo.read('pins.json')).commits['lulu-acme'];
const subjects = (repo, count) => repo.git('log', `-${count}`, '--format=%s').split('\n');
const passed = (result) => assert.equal(result.status, 0, result.stderr);
const failed = (result, pattern) => {
  assert.notEqual(result.status, 0, result.stdout);
  assert.match(result.stderr, pattern);
};

/** The release `version` is complete: pinned, tagged on its commit, clean. */
function complete(repo, version, commit) {
  assert.equal(pinsOf(repo)[version], commit);
  assert.equal(repo.git('rev-parse', `lulu-acme/v${version}^{commit}`), commit);
  assert.equal(repo.git('status', '--porcelain'), '');
  repo.node('scripts/index.mjs', '--check');
}

/** `release` is refused with `pattern`, and nothing was written or made. */
function refused(repo, version, pattern) {
  const before = head(repo);
  failed(repo.release(version), pattern);
  assert.equal(head(repo), before);
  assert.equal(repo.git('status', '--porcelain'), '');
  assert.equal(repo.git('tag', '--list'), '');
}

test('a release is committed, pinned and tagged, with moon’s cache there', (t) => {
  const repo = registry(t);
  repo.notes('0.2.0');
  repo.write('.moon/cache/states.json', '{}');
  passed(repo.release('0.2.0'));
  assert.deepEqual(subjects(repo, 2), ['Pin lulu-acme 0.2.0', 'lulu-acme 0.2.0']);
  complete(repo, '0.2.0', repo.git('rev-parse', 'HEAD~1'));
});

test('a first release pins and tags the commit there is', (t) => {
  const repo = registry(t, { first: true });
  const commit = head(repo);
  passed(repo.release('0.1.0'));
  assert.equal(repo.git('rev-parse', 'HEAD~1'), commit);
  complete(repo, '0.1.0', commit);
});

test('a version older than a pinned one is refused before anything is written', (t) => {
  const repo = registry(t);
  repo.write('lulu-acme/CHANGELOG.md', '## 0.1.0\n\n## 0.0.9\n');
  repo.commit('notes below');
  refused(repo, '0.0.9', /0\.0\.9 is not the first heading/);
  repo.write('lulu-acme/CHANGELOG.md', '## 0.0.9\n\n## 0.1.0\n');
  repo.commit('notes above');
  refused(repo, '0.0.9', /must be newer than 0\.1\.0/);
});

test('a dropped changelog heading is refused before anything is written', (t) => {
  const repo = registry(t);
  repo.write('lulu-acme/CHANGELOG.md', '## 0.2.0\n');
  repo.commit('notes that replace 0.1.0');
  refused(repo, '0.2.0', /lulu-acme 0\.1\.0 is pinned and no longer listed/);
});

test('a release commit that fails leaves nothing behind', (t) => {
  const repo = registry(t);
  repo.notes('0.2.0');
  repo.refuseCommits('^lulu-acme');
  refused(repo, '0.2.0', /nothing was committed/);
  repo.allowCommits();
  passed(repo.release('0.2.0'));
});

test('a pin commit that fails leaves no tag, and the same command goes on', (t) => {
  const repo = registry(t);
  repo.notes('0.2.0');
  repo.refuseCommits('^Pin ');
  const result = repo.release('0.2.0');
  const commit = head(repo);
  failed(result, /not pinned or tagged[\s\S]*moon run registry:release -- lulu-acme 0\.2\.0/);
  assert.ok(result.stderr.includes(commit), result.stderr);
  assert.equal(repo.git('tag', '--list'), '');
  assert.equal(repo.git('status', '--porcelain'), '');

  repo.allowCommits();
  passed(repo.release('0.2.0'));
  complete(repo, '0.2.0', commit);
});

test('a tag that fails says how to make it', (t) => {
  const repo = registry(t);
  repo.notes('0.2.0');
  // A ref named `lulu-acme` leaves no room for `lulu-acme/v0.2.0`.
  repo.git('tag', 'lulu-acme');
  const result = repo.release('0.2.0');
  const commit = repo.git('rev-parse', 'HEAD~1');
  failed(result, /committed and pinned, but not tagged/);
  const command = `git tag -a lulu-acme/v0.2.0 ${commit} -m 'lulu-acme 0.2.0'`;
  assert.ok(result.stderr.includes(command), result.stderr);

  // A second run, too, names the command.
  failed(repo.release('0.2.0'), /already pinned[\s\S]*git tag -a lulu-acme\/v0\.2\.0/);

  repo.git('tag', '-d', 'lulu-acme');
  repo.git('tag', '-a', 'lulu-acme/v0.2.0', commit, '-m', 'lulu-acme 0.2.0');
  complete(repo, '0.2.0', commit);
});

test('a release the pin check rejects exits non-zero, and says what to do', (t) => {
  const repo = registry(t);
  repo.write('lulu-other/README.md', 'changed, not released\n');
  repo.notes('0.2.0');
  failed(
    repo.release('0.2.0'),
    /lulu-other changed since 0\.1\.0 was pinned[\s\S]*git tag -d lulu-acme\/v0\.2\.0/,
  );
  repo.notes('0.2.0', 'lulu-other');
  passed(repo.release('0.2.0', 'lulu-other'));
  repo.node('scripts/index.mjs', '--check');
});

test('after a squash merge, merging the release branch restores the check', (t) => {
  const repo = registry(t);
  repo.notes('0.2.0');
  passed(repo.release('0.2.0'));
  repo.git('checkout', '--quiet', 'main');
  repo.git('merge', '--quiet', '--squash', 'work');
  repo.git('commit', '--quiet', '-m', 'squashed');
  assert.throws(() => repo.node('scripts/index.mjs', '--check'), /not an ancestor of HEAD/);
  repo.git('merge', '--quiet', '--no-ff', '-m', 'merge the release branch', 'work');
  repo.node('scripts/index.mjs', '--check');
});
