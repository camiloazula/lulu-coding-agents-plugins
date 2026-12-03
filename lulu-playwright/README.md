# lulu-playwright

A [lulu](https://github.com/camiloazula/lulu-coding-agent) plugin wrapping the
[Playwright MCP server](https://github.com/microsoft/playwright-mcp)
(`@playwright/mcp`, Microsoft, Apache-2.0). It lets the model open pages in a
browser, read them as an accessibility tree, click, type, switch tabs, take
screenshots, and read the console and network. It has no code of its own: a
server entry, a skill and one line that asks lulu to guard the browser.

```sh
lulu plugin add lulu-playwright
npx @playwright/mcp@0.0.84 install-browser chromium --no-shell   # once, see below
```

You need Node.js, and it is yours to install: lulu ships none. `@playwright/mcp`
0.0.84 says Node 18 (its `engines`), but the Playwright it runs on asks for
Node 20 or newer, so use 20 or newer. The server runs as `npx -y
@playwright/mcp@0.0.84`, so the first start downloads that package from npm.

`lulu-chrome` is the other browser plugin here. Both can be installed at the
same time: their tools have different names and each keeps its own browser
profile. Pick `lulu-chrome` to drive the Chrome you already have, and this one
for Playwright's accessibility-tree snapshots, several tabs and, by editing
`mcp.json`, other engines.

## Model Experience

- The model gets the server's tools, named `mcp__lulu-playwright__<tool>`:
  `browser_navigate`, `browser_snapshot`, `browser_click`, `browser_type`,
  `browser_fill_form`, `browser_tabs`, `browser_take_screenshot`,
  `browser_console_messages`, `browser_network_requests` and the rest of the
  server's default set (opt-in groups such as storage, network mocking and
  tracing stay off).
- Those names need a lulu with short server names. An older lulu calls them
  `mcp__lulu-playwright_lulu-playwright__<tool>`, and the plugin still works.
- The `browsing` skill tells it when to browse and when not to, to read the
  page's snapshot before it acts and to click by the snapshot's refs, to use
  tabs to keep a page open, to prefer a snapshot to a screenshot, never to type
  a credential or a payment detail, never to use `browser_run_code_unsafe`, and
  to stop at a login page and say so.
- A screenshot comes back as a file path. The model passes it to
  `describe_image`.
- Every call goes through lulu's permission gate as a call that can change
  things, since lulu believes no read-only hint a plugin's server gives. In
  the `manual` mode each call asks you. In `auto`, the default, lulu's
  classifier decides first and may let a call run without asking, and in
  `bypass` every call runs. An answer of "allow for this session" stops the
  asking for that tool.
- A host lulu refuses is never reached. The model sees the refusal text the
  proxy sends, with the host and the reason, and the skill tells it not to try
  another route.

## What is guarded

`dev.lulu/hooks.json` asks lulu to run the browser through lulu's own egress
proxy: `"egress_proxy": { "server": "lulu-playwright", "arg":
"--proxy-server=http://{proxy}" }`. lulu starts a proxy on `127.0.0.1` and the
server's `--proxy-server` points at it. The `http://` says what Playwright
would assume anyway: an HTTP proxy, which HTTPS pages pass through as
`CONNECT` tunnels. Playwright hands that address to the browser it starts and
to every browser context it opens. Every host the browser reaches, whether by
`browser_navigate`, a redirect, a clicked link, a frame or a meta refresh, is
judged by lulu first. A refused host never connects.

The same file declares the server `outside_sandbox`: lulu starts every other
plugin program in its OS sandbox, but Chromium runs its own sandbox, and macOS
refuses to start one inside another (Chromium exits). Chromium's own sandbox
is the stronger guard against a hostile page, so it is the one kept. lulu says
so when the plugin is installed and on the server's line in Settings › Plugins.

Chromium normally skips any proxy for `localhost`, `127.0.0.0/8` and link-local
addresses (`169.254.0.0/16`, where cloud metadata services live). Playwright
turns that off itself: whenever it is given a proxy, it adds Chromium's
`--proxy-bypass-list=<-loopback>`, unless the bypass list it was given names a
loopback address itself. So `mcp.json` passes no
`--proxy-bypass`, and must never get one: any bypass entry would let that host
skip lulu's checks. (lulu starts the server with a cleared environment, so
`PLAYWRIGHT_DISABLE_FORCED_CHROMIUM_PROXIED_LOOPBACK`, which would switch this
off, and `PLAYWRIGHT_MCP_PROXY_BYPASS` cannot come in from your shell.)

The flags in `mcp.json`, each read in the 0.0.84 source:

- `--browser chromium`: Playwright's own Chromium ("Chrome for Testing"), not
  your Chrome. See the next section.
- `--user-data-dir=${PLUGIN_DATA}/profile`: the browser profile lives in the
  plugin's data folder, so a login survives a restart and `lulu plugin remove
  --data` erases it. Without it the server would pick a profile under your
  cache folder.
- `--output-dir=${PLUGIN_DATA}/output`: screenshots and other files the server
  names itself go there, not into your project (the default is `.playwright-mcp`
  in the working directory).
- `--no-webmcp`: the server does not list the tools a web page registers
  through the WebMCP API. Without it, a page could add tools to the model's
  list, with a name and a description the page wrote. Chromium keeps WebMCP
  off unless it is started with a flag this plugin does not pass, so this
  changes nothing today; it keeps it that way if a later browser turns WebMCP
  on.

What is deliberately **not** set, and why that is the safe choice:

- No `--allow-unrestricted-file-access`: without it the server refuses `file:`
  addresses (they would not go through the proxy) and keeps file access to the
  project folder and its output folder.
- No `--config`, no `--extension`, no `--cdp-endpoint`, no `--endpoint`: these
  attach the server to a browser that is already running, or load options that
  could. The server looks for no config file on its own: it reads one only when
  `--config` or `PLAYWRIGHT_MCP_CONFIG` names it, and lulu does not pass that
  variable on.
- No `--isolated`: it conflicts with `--user-data-dir` and would lose the
  login.
- Telemetry and update checks: the server has none. It does not download a
  browser on its own either: `install-browser`, below, is a command you run.

## The browser: Chromium by default

`--browser chromium` is Playwright's own Chromium build. It is not downloaded
with the package. If it is missing, the first browser tool fails with a plain
message (`Browser "chrome-for-testing" is not installed … Run npx
@playwright/mcp install-browser chrome-for-testing`) and the model tells you.
Install it once, with the pinned version:

```sh
npx @playwright/mcp@0.0.84 install-browser chromium --no-shell
```

That downloads Chromium (well over 100 MB) and Playwright's small ffmpeg build
into Playwright's cache (`~/Library/Caches/ms-playwright` on macOS,
`~/.cache/ms-playwright` on Linux), which is yours to remove. `--no-shell`
skips Chromium's separate headless build, which this plugin never uses: even
headless, `--browser chromium` runs the full Chromium. The command prints a
warning about running `npx playwright install` without a project; it does not
apply here.

This download does **not** go through lulu's proxy: you run it in your own
shell, and it fetches from Playwright's servers (`cdn.playwright.dev`, and
`playwright.download.prss.microsoft.com` as a mirror) directly. Run it without
`PLAYWRIGHT_BROWSERS_PATH` set (or, on Linux, `XDG_CACHE_HOME`): lulu starts
the server without your environment, so the server looks in the default cache
and would not find a browser installed anywhere else.

Why not `--browser chrome`, the Chrome you already have, so nothing needs
downloading? `lulu-chrome` already does that, and two plugins driving the same
installed Chrome would add nothing. Chromium is the build Playwright tests
against, it never touches the Chrome you use every day, and its profile is its
own. If you would rather download nothing, copy the plugin with `lulu plugin
new` and set `chrome` in `mcp.json`.

Firefox and WebKit are one word away (`--browser firefox`, `--browser webkit`)
in a copy of the plugin. lulu's guard has been checked with Chromium only: how
Playwright handles loopback and link-local addresses behind a proxy is its own
for each engine, so read its notes before relying on the proxy there.

## Known Limitations

- **The `local_address` session rule is not available.** The in-tree browser
  lulu used to have refused loopback and private addresses by a rule of that
  name. The proxy applies lulu's egress rules, which allow loopback by rule
  instead of refusing it.
- **Other clients run it unproxied.** Codex, Cursor and the others read
  `plugin.json`, the skill and `mcp.json`, and ignore `dev.lulu/`. There the
  server starts without `--proxy-server` and nothing guards the pages it opens.
  The guarantee is lulu's to give.
- **Only the browser's connections go through the proxy.** The server itself
  is a Node program, and its own network use is not guarded: `npx` fetching
  the package from npm, and `install-browser` fetching Chromium. Inside the
  browser, the proxy covers HTTP, HTTPS and WebSocket connections; WebRTC can
  still send UDP straight to an address, which the proxy never sees.
- **`browser_run_code_unsafe` is outside the guard.** The tool runs code the
  model writes inside the server's own Node process, not in the browser: that
  code can reach the network (it is handed `fetch`) and the files on your
  machine without lulu's proxy or the server's folder limits. The server calls
  the tool "RCE-equivalent" itself. It is one of the server's core tools: no
  flag of 0.0.84 turns it off, and a plugin that is only configuration cannot
  hide it. What stands in its way: the skill tells the model never to use it,
  and lulu's permission gate treats it as any call of this server. In the
  `manual` mode each call asks you, and you should refuse it. In `auto`,
  lulu's classifier decides first and may allow it; in `bypass` it runs
  without asking; and "allow for this session" stops the asking. Use this
  plugin in `manual` when that matters to you.
- **Other programs of yours can attach to the browser.** Playwright registers
  the browser it starts on a local socket (in your temporary folder), so
  Playwright's own tools can find it. Any program you run can connect there
  and drive the browser past lulu, as it could run a browser of its own.
- **On Linux, Chromium runs without its sandbox.** Playwright starts its
  Chromium with `--no-sandbox` on Linux, since many systems refuse the
  sandbox's user namespaces. If yours allows them, add `--sandbox` in a copy
  of the plugin. macOS and Windows keep the sandbox on.
- A browser window opens on your machine (it is headed, except on Linux with
  no display) and uses its own profile, not your everyday one.
- **One session at a time.** The profile can be open in one browser only. A
  second lulu session that browses while the first one's browser is open gets
  an error from the server.
- The server needs the network at first start (npm), and `npx` must be on the
  `PATH` of the process that runs lulu.
- `@playwright/mcp` 0.0.x is a young line that depends on a pre-release
  Playwright (`1.65.0-alpha-2026-10-30` for 0.0.84). The version is pinned, and
  bumping it is a minor release of this plugin, after reading what changed.

## Licence and browser notes

This plugin is `MIT OR Apache-2.0`. `@playwright/mcp` and `playwright` are
Apache-2.0 and are not bundled or redistributed: `npx` fetches them from npm.
The plugin is named `lulu-playwright` and described as "wrapping the Playwright
MCP server", as Apache-2.0 section 6 asks, and is not Microsoft's.

Playwright's browser downloads carry their own licences, and none of them is
linked into lulu or shipped by this plugin: Chromium is BSD-3-Clause (with the
licences of its many parts), Firefox is MPL-2.0, and WebKit is under the LGPL
and BSD licences for its parts. `install-browser chromium` also fetches
Playwright's ffmpeg build, under the LGPL, which comes the same way. The
plugin only asks for Chromium; Firefox and WebKit are fetched, under those
licences, only if you edit `mcp.json` and run `install-browser` for them. To use other flags, copy the plugin with `lulu
plugin new` and edit its `mcp.json`.
