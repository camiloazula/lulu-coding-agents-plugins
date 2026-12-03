// lulu-brave's MCP server: one tool, `search`, answered by Brave's web search API.
//
// A single file with no dependency outside Node. `./lib.mjs` is a copy of
// `shared/search-server/lib.mjs` (see CONTRIBUTING.md); this file holds only what
// is Brave's: the request, the response, and the key.
//
// Brave's API reference: https://api-dashboard.search.brave.com/api-reference/web/search/get

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clip, httpsRequest, scrub, serve, SNIPPET_LENGTH } from './lib.mjs';

export const ENDPOINT = 'https://api.search.brave.com/res/v1/web/search';

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  hellip: '\u2026', mdash: '\u2014', ndash: '\u2013',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
};

/**
 * Plain text from a snippet. The request asks for no decoration, so only the
 * tags Brave uses for it are dropped (text such as `a<b and c>d` is left alone),
 * and the entities are decoded.
 */
export function plain(value) {
  return oneLine(
    String(value ?? '')
      .replace(/<\/?(?:strong|b|em|i)>/gi, '')
      .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
        if (name[0] === '#') {
          const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
          return Number.isInteger(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
            ? String.fromCodePoint(code)
            : whole;
        }
        return ENTITIES[name.toLowerCase()] ?? whole;
      }),
  );
}

/** Brave takes a query of at most 600 characters and 75 words. */
export const MAX_QUERY_CHARACTERS = 600;
export const MAX_QUERY_WORDS = 75;

export function queryProblem(query) {
  if ([...query].length > MAX_QUERY_CHARACTERS || query.split(/\s+/).filter(Boolean).length > MAX_QUERY_WORDS) {
    return `The query is too long for Brave: keep it under ${MAX_QUERY_CHARACTERS} characters and ${MAX_QUERY_WORDS} words.`;
  }
  return null;
}

/** The HTTP request for one search: `{ url, method, headers }`. */
export function buildRequest({ query, maxResults, apiKey, version = '0' }) {
  const params = new URLSearchParams({
    q: query,
    count: String(maxResults),
    text_decorations: 'false',
    extra_snippets: 'false',
  });
  return {
    url: `${ENDPOINT}?${params}`,
    method: 'GET',
    headers: {
      accept: 'application/json',
      'x-subscription-token': apiKey,
      'user-agent': `lulu-brave/${version}`,
    },
  };
}

/**
 * The results of a Brave answer as `{ title, url, snippet }[]`. Throws an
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
  if (!data || typeof data !== 'object') throw new Error('Brave sent an answer this plugin cannot read.');
  // A search with no web results has no `web` section at all.
  const results = data.web?.results ?? [];
  if (!Array.isArray(results)) throw new Error('Brave sent an answer this plugin cannot read.');
  return results
    .filter((result) => result && typeof result.url === 'string' && result.url !== '')
    .slice(0, maxResults)
    .map((result) => ({
      title: plain(result.title),
      url: result.url,
      snippet: clip(plain(result.description), SNIPPET_LENGTH),
    }));
}

/** Brave's message: `{"error":{"code":"...","detail":"..."}}`. */
function detailOf(data, apiKey) {
  const error = data?.error;
  const text = [error?.code, error?.detail].filter((part) => typeof part === 'string' && part).join(': ');
  return text ? ` ${clip(scrub(oneLine(text), apiKey), 200)}` : '';
}

function failure(status, data, apiKey) {
  const tail = detailOf(data, apiKey);
  const code = typeof data?.error?.code === 'string' ? data.error.code : '';
  // Only a bad key is the key's fault; the code says which it is, not the status.
  if (status === 401 || code === 'SUBSCRIPTION_TOKEN_INVALID') {
    return `Brave refused the API key (status ${status}). Set a valid BRAVE_API_KEY in lulu's settings.${tail}`;
  }
  if (code === 'OPTION_NOT_IN_PLAN' || code === 'RESOURCE_NOT_ALLOWED') {
    return `Brave says this key's plan does not allow that (status ${status}).${tail}`;
  }
  if (status === 404) return `Brave found no plan for this key (status 404). Check the key's subscription.${tail}`;
  if (status === 429) return `Brave limited this key (status 429): the rate limit or the plan's quota. Try again later.${tail}`;
  if (status >= 500) return `Brave had a server error (status ${status}). Try again later.${tail}`;
  return `Brave refused the search (status ${status}).${tail}`;
}

/**
 * The server's `search`. `request` stands in for the network (tests); `env`
 * carries `BRAVE_API_KEY` and `HTTPS_PROXY`.
 */
export function makeSearch({ env = process.env, request = httpsRequest, version } = {}) {
  return async ({ query, maxResults }) => {
    const apiKey = env.BRAVE_API_KEY;
    if (!apiKey) throw new Error('No Brave API key. Set BRAVE_API_KEY in lulu (Settings, Integrations).');
    const problem = queryProblem(query);
    if (problem) throw new Error(problem);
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
  await serve({ name: 'lulu-brave', version, search: makeSearch({ version }) });
}
