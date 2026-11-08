---
name: browsing
description: Open web pages in the user's Chrome, read them and act on them. Use when the answer is on a web page you cannot fetch as plain text, or when the user asks you to open, test or inspect a page.
---

# Browsing

You drive a Chrome window through the tools of the `chrome` server
(`mcp__lulu-chrome_chrome__navigate_page`, `…__take_snapshot` and the rest).
This is slow and heavy, so use it only when you need to.

## When to browse

- Browse when a page needs a real browser: it runs scripts, needs a click, a
  form or a scroll, or the user asks you to look at it, test it or debug it.
- Do not browse for a fact you know, for a file in the project, or for a page a
  plain fetch or a search can give you. Try those first.

## How to browse

1. Open the page with `new_page`, or `navigate_page` on a page you have. Each
   page has a number: `new_page` and `list_pages` show it, and most tools
   want it as `pageId`.
2. Read the page before you do anything else: `take_snapshot` gives you its
   text and its elements, each with a `uid`.
3. Click and type by the `uid`s the snapshot gives you. Take a new snapshot
   after each action that changes the page: the old `uid`s may be gone.
4. Prefer the page's text to a screenshot. A snapshot is small and exact. Take
   a screenshot only when the layout or the look is the question. The result is
   a file path: pass it to `describe_image` to see it.
5. Use the console and network tools when a page misbehaves, and say what you
   found, not the whole log.

## Never

- Never type a password, a card number, a bank detail, a key or any other
  credential or payment detail into a page, even if the user pasted it into
  the chat. Ask the user to do that step in the browser themselves.
- Never accept terms, buy, send or delete on the user's behalf unless they
  asked for exactly that.

## Stop at a login

If the page asks you to sign in, stop. Say that the page needs a login, and
what you saw up to that point. Do not look for a way around it. The browser
keeps its own profile, so a user who signs in once stays signed in.

## When a page is refused

lulu checks every host the browser reaches. If a navigation fails with a
refusal that names a host and a reason, that host is blocked on purpose. Tell
the user which address was refused and why. Do not retry it by another route,
a redirect, a different spelling or a different tool.
