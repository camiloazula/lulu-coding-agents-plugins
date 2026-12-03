// `node scripts/search-server.mjs [--write]`: keep each search plugin's copy of
// the shared server library equal to its source.
//
// `shared/search-server/lib.mjs` is the one source. lulu copies a plugin folder
// as it is and a plugin cannot import across plugins, so every plugin that has
// its own server carries an identical copy at `<plugin>/server/lib.mjs`. With no
// flag the script lists the copies that differ or are missing and exits 1.
// `--write` overwrites them from the source. `index.mjs --check` (that is,
// `moon run registry:check`) runs the same comparison.

import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './lulu.mjs';
import { isMain, pluginNames } from './plugins.mjs';

export const SOURCE = join(root, 'shared', 'search-server', 'lib.mjs');

/** The plugins whose server imports the shared library. */
export function serverPlugins() {
  return pluginNames().filter((name) => {
    const main = join(root, name, 'server', 'main.mjs');
    return existsSync(main) && /from\s+['"]\.\/lib\.mjs['"]/.test(readFileSync(main, 'utf8'));
  });
}

/** What is wrong with the copies: one line per plugin whose copy is not the source. */
export function syncProblems() {
  const source = readFileSync(SOURCE, 'utf8');
  const problems = [];
  for (const name of serverPlugins()) {
    const copy = join(root, name, 'server', 'lib.mjs');
    if (!existsSync(copy)) {
      problems.push(`${name}/server/lib.mjs is missing: run \`moon run registry:sync\``);
    } else if (readFileSync(copy, 'utf8') !== source) {
      problems.push(
        `${name}/server/lib.mjs differs from shared/search-server/lib.mjs: run \`moon run registry:sync\``,
      );
    }
  }
  return problems;
}

if (isMain(import.meta.url)) {
  if (process.argv.includes('--write')) {
    for (const name of serverPlugins()) {
      copyFileSync(SOURCE, join(root, name, 'server', 'lib.mjs'));
      console.log(`${name}/server/lib.mjs written`);
    }
  } else {
    const problems = syncProblems();
    for (const problem of problems) console.error(problem);
    process.exit(problems.length === 0 ? 0 : 1);
  }
}
