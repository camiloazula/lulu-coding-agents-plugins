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
8. **Camilo owns what decides safety.** The root (toolchain, index, scripts),
   new plugin folders and every `dev.lulu/hooks.json` (what a plugin may
   intercept or proxy) are owned by `@camiloazula`.
9. **Official is a review promise.** Being here gives a plugin no extra power in
   lulu and no implicit permission.
10. **Docs are for humans.** Plain words, short sentences. Each plugin has a
    `README.md` with what it does, what it cannot do, and its licence notes.
11. **`index.json` is generated.** Never edit it by hand: `moon run
    registry:index`.
