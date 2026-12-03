# Changelog

## 0.2.0

- The plugin has its own server now: one dependency-free Node file
  (`server/main.mjs`) that calls Brave's web search API. It replaces
  `@brave/brave-search-mcp-server` 2.1.4. Nothing is downloaded when the server
  starts.
- The server needs Node.js 20 or newer. On an older Node it stops at start with
  one line on stderr.
- The server is called `lulu-brave` (it was `brave`) and has one tool, `search`,
  with `query` and `max_results`. lulu's `web_search` is answered by it.
- **Set your key again.** The key's account is now
  `mcp:lulu-brave/lulu-brave:BRAVE_API_KEY` (it was
  `mcp:lulu-brave/brave:BRAVE_API_KEY`). Use Settings › Integrations or
  `lulu keys set`.
- Answers are short: a numbered list with a title, a URL and a snippet of about
  200 characters, under 3000 characters in all.
- The tunnel to Brave goes through lulu's egress proxy (`HTTPS_PROXY`). If it
  fails, the search fails; there is no direct connection.

## 0.1.0

- First release: `@brave/brave-search-mcp-server` 2.1.4 as the `brave` server, the
  `web-search` skill, and lulu's `web_search` tool answered by the server's
  `brave_web_search`.
