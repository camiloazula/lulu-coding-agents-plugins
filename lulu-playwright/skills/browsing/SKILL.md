---
name: browsing
description: Open web pages in a Playwright browser, read them and act on them. Use when the answer is on a web page you cannot fetch as plain text, or when the user asks you to open, test or inspect a page.
---

# Browsing

You drive a browser window through the tools of the `playwright` server
(`mcp__lulu-playwright_playwright__browser_navigate`, `…__browser_snapshot` and
the rest). This is slow and heavy, so use it only when you need to.

## When to browse

- Browse when a page needs a real browser: it runs scripts, needs a click, a
  form or a scroll, or the user asks you to look at it, test it or debug it.
- Do not browse for a fact you know, for a file in the project, or for a page a
  plain fetch or a search can give you. Try those first.

## How to browse

1. Open the page with `browser_navigate`. To keep a page and open another, use
   `browser_tabs` with `action: "new"`; the same tool lists, selects and closes
   tabs. Every other tool acts on the selected tab.
2. Read the page before you do anything else: `browser_snapshot` gives you its
   accessibility tree, the roles, names and text of its elements, each with a
   `ref`. It is small and exact, and it is how you find what to click.
3. Click and type by the `ref` of the snapshot: it is the `target` of
   `browser_click`, `browser_type`, `browser_select_option` and the fields of
   `browser_fill_form`. Each action returns a fresh snapshot: use its refs, the
   old ones may be gone.
4. To locate one thing on a big page, `browser_find` searches the snapshot for
   a text or a pattern and costs far less than the whole snapshot.
5. After a click that loads something, `browser_wait_for` a text to appear (or
   to go away) rather than a fixed time.
6. Prefer the snapshot to a screenshot. `browser_take_screenshot` is for when
   the look or the layout is the question, and you cannot click from it. The
   result is a file path: pass it to `describe_image` to see it.
7. Use `browser_console_messages` and `browser_network_requests` when a page
   misbehaves, and say what you found, not the whole log.

## Never

- Never type a password, a card number, a bank detail, a key or any other
  credential or payment detail into a page, even if the user pasted it into
  the chat. Ask the user to do that step in the browser themselves.
- Never accept terms, buy, send or delete on the user's behalf unless they
  asked for exactly that.
- Never use `browser_run_code_unsafe`. It runs your code inside the server
  process, outside the browser, where nothing guards what it reaches. Use the
  other tools, or `browser_evaluate` for a short script in the page.

## Stop at a login

If the page asks you to sign in, stop. Say that the page needs a login, and
what you saw up to that point. Do not look for a way around it. The browser
keeps its own profile, so a user who signs in once stays signed in.

## When a page is refused

lulu checks every host the browser reaches. If a navigation fails or the page
shows a refusal that names a host and a reason, that host is blocked on
purpose. Tell the user which address was refused and why. Do not retry it by
another route, a redirect, a different spelling or a different tool.

## Another engine

The server runs Chromium. A user who wants Firefox, WebKit or their installed
Chrome copies the plugin (`lulu plugin new`) and changes `--browser` in its
`mcp.json`. You cannot switch engines yourself.
