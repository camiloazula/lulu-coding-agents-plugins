# Guidelines

The rules of this repository. They are not lulu's: lulu's Rust-only rule binds
lulu's code, and a plugin here is written in the language that fits it.

1. **`main` changes only through pull requests.** A pull request needs `moon ci`
   green, `lulu plugin check` passing for every plugin it touches, and one
   owner's review.
2. **The contract is `lulu plugin check`, not the build tool.** A plugin is
   accepted when it passes, whatever its language.
3. **Every plugin is `MIT OR Apache-2.0`.** `plugin.json` says so. A plugin that
   wraps another project says it ("wrapping chrome-devtools-mcp") and never
   names itself after it.
4. **No secret in `mcp.json`.** No key, token or password in `env`, `headers`
   or `args`. A plugin that needs one reads it from the user's environment.
5. **No built binary.** A hook is built from its source by its `moon.yml` tasks.
   `dev.lulu/bin/` is ignored by git.
6. **Pin what you run.** A server started with `npx` or `uvx` names an exact
   version in `args`. Bumping it is a minor release.
7. **A plugin only makes lulu stricter.** It does not ask for more power than it
   needs, and its README says what it cannot do.
8. **Camilo owns what decides safety.** The root (toolchain, index, pins, scripts),
   new plugin folders and every `dev.lulu/hooks.json` (what a plugin may
   intercept or proxy) are owned by `@camiloazula`.
9. **Official is a review promise.** Being here gives a plugin no extra power in
   lulu and no implicit permission.
10. **Docs are for humans.** Plain words, short sentences. Each plugin has a
    `README.md` with what it does, what it cannot do, and its licence notes.
11. **`index.json` is generated.** Never edit it by hand: `moon run
    registry:index`.
12. **A plugin's main MCP server is named like the plugin.** `lulu-exa` has a
    server `lulu-exa`, so lulu names its tools `mcp__lulu-exa__<tool>` with no
    middle part. A server name is ASCII letters, digits, `-` and `_`, starts and
    ends with a letter or digit, holds no `__` and has at most 64 characters. A
    plugin name with a `.` is exempt, because no server name can hold one.
13. **A tool name does not repeat the vendor.** The tool a `web_search` alias
    names is `search`, not `web_search_exa`: the plugin's name already says whose
    it is. Every `server` in `dev.lulu/hooks.json` names a server of `mcp.json`.
14. **`pins.json` is generated, and a pin is never rewritten.** It gives each
    release the commit lulu installs. While a plugin is in the registry, none of
    its releases or pins is removed. `moon run registry:release` or
    `registry:pin` writes it; edit it by hand only to add a commit the script
    cannot find. A change to a plugin's files is a new version.
