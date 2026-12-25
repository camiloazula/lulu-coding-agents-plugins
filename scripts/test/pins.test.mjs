// Tests for the release commits (scripts/pins.mjs): each rule fails on a pin
// broken on purpose, and the real tree passes. git is a fake here, except in
// the last test.

import assert from 'node:assert/strict';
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
    if (command === 'diff') {
      return repository.differs.includes(args.at(-4)) ? exit() : '';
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

test('the real tree passes', () => {
  assert.deepEqual(treePinProblems(readJson(join(root, 'index.json'))), []);
});
