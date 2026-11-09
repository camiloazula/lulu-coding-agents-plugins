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
[`index.json`](index.json), the repository is cloned with your own git
credentials, and the plugin's folder is installed and checked. The repository
is private for now, so you need access to it. `lulu plugin add
'<url>#lulu-chrome@v0.1.0'` installs one release (the git tag
`lulu-chrome/v0.1.0`).

An official plugin is trusted no more than any other: lulu pins it by content
hash and asks about a project plugin before it loads. Official is a promise
that someone reviewed it.

## The plugins

| Plugin | What it is |
|---|---|
| [`lulu-chrome`](lulu-chrome/) | Browse the web in your Chrome browser, wrapping chrome-devtools-mcp |
| [`lulu-playwright`](lulu-playwright/) | Browse the web in a Playwright browser, wrapping the Playwright MCP server |
| [`lulu-tavily`](lulu-tavily/) | Search the web with Tavily, wrapping tavily-mcp |
| [`lulu-exa`](lulu-exa/) | Search the web with Exa, wrapping exa-mcp-server |
| [`lulu-brave`](lulu-brave/) | Search the web with Brave Search, wrapping the Brave MCP server |
| [`lulu-duckduckgo`](lulu-duckduckgo/) | Search the web with DuckDuckGo, no key, wrapping duckduckgo-mcp-server |

## How the repository works

- `index.json` is generated from the folders (`moon run registry:index`) and
  checked in. lulu reads it for `plugin add` and `plugin search`.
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
