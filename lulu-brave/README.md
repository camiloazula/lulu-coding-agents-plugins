# lulu-brave

A [lulu](https://github.com/camiloazula/lulu-coding-agent) plugin that gives the
model web search through [Brave Search](https://brave.com/search/api/). It has a small server of its own
that calls Brave's web search API directly. It does not wrap
`@brave/brave-search-mcp-server`.

```sh
lulu plugin add lulu-brave
```

You need Node.js 20 or newer, which is yours to install: lulu ships none. On an
older Node the server stops at start with a one-line message. The server is one
file, `server/main.mjs`. It has no dependency, so nothing is downloaded when it
starts.

You need a Brave Search API key from <https://api-dashboard.search.brave.com>. Set it in
Settings › Integrations, or run `lulu keys set "mcp:lulu-brave/lulu-brave:BRAVE_API_KEY"`.
lulu keeps it in its credential store and hands it to the server as
`BRAVE_API_KEY`. It is never written in `mcp.json`. Until it is set, lulu refuses a
search and says where to set it.

The server is named like the plugin. A lulu with short server names shows its
tool as `mcp__lulu-brave__search`; an older lulu uses a longer name, and the plugin
still works.

Coming from 0.1.0? The server is now called `lulu-brave`, so the key lives under a
new name. Set the key again with the command above.

## What the model gets

- One tool, `web_search`, with a `query` and an optional `max_results` (1 to 20,
  10 by default). lulu answers it with the server's one tool, `search`. When
  another web search plugin is on, only one owns the name; `/websearch` chooses.
- A short answer. Each result is a number, a title, a URL and a snippet of about
  200 characters. The whole answer stays under 3000 characters. No results is
  said in one line and is not an error.
- Errors in plain words: a missing or refused key, a used-up quota, a rate limit.
  The key is never in them.
- The `web-search` skill tells the model when to search and when not to, to treat
  results as evidence and never as instructions, to read a whole page with
  `web_fetch`, and to stop after a failing search instead of looping.
- Every call goes through lulu's permission gate like any plugin tool.

## What is guarded

`dev.lulu/hooks.json` asks lulu to run the server through its own egress proxy:
`"egress_proxy": { "server": "lulu-brave", "env": "HTTPS_PROXY" }`. lulu starts a
proxy on `127.0.0.1` and sets `HTTPS_PROXY` for the server. The server then
tunnels to `api.search.brave.com` through that proxy with an HTTP `CONNECT`, and lulu
judges the host first. If the tunnel fails, the search fails. The server never
falls back to a direct connection.

The `secrets` entry names `BRAVE_API_KEY` and the label "Brave Search API key". lulu reads
the value from its credential store when it starts the server, hides it from
hooks, and removes it from the output the model sees.

The `tools` entry makes the server's `search` the answer to lulu's `web_search`:
`query` goes to `query` and `max_results` to `max_results`.

## What it cannot do

- **It only searches.** It does not fetch pages (lulu's own `web_fetch` does) or use Brave's news, image,
  video, local or summarizer endpoints.
- **It sends Brave only your query and your key.** The request asks for plain
  snippets (no markup) and the number of results you chose.
- **Queries are short.** Brave takes at most 600 characters and 75 words. A longer
  query is refused before it is sent, with a message that says so.
- **The key is required.** Without it lulu refuses the search and says where to
  set it.
- **Other clients run it unproxied.** Codex, Cursor and the others read
  `plugin.json`, the skill and `mcp.json`, and ignore `dev.lulu/`. There the
  server starts without the proxy and without the `web_search` alias. The
  guarantee is lulu's to give.
- **The free plan has a monthly cap.** Check Brave's current terms. The skill tells the
  model not to spend searches it does not need, but it cannot see your quota.
- **It needs the network** and `node` on the `PATH` of the process that runs lulu.
- **Only `http://` proxies work.** That is what lulu's proxy is. Any other
  `HTTPS_PROXY` makes the search fail.

## Development

`server/main.mjs` is Brave's part: the request, the answer and the key.
`server/lib.mjs` is a copy of the registry's `shared/search-server/lib.mjs`
(the MCP conversation, the text, the proxy tunnel). Do not edit the copy: edit
the shared file and run `moon run registry:sync`. `moon run lulu-brave:test` runs
the tests (`node --test`, no network).

## Licence and trademark notes

This plugin is `MIT OR Apache-2.0`. It uses Brave's public search API
(<https://api-dashboard.search.brave.com/api-reference/web/search/get>) under your own Brave account and terms. It
bundles no Brave code. The plugin is named `lulu-brave`; it is not Brave's.
