// `node scripts/check.mjs <plugin>`: ask the pinned lulu to accept a plugin.
//
// `lulu plugin add` of a folder copies it into a home of its own and runs the
// check: the two schemas, `plugin/describe` against `hooks.json`, a fixture
// for every declared hook. The home is a fresh temporary folder, so the check
// never reads or changes the developer's own `~/.lulu`.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { luluBinary, root } from './lulu.mjs';
import { isMain } from './plugins.mjs';

/** Check `plugin`; the exit status is lulu's. */
export function check(name) {
  const home = mkdtempSync(join(tmpdir(), 'lulu-plugin-check-'));
  try {
    const result = spawnSync(
      luluBinary(),
      ['--home', home, 'plugin', 'add', `./${name}`],
      { cwd: root, stdio: 'inherit' },
    );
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
