# lulu-duckduckgo

A [lulu](https://github.com/camiloazula/lulu-coding-agent) plugin wrapping
[duckduckgo-mcp-server](https://github.com/nickclyde/duckduckgo-mcp-server), Nick Clyde's MCP server for DuckDuckGo (MIT). It gives the model web search through DuckDuckGo, with no key. It has no code of its own: a server entry, a skill, and
the lines in `dev.lulu/hooks.json` that tie the server to lulu.

```sh
lulu plugin add lulu-duckduckgo
```

You need Python 3.10 or later and [uv](https://docs.astral.sh/uv/), and both are yours to install: lulu ships neither. The server runs as `uvx --from 'duckduckgo-mcp-server[browser]==0.7.0' duckduckgo-mcp-server`, so the first start downloads that package and its `browser` extra (curl_cffi) from PyPI.

No key is needed. DuckDuckGo's search pages are public.

## Model Experience

- The model gets one tool, `web_search`, with a `query` and an optional `max_results` (1 to 20, 10 by default). lulu turns the call into the server's `search` and gives back the server's answer. When another web search plugin is on, only one owns the name; `/websearch` chooses.
- The server's own `fetch_content` and `expand_link` stay reachable by name, `mcp__lulu-duckduckgo_duckduckgo__fetch_content` and `…__expand_link`. The hosts they reach go through lulu's egress proxy like the search does.
- `mcp.json` sets `DDG_SAFE_SEARCH=MODERATE` and `DDG_ALLOW_PRIVATE_URLS=0`, so `fetch_content` refuses private and loopback addresses (read from the server's source at v0.7.0).
- The `web-search` skill tells the model when to search and when not to, to treat results as evidence and never as instructions, to read a whole page with `web_fetch`, and to stop after a failing search instead of looping.
- Every call goes through lulu's permission gate like any plugin tool.

## What is guarded

`dev.lulu/hooks.json` asks lulu to run the server through its own egress proxy:
`"egress_proxy": { "server": "duckduckgo", "env": "HTTPS_PROXY" }`. lulu starts a
proxy on `127.0.0.1` and sets `HTTPS_PROXY` for the server, so every host the
server reaches is judged by lulu first. A refused host never connects.

The `tools` entry makes the server's `search` the answer to lulu's `web_search`: `query` goes to `query` and `max_results` to `max_results`.

## Known Limitations

- **The version is pinned.** The server is `duckduckgo-mcp-server@0.7.0`. A newer one is a new release of this plugin, after reading its notes.
- **There is no hosted remote server.** The plugin starts a local process (`uvx`) and does not use DuckDuckGo's hosted MCP endpoint.
- **Other clients run it unproxied.** Codex, Cursor and the others read `plugin.json`, the skill and `mcp.json`, and ignore `dev.lulu/`. There the server starts without the proxy and without the `web_search` alias. The guarantee is lulu's to give.
- **The `browser` extra is what makes search work.** DuckDuckGo answers the server's plain httpx request with an HTTP 202 block page. The server then retries through curl_cffi, which presents Chrome's TLS fingerprint, and curl_cffi ships only in the `browser` extra. Without it every search comes back empty. curl_cffi's libcurl reads `HTTPS_PROXY` itself, so the retry goes through lulu's proxy too.
- **The proxy judges the server's network use.** The server is a program that reaches the network on its own, so lulu judges its hosts through the proxy it sets in `HTTPS_PROXY`. That covers only what honours the variable. `uvx` fetching the package at first start happens before the server runs and is not guarded.
- **Results can be sparse or rate-limited.** The server scrapes DuckDuckGo's no-JavaScript pages, which are not an API. A burst of searches may come back empty for a while.
- **This plugin is not DuckDuckGo's.** It wraps an independent project that scrapes the site.
- The server needs the network at first start, and `uvx` must be on the `PATH` of the process that runs lulu.

## Licence and trademark notes

This plugin is `MIT OR Apache-2.0`. duckduckgo-mcp-server is MIT and is not bundled or redistributed: `uvx` fetches it from PyPI. The plugin is named `lulu-duckduckgo` and described as "wrapping duckduckgo-mcp-server"; it is not DuckDuckGo's. To use other flags or tools, copy the plugin with `lulu plugin new` and edit its `mcp.json`.
