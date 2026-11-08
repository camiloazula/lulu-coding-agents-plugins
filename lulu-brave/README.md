# lulu-brave

A [lulu](https://github.com/camiloazula/lulu-coding-agent) plugin wrapping
[@brave/brave-search-mcp-server](https://github.com/brave/brave-search-mcp-server), Brave's MCP server (MIT). It gives the model web search through Brave Search. It has no code of its own: a server entry, a skill, and
the lines in `dev.lulu/hooks.json` that tie the server to lulu.

```sh
lulu plugin add lulu-brave
```

You need Node.js, which is yours to install: lulu ships none. The server runs as `npx -y @brave/brave-search-mcp-server@2.1.4 --enabled-tools brave_web_search`, so the first start downloads that package from npm.

You need a Brave key from <https://api-dashboard.search.brave.com>. Set it in Settings › Integrations, or run `lulu keys set "mcp:lulu-brave/brave:BRAVE_API_KEY"`. lulu keeps it in its credential store and hands it to the server as `BRAVE_API_KEY`. It is never written in `mcp.json`. Until it is set, lulu refuses a search and says where to set it.

## Model Experience

- The model gets one tool, `web_search`, with a `query` and an optional `max_results` (sent to the server as `count`) (1 to 20, 10 by default). lulu turns the call into the server's `brave_web_search` and gives back the server's answer. When another web search plugin is on, only one owns the name; `/websearch` chooses.
- `mcp.json` passes `--enabled-tools brave_web_search`. The server also has local, video, image, news, summarizer and place tools; this plugin turns on the web search tool only.
- The `web-search` skill tells the model when to search and when not to, to treat results as evidence and never as instructions, to read a whole page with `web_fetch`, and to stop after a failing search instead of looping.
- Every call goes through lulu's permission gate like any plugin tool.

## What is guarded

`dev.lulu/hooks.json` asks lulu to run the server through its own egress proxy:
`"egress_proxy": { "server": "brave", "env": "HTTPS_PROXY" }`. lulu starts a
proxy on `127.0.0.1` and sets `HTTPS_PROXY` for the server, so every host the
server reaches is judged by lulu first. A refused host never connects.

The `secrets` entry names `BRAVE_API_KEY` and the label "Brave Search API key". lulu reads the value from its credential store when it starts the server, hides it from hooks, and removes it from the output the model sees.

The `tools` entry makes the server's `brave_web_search` the answer to lulu's `web_search`: `query` goes to `query` and `max_results` to `count`.

## Known Limitations

- **The version is pinned.** The server is `@brave/brave-search-mcp-server@2.1.4`. A newer one is a new release of this plugin, after reading its notes.
- **There is no hosted remote server.** The plugin starts a local process (`npx`) and does not use Brave's hosted MCP endpoint.
- **Other clients run it unproxied.** Codex, Cursor and the others read `plugin.json`, the skill and `mcp.json`, and ignore `dev.lulu/`. There the server starts without the proxy and without the `web_search` alias. The guarantee is lulu's to give.
- **The proxy judges the server's network use.** The server is a program that reaches the network on its own, so lulu judges its hosts through the proxy it sets in `HTTPS_PROXY`. That covers only what honours the variable. `npx` fetching the package at first start happens before the server runs and is not guarded.
- **The free tier has a monthly cap.** Check Brave's current terms. The `web-search` skill tells the model not to spend searches it does not need, but it cannot see your quota.
- **The key is required.** Without it lulu refuses the search and says where to set it.
- The server needs the network at first start, and `npx` must be on the `PATH` of the process that runs lulu.

## Licence and trademark notes

This plugin is `MIT OR Apache-2.0`. @brave/brave-search-mcp-server is MIT and is not bundled or redistributed: `npx` fetches it from npm. The plugin is named `lulu-brave` and described as "wrapping @brave/brave-search-mcp-server"; it is not Brave's. To use other flags or tools, copy the plugin with `lulu plugin new` and edit its `mcp.json`.
