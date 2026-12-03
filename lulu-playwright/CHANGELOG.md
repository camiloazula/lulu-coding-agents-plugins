# Changelog

## 0.3.0

- The MCP server is named `lulu-playwright`, the plugin's name, so a lulu with short server names calls its tools `mcp__lulu-playwright__<tool>`. The egress proxy and `outside_sandbox` in `hooks.json` name the same server.

## 0.2.0

- The `playwright` server runs outside lulu's OS sandbox
  (`outside_sandbox`): Chromium runs its own sandbox, and macOS cannot start
  one inside another. Every other guard stays, lulu's egress proxy first.
  Needs lulu with plugin sandboxing (camiloazula/lulu-coding-agent#781).

## 0.1.0

- First release: `@playwright/mcp` 0.0.84 as the `playwright` server (Chromium),
  the `browsing` skill, and lulu's egress proxy for every page the browser
  opens.
