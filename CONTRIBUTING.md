# Contributing

This repository is the official plugin registry of lulu. The rules it holds are
in [GUIDELINES.md](GUIDELINES.md).

## Set up

```sh
proto use          # installs the pinned node and moon (see .prototools)
```

You also need `git` and a Rust toolchain (`cargo`): the checks build the lulu
pinned in `LULU_REV` once, into `.cache/lulu`. Set `LULU_BIN` to a lulu you
already built to skip that.

Clone with the full history. The registry check reads it, and fails in a shallow
clone.

## Change a plugin

1. Branch from `main`. `main` changes only through pull requests.
2. Change the plugin's folder. A plugin is a complete Agent Plugins 1.0.0 folder
   with its own `README.md`, `CHANGELOG.md` and `moon.yml`.
3. Run `moon run <plugin>:check`. It copies the plugin into a throwaway lulu
   home and runs `lulu plugin add`, which runs the check: both schemas,
   `plugin/describe` against `hooks.json`, a fixture for every declared hook.
4. Release the new version: a change to a plugin's files is a release, its
   README included. See [Versions and releases](#versions-and-releases). The
   release rebuilds `index.json` and pins the version in `pins.json`.
5. Run `moon ci`. It must be green. `moon run registry:check` also holds the
   plugin to GUIDELINES 12 and 13: its main MCP server is named like the plugin,
   and no tool name repeats the vendor.
6. Open a pull request. It needs `moon ci` green, `lulu plugin check` passing
   for every plugin it touches, and one owner's review ([CODEOWNERS](CODEOWNERS)).
   Merge it with a merge commit, never a squash or a rebase.

## Add a plugin

Make the folder (`lulu plugin new <name>` starts one that conforms), add a line
for it in `.moon/workspace.yml`, give it a `moon.yml` with `build`, `test` and
`check` tasks in its own language (a plugin with no code needs only `check`;
copy `lulu-chrome/moon.yml`), and add its maintainers to `CODEOWNERS`. A new
plugin folder is approved by the owner of the root. Commit it, then release its
first version (below), which pins it.

## A plugin with its own server

A web search plugin brings its own small MCP server instead of wrapping a
vendor's. The server is **one file, `server/main.mjs`, with no dependency**.
lulu copies a plugin folder as it is and runs no install or build step, so there
is no `package.json`, no `node_modules` and no build. Write plain `.mjs` that
uses only Node's built-ins (Node 20 is the minimum: the shared library says so on
stderr and exits on an older one), and run it with `"command": "node"` and
`"args": ["${PLUGIN_ROOT}/server/main.mjs"]` in `mcp.json`. Name the server like
the plugin (`lulu-exa`). A lulu with short server names then calls its tool
`mcp__lulu-exa__search`; an older lulu uses a longer name, and the plugin still
works. The `LULU_REV` pin may be older than that lulu.

- `main.mjs` holds only the vendor's part: the request, the answer, the key. The
  rest (the MCP conversation, the short text, the proxy tunnel) is
  `shared/search-server/lib.mjs`.
- A plugin cannot import from another folder, so each one carries a copy of the
  shared file at `server/lib.mjs`. Edit only the shared file, then run
  `moon run registry:sync`. `moon run registry:check` fails when a copy differs.
- The tool is always `search` with `query` and `max_results`. The answer is
  short text, not the vendor's raw JSON.
- Tests use the built-in runner (`node --test`) and never touch the network:
  fixtures for the vendor's answers, a fake search for the stdio loop, a fake
  proxy for the tunnel. Check the vendor's current API reference before you write
  the request. `moon run <plugin>:test` runs them, and `moon run registry:test`
  runs the shared library's.

## Versions and releases

`plugin.json` `version` is the plugin's one version, SemVer. A hook crate or
package carries the same number, and `moon run registry:check` asserts it.

- Bumping the vendor server in `mcp.json`, or changing what a hook does: minor.
- Changing which hooks or matchers a plugin declares: major.
- Skill or docs wording: patch.

Every change to a file in a plugin's folder is a release: `moon run
registry:check` fails when a folder differs from the commit pinned for its
newest version.

Write the new `## <version>` heading in the plugin's `CHANGELOG.md`, set the
same version in any hook package (`package.json`, `Cargo.toml`,
`pyproject.toml`), commit, then run
`moon run registry:release -- <plugin> <version>` on a branch. It bumps
`plugin.json`, runs `check`, rebuilds the index and commits, pins that commit in
`pins.json` in a second commit, then tags the first `<plugin>/v<version>`.

The new version must be the changelog's first heading and newer than every pinned
one. The script also refuses to go on when a released version has lost its
heading: a release is never removed. It ends with the pin check of `moon run
registry:check`. When you changed two plugins, release each one: the first run
reports the second and exits non-zero until it is released too. When the script
stops partway, it says how to go on.

lulu installs the pinned commit, not the tag. So merge the pull request with a
merge commit, never a squash or a rebase: both replace the pinned commit with
another. For the same reason, bring the branch up to date by merging `main`, not
by rebasing. Then push the tag. If the plugin must change after the release and
before the merge, drop the release's commits and its tag, and release again.

### A release that was squash or rebase merged

`main` then holds copies of the release's commits, and not the pinned one, so
`moon run registry:check` fails there: the pinned commit is not an ancestor of
`HEAD`, or is not there at all in a fresh clone. Do not change `pins.json`. Open
a second pull request from the original release branch into `main`, and merge it
with a merge commit: that brings the pinned commit onto `main`, and the check
passes again. If the branch was deleted, restore it from the merged pull request.

### Adding a missing pin

`moon run registry:pin` adds a pin that `pins.json` lacks: the tag's commit, or
for the newest version the last commit of the plugin's folder. It never changes
a pin. A pin is a full 40-character commit id, so the repository must use SHA-1.
