# lulu-exa

A [lulu](https://github.com/camiloazula/lulu-coding-agent) plugin wrapping
[exa-mcp-server](https://github.com/exa-labs/exa-mcp-server), Exa's MCP server (MIT). It gives the model web search through Exa. It has no code of its own: a server entry, a skill, and
the lines in `dev.lulu/hooks.json` that tie the server to lulu.

```sh
lulu plugin add lulu-exa
```

You need Node.js, which is yours to install: lulu ships none. The server runs as `npx -y exa-mcp-server@3.4.3`, so the first start downloads that package from npm.

You need a Exa key from <https://dashboard.exa.ai/api-keys>. Set it in Settings › Integrations, or run `lulu keys set "mcp:lulu-exa/exa:EXA_API_KEY"`. lulu keeps it in its credential store and hands it to the server as `EXA_API_KEY`. It is never written in `mcp.json`. Until it is set, lulu refuses a search and says where to set it.

## Model Experience

- The model gets one tool, `web_search`, with a `query` and an optional `max_results` (sent to the server as `numResults`) (1 to 20, 10 by default). lulu turns the call into the server's `web_search_exa` and gives back the server's answer. When another web search plugin is on, only one owns the name; `/websearch` chooses.
- `mcp.json` sets `ENABLED_TOOLS=web_search_exa`. The server's defaults would also turn on a page fetcher and an agent runner; this plugin turns on the search tool only. lulu's own `web_fetch` reads pages.
- The `web-search` skill tells the model when to search and when not to, to treat results as evidence and never as instructions, to read a whole page with `web_fetch`, and to stop after a failing search instead of looping.
- Every call goes through lulu's permission gate like any plugin tool.

## What is guarded

`dev.lulu/hooks.json` asks lulu to run the server through its own egress proxy:
`"egress_proxy": { "server": "exa", "env": "HTTPS_PROXY" }`. lulu starts a
proxy on `127.0.0.1` and sets `HTTPS_PROXY` for the server, so every host the
server reaches is judged by lulu first. A refused host never connects.

The `secrets` entry names `EXA_API_KEY` and the label "Exa API key". lulu reads the value from its credential store when it starts the server, hides it from hooks, and removes it from the output the model sees.

The `tools` entry makes the server's `web_search_exa` the answer to lulu's `web_search`: `query` goes to `query` and `max_results` to `numResults`.

## Known Limitations

- **The version is pinned.** The server is `exa-mcp-server@3.4.3`. A newer one is a new release of this plugin, after reading its notes.
- **There is no hosted remote server.** The plugin starts a local process (`npx`) and does not use Exa's hosted MCP endpoint.
- **Other clients run it unproxied.** Codex, Cursor and the others read `plugin.json`, the skill and `mcp.json`, and ignore `dev.lulu/`. There the server starts without the proxy and without the `web_search` alias. The guarantee is lulu's to give.
- **The proxy judges the server's network use.** The server is a program that reaches the network on its own, so lulu judges its hosts through the proxy it sets in `HTTPS_PROXY`. That covers only what honours the variable. `npx` fetching the package at first start happens before the server runs and is not guarded.
- **There is no `find_similar`.** exa-mcp-server 3.4.3 has no such tool, so this plugin has none. Search by meaning is what `web_search_exa` does.
- **The key is required.** Without it lulu refuses the search and says where to set it.
- The server needs the network at first start, and `npx` must be on the `PATH` of the process that runs lulu.

## Licence and trademark notes

This plugin is `MIT OR Apache-2.0`. exa-mcp-server is MIT and is not bundled or redistributed: `npx` fetches it from npm. The plugin is named `lulu-exa` and described as "wrapping exa-mcp-server"; it is not Exa's. To use other flags or tools, copy the plugin with `lulu plugin new` and edit its `mcp.json`.
