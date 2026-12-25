// `node scripts/check.mjs <plugin>`: ask the pinned lulu to accept a plugin.
//
// `lulu plugin add` of a folder copies it into a home of its own and runs the
// check: the two schemas, `plugin/describe` against `hooks.json`, a fixture
// for every declared hook. The home is a fresh temporary folder, so the check
// never reads or changes the developer's own `~/.lulu`.
//
// A newer lulu asks before it installs. Nobody is there to answer, so the
// flags that answer are passed to a lulu whose help names them.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { luluBinary, root } from './lulu.mjs';
import { isMain } from './plugins.mjs';

/** The flags of `plugin add` that agree to an install, of those `help` names. */
export function flagsFor(help) {
  return ['--yes', '--allow-outside-sandbox'].filter((flag) =>
    new RegExp(`(?<![\\w-])${flag}(?![\\w-])`).test(help),
  );
}

/** Check `plugin`; the exit status is lulu's. */
export function check(name) {
  const home = mkdtempSync(join(tmpdir(), 'lulu-plugin-check-'));
  try {
    const lulu = luluBinary();
    const add = ['--home', home, 'plugin', 'add'];
    const help = spawnSync(lulu, [...add, '--help'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const result = spawnSync(lulu, [...add, ...flagsFor(help.stdout ?? ''), `./${name}`], {
      cwd: root,
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    return result.status ?? 1;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

// Run as `node scripts/check.mjs <plugin>`; release.mjs only imports `check`.
if (isMain(import.meta.url)) {
  const plugin = process.argv[2];
  if (!plugin || !/^[a-z0-9][a-z0-9.-]*$/.test(plugin)) {
    console.error('usage: node scripts/check.mjs <plugin>');
    process.exit(2);
  }
  process.exit(check(plugin));
}
