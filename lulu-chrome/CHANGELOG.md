# Changelog

## 0.4.0

- The MCP server is named `lulu-chrome`, the plugin's name, so a lulu with short server names calls its tools `mcp__lulu-chrome__<tool>`. The egress proxy and `outside_sandbox` in `hooks.json` name the same server.

## 0.3.0

- The `chrome` server runs outside lulu's OS sandbox (`outside_sandbox`):
  Chrome runs its own sandbox, and macOS cannot start one inside another.
  Every other guard stays, lulu's egress proxy first. Needs lulu with plugin
  sandboxing (camiloazula/lulu-coding-agent#781).

## 0.2.0

- Chrome sends no WebRTC UDP around lulu's proxy
  (`--force-webrtc-ip-handling-policy=disable_non_proxied_udp`).
- The README says how lulu's permission gate treats each call, mode by mode.

## 0.1.0

- First release: `chrome-devtools-mcp` 1.12.0 as the `chrome` server, the
  `browsing` skill, and lulu's egress proxy for every page the browser opens.
