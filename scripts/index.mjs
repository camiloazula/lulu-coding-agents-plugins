// `node scripts/index.mjs [--check]`: rebuild `index.json` from the folders.
//
// The index is the file `lulu plugin add <name>` and `lulu plugin search` read
// (lulu's `capability_plugins::registry`, which refuses a field it does not
// know). `--check` rebuilds it in memory, compares it to the checked-in file
// and also asserts what the folders must satisfy (every hook package carries
// the plugin's version; an `egress_proxy` names a stdio server; names follow
// lulu's short-name rules; every search server's `lib.mjs` equals the shared
// source) and that `pins.json` gives every listed version its commit
// (`pins.mjs`), then exits 1 on any difference. CI runs `--check`; a person
// runs it without.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './lulu.mjs';
import {
  egressProblem,
  hookLanguage,
  hookPoints,
  isMain,
  packageVersions,
  pluginNames,
  readJson,
  releasedVersions,
} from './plugins.mjs';
import { pluginNameProblems } from './names.mjs';
import { treePinProblems } from './pins.mjs';
import { syncProblems } from './search-server.mjs';

const indexPath = join(root, 'index.json');

/** The index as a string, and the problems the folders have. */
export function build() {
  const plugins = {};
  const problems = [];
  const workspace = readFileSync(join(root, '.moon', 'workspace.yml'), 'utf8');
  for (const name of pluginNames()) {
    const manifest = readJson(join(root, name, 'plugin.json'));
    if (manifest.name !== name) {
      problems.push(`${name}: plugin.json names it ${manifest.name}`);
    }
    if (!new RegExp(`^\\s+${name.replaceAll('.', '\\.')}:`, 'm').test(workspace)) {
      problems.push(`${name}: not a project in .moon/workspace.yml`);
    }
    if (!existsSync(join(root, name, 'moon.yml'))) {
      problems.push(`${name}: no moon.yml`);
    }
    const versions = releasedVersions(name);
    if (!versions.includes(manifest.version)) {
      problems.push(
        `${name}: plugin.json is ${manifest.version}, which CHANGELOG.md has no heading for`,
      );
    }
    for (const { file, version } of packageVersions(name)) {
      if (version !== manifest.version) {
        problems.push(`${file} is version ${version}, and plugin.json is ${manifest.version}`);
      }
    }
    const egress = egressProblem(name);
    if (egress) problems.push(`${name}: ${egress}`);
    problems.push(...pluginNameProblems(name));
    const entry = { description: manifest.description ?? '', versions };
    const hooks = hookPoints(name);
    if (hooks.length > 0) entry.hooks = hooks;
    const language = hookLanguage(name);
    if (language) entry.language = language;
    plugins[name] = entry;
  }
  problems.push(...syncProblems());
  return { text: `${JSON.stringify({ version: 1, plugins }, null, 2)}\n`, problems };
}

if (isMain(import.meta.url)) {
  const { text, problems } = build();
  if (process.argv.includes('--check')) {
    const current = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '';
    if (current !== text) problems.push('index.json is stale: run `moon run registry:index`');
    // Not in `build()`: a release builds the index before its pin exists.
    problems.push(...treePinProblems(JSON.parse(text)));
    for (const problem of problems) console.error(problem);
    process.exit(problems.length === 0 ? 0 : 1);
  }
  writeFileSync(indexPath, text);
  for (const problem of problems) console.error(problem);
  process.exit(problems.length === 0 ? 0 : 1);
}
