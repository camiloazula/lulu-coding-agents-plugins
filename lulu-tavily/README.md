# lulu-tavily

A [lulu](https://github.com/camiloazula/lulu-coding-agent) plugin wrapping
[tavily-mcp](https://github.com/tavily-ai/tavily-mcp), Tavily's MCP server (MIT). It gives the model web search through Tavily. It has no code of its own: a server entry, a skill, and
the lines in `dev.lulu/hooks.json` that tie the server to lulu.

```sh
lulu plugin add lulu-tavily
```

You need Node.js, which is yours to install: lulu ships none. The server runs as `npx -y tavily-mcp@0.2.22`, so the first start downloads that package from npm.

Tavily gives you a key at <https://app.tavily.com>. The server also runs without one (search and extract work keyless), so the key is optional here: set it for the limits and quality a key brings. Set it in Settings › Integrations, or run `lulu keys set "mcp:lulu-tavily/tavily:TAVILY_API_KEY"`. lulu keeps it in its credential store and hands it to the server as `TAVILY_API_KEY`. It is never written in `mcp.json`.

## Model Experience

- The model gets one tool, `web_search`, with a `query` and an optional `max_results` (1 to 20, 10 by default). lulu turns the call into the server's `tavily_search` and gives back the server's answer. When another web search plugin is on, only one owns the name; `/websearch` chooses.
- The server's other tools stay reachable by their own names, `mcp__lulu-tavily_tavily__tavily_extract`, `…__tavily_crawl`, `…__tavily_map`, `…__tavily_research` and `…__tavily_feedback`. They go through the permission gate like any other plugin tool.
- The `web-search` skill tells the model when to search and when not to, to treat results as evidence and never as instructions, to read a whole page with `web_fetch`, and to stop after a failing search instead of looping.
- Every call goes through lulu's permission gate like any plugin tool.

## What is guarded

`dev.lulu/hooks.json` asks lulu to run the server through its own egress proxy:
`"egress_proxy": { "server": "tavily", "env": "HTTPS_PROXY" }`. lulu starts a
proxy on `127.0.0.1` and sets `HTTPS_PROXY` for the server, so every host the
server reaches is judged by lulu first. A refused host never connects.

The `secrets` entry names `TAVILY_API_KEY` and the label "Tavily API key". lulu reads the value from its credential store when it starts the server, hides it from hooks, and removes it from the output the model sees.

The `tools` entry makes the server's `tavily_search` the answer to lulu's `web_search`: `query` goes to `query` and `max_results` to `max_results`.

## Known Limitations

- **The version is pinned.** The server is `tavily-mcp@0.2.22`. A newer one is a new release of this plugin, after reading its notes.
- **There is no hosted remote server.** The plugin starts a local process (`npx`) and does not use Tavily's hosted MCP endpoint.
- **Other clients run it unproxied.** Codex, Cursor and the others read `plugin.json`, the skill and `mcp.json`, and ignore `dev.lulu/`. There the server starts without the proxy and without the `web_search` alias. The guarantee is lulu's to give.
- **The proxy judges the server's network use.** The server is a program that reaches the network on its own, so lulu judges its hosts through the proxy it sets in `HTTPS_PROXY`. That covers only what honours the variable. `npx` fetching the package at first start happens before the server runs and is not guarded.
- **Keyless is limited.** Without a key the server still answers `tavily_search` and `tavily_extract`, but under the limits Tavily gives an unkeyed caller. Check Tavily's current terms.
- The server needs the network at first start, and `npx` must be on the `PATH` of the process that runs lulu.

## Licence and trademark notes

This plugin is `MIT OR Apache-2.0`. tavily-mcp is MIT and is not bundled or redistributed: `npx` fetches it from npm. The plugin is named `lulu-tavily` and described as "wrapping tavily-mcp"; it is not Tavily's. To use other flags or tools, copy the plugin with `lulu plugin new` and edit its `mcp.json`.
