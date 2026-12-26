// Tests for the release commits (scripts/pins.mjs): each rule fails on a pin
// broken on purpose, and the real tree passes. git is a fake here, except for a
// submodule and the checked-in file.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { root } from '../lulu.mjs';
import { buildPins, pinFor, pinProblems, pinsText, treePinProblems } from '../pins.mjs';
import { readJson } from '../plugins.mjs';

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const OTHER = 'c'.repeat(40);
const BASE = 'refs/remotes/origin/main';

const index = { version: 1, plugins: { 'lulu-acme': { versions: ['0.2.0', '0.1.0'] } } };
const pins = (versions = { '0.2.0': NEW, '0.1.0': OLD }) => ({
  version: 1,
  commits: { 'lulu-acme': versions },
});

/**
 * A git that knows two releases of `lulu-acme`, both on the branch, untagged,
 * with a base that has no `pins.json`. A test changes what it needs.
 */
function fakeGit(change = {}) {
  const repository = {
    commits: { [OLD]: '0.1.0', [NEW]: '0.2.0' },
    types: {},
    ancestors: [OLD, NEW],
    tags: {},
    last: NEW,
    status: '',
    differs: [],
    refs: [BASE],
    base: null,
    ...change,
  };
  const exit = () => {
    throw new Error('git exited 1');
  };
  return (command, ...args) => {
    const final = args.at(-1);
    if (command === 'rev-parse' && final.endsWith(':lulu-acme')) {
      const commit = final.split(':')[0];
      return repository.differs.includes(commit) ? 'another tree' : 'the tree at HEAD';
    }
    if (command === 'rev-parse') {
      const ref = final.replace('^{commit}', '');
      if (repository.refs.includes(ref)) return OTHER;
      return repository.tags[ref] ?? exit();
    }
    if (command === 'log') return repository.last;
    if (command === 'status') return repository.status;
    if (command === 'merge-base') {
      return repository.ancestors.includes(args.at(-2)) ? '' : exit();
    }
    if (command === 'ls-tree') return repository.base === null ? '' : 'pins.json';
    if (command === 'cat-file' && args[0] === '-t') {
      return repository.types[final] ?? (repository.commits[final] ? 'commit' : exit());
    }
    if (command === 'cat-file') {
      if (final === `${BASE}:pins.json`) return repository.base;
      const version = repository.commits[final.split(':')[0]];
      return version ? JSON.stringify({ name: 'lulu-acme', version }) : exit();
    }
    throw new Error(`unexpected git ${command}`);
  };
}

const problems = (change, file = pins(), listed = index) =>
  pinProblems({ index: listed, pins: file, git: fakeGit(change) });

const one = (found, pattern) => {
  assert.equal(found.length, 1, found.join('\n'));
  assert.match(found[0], pattern);
};

const release = { plugin: 'lulu-acme', version: '0.2.0', newest: '0.2.0' };

test('two releases on the branch, each at its commit, have no problem', () => {
  assert.deepEqual(problems(), []);
});

test('every listed version is pinned', () => {
  one(problems({}, pins({ '0.2.0': NEW })), /no commit for lulu-acme 0\.1\.0/);
});

test('nothing unlisted is pinned', () => {
  const file = pins({ '0.2.0': NEW, '0.1.0': OLD, '0.0.9': OLD });
  one(problems({}, file), /pins lulu-acme 0\.0\.9, which index\.json does not list/);
  const stray = pins();
  stray.commits['lulu-gone'] = { '1.0.0': OLD };
  one(problems({}, stray), /pins lulu-gone 1\.0\.0/);
});

test('a pin is a full 40-character commit', () => {
  for (const bad of [OLD.slice(0, 12), 'A'.repeat(40), 'lulu-acme/v0.1.0', [OLD], null]) {
    one(problems({}, pins({ '0.2.0': NEW, '0.1.0': bad })), /0\.1\.0 is not a full 40-character/);
  }
});

test('the file has a version and a table', () => {
  for (const bad of [{}, { version: 2, commits: {} }, { version: 1, commits: [] }, null]) {
    one(problems({}, bad), /not version 1 with a `commits` table/);
  }
  one(problems({}, { version: 1, commits: { 'lulu-acme': NEW } }, { plugins: {} }), /not a table/);
});

test('the commit exists, and is a commit rather than a tag object', () => {
  const file = pins({ '0.2.0': NEW, '0.1.0': OTHER });
  one(problems({}, file), /0\.1\.0: there is no commit c+ here/);
  one(problems({ types: { [OTHER]: 'tag' } }, file), /0\.1\.0: there is no commit c+ here/);
});

test('the commit is an ancestor of HEAD', () => {
  one(problems({ ancestors: [NEW] }), /0\.1\.0: the commit a+ is not an ancestor of HEAD/);
});

test('plugin.json at the commit names that plugin and version', () => {
  const swapped = { commits: { [OLD]: '0.2.0', [NEW]: '0.2.0' } };
  one(problems(swapped), /plugin\.json at a+ does not say lulu-acme 0\.1\.0/);
});

test('the folder at HEAD is the folder at the newest pin', () => {
  one(
    problems({ differs: [NEW] }),
    /^lulu-acme changed since 0\.2\.0 was pinned: release a new version$/,
  );
  // An older release may differ: that is what a new version is.
  assert.deepEqual(problems({ differs: [OLD] }), []);
});

test('a pin of the base branch is never rewritten', () => {
  const same = JSON.stringify(pins({ '0.1.0': OLD }));
  assert.deepEqual(problems({ base: same }), []);
  const moved = JSON.stringify(pins({ '0.1.0': OTHER }));
  one(
    problems({ base: moved }),
    /^pins\.json changes the commit of lulu-acme 0\.1\.0: a pin is never rewritten$/,
  );
  // A plugin that left the registry takes its pins with it.
  const gone = JSON.stringify({ version: 1, commits: { 'lulu-gone': { '1.0.0': OTHER } } });
  assert.deepEqual(problems({ base: gone }), []);
});

test('a pin of the base branch is never dropped while its plugin is listed', () => {
  const base = JSON.stringify(pins());
  const missing = problems({ base }, pins({ '0.2.0': NEW }));
  assert.equal(missing.length, 2, missing.join('\n'));
  assert.match(missing[1], /^pins\.json drops the commit of lulu-acme 0\.1\.0/);

  // The changelog heading went, and `pinsText` dropped the pin with it.
  const shorter = { version: 1, plugins: { 'lulu-acme': { versions: ['0.2.0'] } } };
  one(
    problems({ base }, pins({ '0.2.0': NEW }), shorter),
    /^lulu-acme 0\.1\.0 is pinned and no longer listed: a release is never removed/,
  );

  // The plugin left the registry.
  assert.deepEqual(problems({ base }, { version: 1, commits: {} }, { plugins: {} }), []);
});

test('registry:pin stops rather than drop the pin of an unlisted version', () => {
  const shorter = { version: 1, plugins: { 'lulu-acme': { versions: ['0.2.0'] } } };
  assert.throws(
    () => buildPins({ index: shorter, pins: pins(), git: fakeGit() }),
    /lulu-acme 0\.1\.0 is pinned and no longer listed/,
  );
});

test('the base branch is main without origin/main, and must be there and readable', () => {
  assert.deepEqual(problems({ refs: ['refs/heads/main'] }), []);
  one(problems({ refs: [] }), /no origin\/main or main/);
  one(problems({ base: 'not json' }), /cannot be read/);
});

test('an existing pin is kept', () => {
  const git = () => assert.fail('git is not asked');
  assert.equal(pinFor({ ...release, existing: OTHER, git }), OTHER);
  const text = buildPins({ index, pins: pins({ '0.1.0': OTHER }), git: fakeGit() });
  assert.deepEqual(JSON.parse(text), pins({ '0.2.0': NEW, '0.1.0': OTHER }));
});

test('a tag names the commit, for any version', () => {
  const git = fakeGit({ tags: { 'refs/tags/lulu-acme/v0.1.0': OLD } });
  assert.equal(pinFor({ ...release, version: '0.1.0', git }), OLD);
});

test('the newest version without a tag is the last commit of its folder', () => {
  assert.equal(pinFor({ ...release, git: fakeGit() }), NEW);
  assert.throws(
    () => pinFor({ ...release, version: '0.1.0', git: fakeGit() }),
    /lulu-acme 0\.1\.0: no tag and not the newest version; add its commit by hand/,
  );
  // The folder's last commit still holds the version before.
  assert.throws(() => pinFor({ ...release, git: fakeGit({ last: OLD }) }), /does not hold/);
  assert.throws(
    () => pinFor({ ...release, git: fakeGit({ status: ' M lulu-acme/README.md' }) }),
    /not committed/,
  );
});

test('the file lists plugins by name and versions in the index order', () => {
  const listed = {
    plugins: { b: { versions: ['1.0.0'] }, a: { versions: ['0.10.0', '0.9.0'] } },
  };
  const commits = { b: { '1.0.0': OLD }, a: { '0.9.0': OLD, '0.10.0': NEW } };
  assert.equal(
    pinsText(listed, commits),
    `{
  "version": 1,
  "commits": {
    "a": {
      "0.10.0": "${NEW}",
      "0.9.0": "${OLD}"
    },
    "b": {
      "1.0.0": "${OLD}"
    }
  }
}
`,
  );
});

/** A temporary folder, removed when the test `t` ends. */
function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), 'pins-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a changed submodule is a changed folder, even one a diff leaves out', (t) => {
  const dir = scratch(t);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  const submodule = (commit) =>
    git('update-index', '--add', '--cacheinfo', `160000,${commit},lulu-acme/vendor`);
  const record = () =>
    git('-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'c');

  git('init', '-q', '-b', 'main');
  git('config', 'diff.ignoreSubmodules', 'all');
  mkdirSync(join(dir, 'lulu-acme'));
  const manifest = { name: 'lulu-acme', version: '0.1.0' };
  writeFileSync(join(dir, 'lulu-acme', 'plugin.json'), JSON.stringify(manifest));
  git('add', 'lulu-acme/plugin.json');
  submodule(OLD);
  record();
  const listed = { plugins: { 'lulu-acme': { versions: ['0.1.0'] } } };
  const file = pins({ '0.1.0': git('rev-parse', 'HEAD') });
  assert.deepEqual(pinProblems({ index: listed, pins: file, git }), []);

  submodule(NEW);
  record();
  one(pinProblems({ index: listed, pins: file, git }), /lulu-acme changed since 0\.1\.0/);
});

test('the checked-in file is a regular file with exactly the generated text', (t) => {
  const listed = readJson(join(root, 'index.json'));
  const text = readFileSync(join(root, 'pins.json'), 'utf8');
  const dir = scratch(t);
  const path = join(dir, 'pins.json');
  const found = (written) => {
    writeFileSync(path, written);
    return treePinProblems(listed, { path });
  };
  assert.deepEqual(found(text), []);

  const refused = /not the text the scripts write/;
  one(found(text.replace('"version": 1,', '"version": 1.0,')), refused);
  one(found(text.replace('"commits": {', '"commits": {},\n  "commits": {')), refused);
  one(found(text + ' '.repeat(4 * 1024 * 1024)), refused);
  one(found(text.trimEnd()), refused);

  writeFileSync(join(dir, 'real.json'), text);
  rmSync(path);
  symlinkSync(join(dir, 'real.json'), path);
  one(treePinProblems(listed, { path }), /not a regular file/);
  rmSync(path);
  one(treePinProblems(listed, { path }), /is missing/);
});

test('the real tree passes', () => {
  assert.deepEqual(treePinProblems(readJson(join(root, 'index.json'))), []);
});
