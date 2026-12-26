# lulu-coding-agents-plugins

The official plugin registry for [lulu](https://github.com/camiloazula/lulu-coding-agent).
Each folder at the root is one plugin, an
[Agent Plugins 1.0.0](https://agent-plugins.org/specification) folder:
`plugin.json`, and optionally `skills/`, `mcp.json` and `dev.lulu/` (lulu's
hooks). The plugins are written in whatever language fits them. A hook is any
program that reads one JSON-RPC line and writes one.

## Install a plugin

```sh
lulu plugin search browser
lulu plugin add lulu-chrome
```

lulu ships this repository as its default source. A bare name is looked up in
[`index.json`](index.json), the release's commit is read from
[`pins.json`](pins.json), that commit is fetched with your own git, and the
plugin's folder is installed and checked. Installs are pinned by commit: a
moved tag or a newer `main` does not change what you get.
`lulu plugin add lulu-chrome@0.3.0` installs an older release the same way. An
address you type (`'<url>#lulu-chrome@v0.3.0'`) is fetched by its git tag, not
by the pin. A lulu from before `pins.json` takes a bare name from `main`.

An official plugin is trusted no more than any other: lulu pins it by content
hash and asks about a project plugin before it loads. Official is a promise
that someone reviewed it.

## The plugins

| Plugin | What it is |
|---|---|
| [`lulu-chrome`](lulu-chrome/) | Browse the web in your Chrome browser, wrapping chrome-devtools-mcp |
| [`lulu-playwright`](lulu-playwright/) | Browse the web in a Playwright browser, wrapping the Playwright MCP server |
| [`lulu-tavily`](lulu-tavily/) | Search the web with Tavily, through its own small server |
| [`lulu-exa`](lulu-exa/) | Search the web with Exa, through its own small server |
| [`lulu-brave`](lulu-brave/) | Search the web with Brave Search, through its own small server |

## How the repository works

- `index.json` is generated from the folders (`moon run registry:index`) and
  checked in. lulu reads it for `plugin add` and `plugin search`.
- `pins.json` gives each listed version its commit. A release writes it.
- `.prototools` pins the toolchains (`proto use` installs them). `moon` runs
  the tasks. `LULU_REV` pins the lulu whose `lulu plugin check` accepts a
  plugin.
- `moon ci` runs `check` for the plugins a pull request touches and for the
  index.

Start with [CONTRIBUTING.md](CONTRIBUTING.md) to add or change a plugin.
[GUIDELINES.md](GUIDELINES.md) holds this repository's rules.

## Licence

Licensed under either of [MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE), at
your option.
