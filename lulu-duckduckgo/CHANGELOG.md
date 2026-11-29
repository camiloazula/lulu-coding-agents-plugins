# Changelog

## 0.2.0

- The server starts with its `browser` extra (`duckduckgo-mcp-server[browser]==0.7.0`).
  DuckDuckGo blocks the server's httpx requests with an HTTP 202, and the
  server's fallback, curl_cffi with Chrome's TLS fingerprint, ships only in
  that extra; without it every search came back empty. The fallback reads
  `HTTPS_PROXY`, so lulu's egress proxy still judges every host.

## 0.1.0

- First release: `duckduckgo-mcp-server` 0.7.0 as the `duckduckgo` server, the
  `web-search` skill, and lulu's `web_search` tool answered by the server's
  `search`.
