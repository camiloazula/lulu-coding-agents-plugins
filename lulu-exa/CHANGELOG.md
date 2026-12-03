# Changelog

## 0.2.0

- The plugin has its own server now: one dependency-free Node file
  (`server/main.mjs`) that calls Exa's search API. It replaces
  `exa-mcp-server` 3.4.3. Nothing is downloaded when the server starts.
- The server needs Node.js 20 or newer. On an older Node it stops at start with
  one line on stderr.
- The server is called `lulu-exa` (it was `exa`) and has one tool, `search`,
  with `query` and `max_results`. lulu's `web_search` is answered by it.
- Answers are short: a numbered list with a title, a URL and a snippet of about
  200 characters, under 3000 characters in all.
- The tunnel to Exa goes through lulu's egress proxy (`HTTPS_PROXY`). If it
  fails, the search fails; there is no direct connection.
- **Set your key again.** The key's account is now
  `mcp:lulu-exa/lulu-exa:EXA_API_KEY` (it was `mcp:lulu-exa/exa:EXA_API_KEY`).
  Use Settings › Integrations or `lulu keys set`.

## 0.1.0

- First release: `exa-mcp-server` 3.4.3 as the `exa` server, the
  `web-search` skill, and lulu's `web_search` tool answered by the server's
  `web_search_exa`.
