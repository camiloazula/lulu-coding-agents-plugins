// The pinned lulu: the one `lulu plugin check` the registry's tasks run.
//
// The pin is the git revision in `LULU_REV`. This file clones lulu at that
// revision into `.cache/lulu` and builds it once; a changed `LULU_REV` builds
// again. `LULU_BIN` names an already built binary instead (a developer's own
// build) and skips all of this.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LULU_REPOSITORY = 'https://github.com/camiloazula/lulu-coding-agent.git';

const run = (command, args, cwd) =>
  execFileSync(command, args, { cwd, stdio: 'inherit' });

/** The path of the pinned lulu binary, built if it is not there yet. */
export function luluBinary() {
  if (process.env.LULU_BIN) return resolve(process.env.LULU_BIN);
  const rev = readFileSync(join(root, 'LULU_REV'), 'utf8').trim();
  if (!/^[0-9a-f]{40}$/.test(rev)) {
    throw new Error('LULU_REV must hold a full 40-character git revision');
  }
  const source = join(root, '.cache', 'lulu');
  const binary = join(source, 'target', 'release', 'lulu');
  const stamp = join(source, '.built-rev');
  if (existsSync(binary) && existsSync(stamp) && readFileSync(stamp, 'utf8') === rev) {
    return binary;
  }
  if (!existsSync(join(source, '.git'))) {
    run('git', ['init', '--quiet', source]);
    run('git', ['remote', 'add', 'origin', LULU_REPOSITORY], source);
  }
  // The user's own git credentials: lulu's repository is private for now.
  run('git', ['fetch', '--quiet', '--depth', '1', 'origin', rev], source);
  run('git', ['checkout', '--quiet', '--force', rev], source);
  // `--locked`: lulu's own Cargo.lock, never a newer dependency.
  run('cargo', ['build', '--release', '--locked', '-p', 'lulu'], source);
  writeFileSync(stamp, rev);
  return binary;
}
