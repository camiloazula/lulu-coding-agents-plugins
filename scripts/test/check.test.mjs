// Tests for the flags scripts/check.mjs passes to `lulu plugin add`.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flagsFor } from '../check.mjs';

const help = (...options) =>
  ['Usage: lulu plugin add [OPTIONS] <SOURCE>', '', 'Options:', ...options].join('\n');

test('a lulu that asks nothing gets no new flag', () => {
  assert.deepEqual(flagsFor(help('      --project', '      --force')), []);
  assert.deepEqual(flagsFor(''), []);
});

test('each flag is passed only when the help names it', () => {
  const yes = '  -y, --yes';
  const outside = '      --allow-outside-sandbox';
  assert.deepEqual(flagsFor(help(yes, outside)), ['--yes', '--allow-outside-sandbox']);
  assert.deepEqual(flagsFor(help(yes)), ['--yes']);
  assert.deepEqual(flagsFor(help(outside)), ['--allow-outside-sandbox']);
});

test('a longer flag is not the flag', () => {
  assert.deepEqual(flagsFor(help('      --yes-to-all', '      --no--yes')), []);
});
