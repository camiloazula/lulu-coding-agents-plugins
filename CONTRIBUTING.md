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

## Change a plugin

1. Branch from `main`. `main` changes only through pull requests.
2. Change the plugin's folder. A plugin is a complete Agent Plugins 1.0.0 folder
   with its own `README.md`, `CHANGELOG.md` and `moon.yml`.
3. Run `moon run <plugin>:check`. It copies the plugin into a throwaway lulu
   home and runs `lulu plugin add`, which runs the check: both schemas,
   `plugin/describe` against `hooks.json`, a fixture for every declared hook.
4. Run `moon run registry:index` and commit the new `index.json`. `moon run
   registry:check` also holds the plugin to GUIDELINES 12 and 13: its main MCP
   server is named like the plugin, and no tool name repeats the vendor.
5. Run `moon ci`. It must be green.
6. Open a pull request. It needs `moon ci` green, `lulu plugin check` passing
   for every plugin it touches, and one owner's review ([CODEOWNERS](CODEOWNERS)).

## Add a plugin

Make the folder (`lulu plugin new <name>` starts one that conforms), add a line
for it in `.moon/workspace.yml`, give it a `moon.yml` with `build`, `test` and
`check` tasks in its own language (a plugin with no code needs only `check`;
copy `lulu-chrome/moon.yml`), and add its maintainers to `CODEOWNERS`. A new
plugin folder is approved by the owner of the root.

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

Write the new `## <version>` heading in the plugin's `CHANGELOG.md`, set the
same version in any hook package (`package.json`, `Cargo.toml`,
`pyproject.toml`), commit, then run
`moon run registry:release -- <plugin> <version>` on a branch. It bumps
`plugin.json`, runs `check`, rebuilds the index, commits and tags
`<plugin>/v<version>`. Merge the pull request with a merge commit, not a squash,
so the tag stays on `main`, then push the tag.
