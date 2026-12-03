# lulu-chrome

A [lulu](https://github.com/camiloazula/lulu-coding-agent) plugin wrapping
[chrome-devtools-mcp](https://github.com/ChromeDevTools/chrome-devtools-mcp),
Google's Chrome DevTools MCP server (Apache-2.0). It lets the model open pages
in your Chrome, read them, click, type, take screenshots, and read the console
and network. It has no code of its own: a server entry, a skill and one line
that asks lulu to guard the browser.

```sh
lulu plugin add lulu-chrome
```

You need Chrome and Node.js, and both are yours to install: lulu ships
neither. chrome-devtools-mcp 1.12.0 asks for Node 20.19 or a later 20.x, 22.12
or a later 22.x, or 23 and newer (its `engines`: `^20.19.0 || ^22.12.0 ||
>=23`). The server runs as `npx -y chrome-devtools-mcp@1.12.0`, so the first
start downloads that package from npm.

## Model Experience

- The model gets the server's tools, named `mcp__lulu-chrome__<tool>`:
  `navigate_page`, `take_snapshot`, `click`, `fill`, `take_screenshot`,
  `list_console_messages`, `list_network_requests` and the rest.
- Those names need a lulu with short server names. An older lulu calls them
  `mcp__lulu-chrome_lulu-chrome__<tool>`, and the plugin still works.
- The `browsing` skill tells it when to browse and when not to, to read a page
  (a snapshot or its text) before it acts, to prefer text to a screenshot, never
  to type a credential or a payment detail, and to stop at a login page and say
  so.
- A screenshot comes back as a file path. The model passes it to
  `describe_image`.
- Every call goes through lulu's permission gate as a call that can change
  things, since lulu believes no read-only hint a plugin's server gives. In
  the `manual` mode each call asks you. In `auto`, the default, lulu's
  classifier decides first and may let a call run without asking, and in
  `bypass` every call runs. An answer of "allow for this session" stops the
  asking for that tool.
- A host lulu refuses is never reached. The model sees a refusal with the host
  and the reason, and the skill tells it not to try another route.

## What is guarded

`dev.lulu/hooks.json` asks lulu to run Chrome through lulu's own egress proxy:
`"egress_proxy": { "server": "lulu-chrome", "arg": "--proxy-server={proxy}" }`. lulu
starts a proxy on `127.0.0.1`, and Chrome's `--proxy-server` points at it. Every
host Chrome reaches, whether by `navigate_page`, a redirect, a clicked link, a
frame or a meta refresh, is judged by lulu first. A refused host never
connects. `mcp.json` also passes `--proxy-bypass-list=<-loopback>`, which turns
off Chrome's built-in habit of skipping any proxy for `localhost`, `127.0.0.0/8`,
`0.0.0.0` and link-local addresses (`169.254.0.0/16`, where cloud metadata
services live). Without it, those addresses would never reach the proxy.

The same file declares the server `outside_sandbox`: lulu starts every other
plugin program in its OS sandbox, but Chrome runs its own sandbox, and macOS
refuses to start one inside another (Chrome exits). Chrome's own sandbox is
the stronger guard against a hostile page, so it is the one kept. lulu says so
when the plugin is installed and on the server's line in Settings › Plugins.

The other flags in `mcp.json`: `--user-data-dir=${PLUGIN_DATA}/profile` keeps
the browser profile in the plugin's data folder (a login survives a restart;
`lulu plugin remove --data` erases it), `--no-file-navigations` refuses
`file:` addresses (they would not go through the proxy), and
`--no-usage-statistics` and `--no-performance-crux` turn off Google's usage
statistics and the CrUX lookup of performance traces.

`mcp.json` also sets two environment variables, neither of them a secret.
`CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY` stops the server from reading a
config file of its own (`cd4a.config.json` in the plugin's data folder, or
`~/.config/cd4a/config.json`). Such a file could tell it to attach to a Chrome
that is already running, which lulu's proxy does not guard.
`CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS` stops it from asking npm for a newer
version: the version is pinned.

## Known Limitations

- **WebRTC sends no UDP around the proxy.** `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`
  keeps Chrome from sending WebRTC traffic straight to the network, which
  lulu's proxy (TCP only) would never see; a page that needs direct UDP
  media will not get it.
- **The `local_address` session rule is not available.** The in-tree browser
  lulu used to have refused loopback and private addresses by a rule of that
  name. The proxy applies lulu's egress rules, which allow loopback by rule
  instead of refusing it.
- **Other clients run it unproxied.** Codex, Cursor and the others read
  `plugin.json`, the skill and `mcp.json`, and ignore `dev.lulu/`. There the
  server starts without `--proxy-server` and nothing guards the pages it opens.
  The guarantee is lulu's to give.
- **Only Chrome goes through the proxy.** The server itself is a Node program,
  and its own network use is not guarded: `npx` fetching the package from npm,
  and the telemetry this plugin turns off (`--no-usage-statistics`,
  `--no-performance-crux`, no update checks). A newer chrome-devtools-mcp may
  add telemetry these flags do not cover; read its notes before a bump.
- Chrome opens a window on your machine (it is not headless) and uses its own
  profile, not your everyday one.
- **One session at a time.** The profile can be open in one Chrome only. A
  second lulu session that browses while the first one's Chrome is open gets
  "The browser is already running" from the server.
- The server needs the network at first start (npm), and `npx` must be on the
  `PATH` of the process that runs lulu.

## Licence and browser notes

This plugin is `MIT OR Apache-2.0`. chrome-devtools-mcp is Apache-2.0 and is not
bundled or redistributed: `npx` fetches it from npm. The plugin is named
`lulu-chrome` and described as "wrapping chrome-devtools-mcp", as Apache-2.0
section 6 asks, and is not Google's. The server drives the Chrome you already
have installed and downloads no browser. To use other flags, copy the plugin
with `lulu plugin new` and edit its `mcp.json`.
