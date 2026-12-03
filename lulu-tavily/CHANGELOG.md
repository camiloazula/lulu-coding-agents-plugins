# Changelog

## 0.2.0

- The plugin has its own server now: one dependency-free Node file
  (`server/main.mjs`) that calls Tavily's search API. It replaces `tavily-mcp`
  0.2.22. Nothing is downloaded when the server starts.
- The server needs Node.js 20 or newer. On an older Node it stops at start with
  one line on stderr.
- The server is called `lulu-tavily` (it was `tavily`) and has one tool,
  `search`, with `query` and `max_results`. lulu's `web_search` is answered by it.
  It searches and does nothing else: the old server's `tavily_extract`,
  `tavily_crawl`, `tavily_map`, `tavily_research` and `tavily_feedback` are gone.
- **A Tavily key is required now.** Tavily's search API refuses a request with no
  key (status 401). The old server's keyless mode is gone, and the key is no
  longer optional in lulu.
- **Set your key again.** The key's account is now
  `mcp:lulu-tavily/lulu-tavily:TAVILY_API_KEY` (it was
  `mcp:lulu-tavily/tavily:TAVILY_API_KEY`). Use Settings › Integrations or
  `lulu keys set`.
- Answers are short: a numbered list with a title, a URL and a snippet of about
  200 characters, under 3000 characters in all.
- The tunnel to Tavily goes through lulu's egress proxy (`HTTPS_PROXY`). If it
  fails, the search fails; there is no direct connection.

## 0.1.0

- First release: `tavily-mcp` 0.2.22 as the `tavily` server, the
  `web-search` skill, and lulu's `web_search` tool answered by the server's
  `tavily_search`.
