// lulu-exa's MCP server: one tool, `search`, answered by Exa's search API.
//
// A single file with no dependency outside Node. `./lib.mjs` is a copy of
// `shared/search-server/lib.mjs` (see CONTRIBUTING.md); this file holds only what
// is Exa's: the request, the response, and the key.
//
// Exa's API reference: https://docs.exa.ai/reference/search

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clip, cut, httpsRequest, scrub, serve, SNIPPET_LENGTH } from './lib.mjs';

export const ENDPOINT = 'https://api.exa.ai/search';

/** The most characters of highlight Exa is asked for per result. */
const HIGHLIGHT_CHARACTERS = 400;

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** The HTTP request for one search: `{ url, method, headers, body }`. */
export function buildRequest({ query, maxResults, apiKey, version = '0' }) {
  return {
    url: ENDPOINT,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'x-api-key': apiKey,
      'user-agent': `lulu-exa/${version}`,
    },
    body: JSON.stringify({
      query,
      numResults: maxResults,
      type: 'auto',
      contents: { highlights: { maxCharacters: HIGHLIGHT_CHARACTERS } },
    }),
  };
}

/**
 * The results of an Exa answer as `{ title, url, snippet }[]`. The snippet is
 * the highlights, else the summary, else the start of the text. Throws an
 * `Error` whose message is short and safe to show the model.
 */
export function parseResponse(status, text, maxResults, apiKey) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (status < 200 || status >= 300) throw new Error(failure(status, data, apiKey));
  if (!data || !Array.isArray(data.results)) throw new Error('Exa sent an answer this plugin cannot read.');
  return data.results
    .filter((result) => result && typeof result.url === 'string' && result.url !== '')
    .slice(0, maxResults)
    .map((result) => ({
      title: oneLine(result.title),
      url: result.url,
      snippet: snippetOf(result),
    }));
}

function snippetOf(result) {
  const highlights = Array.isArray(result.highlights)
    ? result.highlights.filter((part) => typeof part === 'string').join(' ... ')
    : '';
  const raw = highlights || (typeof result.summary === 'string' ? result.summary : '') || (typeof result.text === 'string' ? cut(result.text, 2000) : '');
  return clip(oneLine(raw), SNIPPET_LENGTH);
}

function failure(status, data, apiKey) {
  const detail = typeof data?.error === 'string' ? clip(scrub(oneLine(data.error), apiKey), 200) : '';
  const tail = detail ? ` ${detail}` : '';
  if (status === 401 || status === 403) {
    return `Exa refused the API key (status ${status}). Set a valid EXA_API_KEY in lulu's settings.${tail}`;
  }
  if (status === 402) return `Exa says the account has no credit left (status 402).${tail}`;
  if (status === 429) return `Exa is rate limiting this key (status 429). Try again later.${tail}`;
  if (status >= 500) return `Exa had a server error (status ${status}). Try again later.${tail}`;
  return `Exa refused the search (status ${status}).${tail}`;
}

/**
 * The server's `search`. `request` stands in for the network (tests); `env`
 * carries `EXA_API_KEY` and `HTTPS_PROXY`.
 */
export function makeSearch({ env = process.env, request = httpsRequest, version } = {}) {
  return async ({ query, maxResults }) => {
    const apiKey = env.EXA_API_KEY;
    if (!apiKey) throw new Error('No Exa API key. Set EXA_API_KEY in lulu (Settings, Integrations).');
    const call = buildRequest({ query, maxResults, apiKey, version });
    let answer;
    try {
      answer = await request({ ...call, env });
    } catch (error) {
      throw new Error(scrub(error instanceof Error ? error.message : 'The search failed.', apiKey));
    }
    return parseResponse(answer.status, answer.text, maxResults, apiKey);
  };
}

function pluginVersion() {
  try {
    const manifest = join(dirname(fileURLToPath(import.meta.url)), '..', 'plugin.json');
    return JSON.parse(readFileSync(manifest, 'utf8')).version ?? '0';
  } catch {
    return '0';
  }
}

function isMain() {
  try {
    return process.argv[1] !== undefined && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isMain()) {
  const version = pluginVersion();
  await serve({ name: 'lulu-exa', version, search: makeSearch({ version }) });
}
