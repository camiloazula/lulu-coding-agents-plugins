// lulu-tavily's MCP server: one tool, `search`, answered by Tavily's search API.
//
// A single file with no dependency outside Node. `./lib.mjs` is a copy of
// `shared/search-server/lib.mjs` (see CONTRIBUTING.md); this file holds only what
// is Tavily's: the request, the response, and the key. It searches and does
// nothing else: no extract, crawl or map.
//
// Tavily's API reference: https://docs.tavily.com/documentation/api-reference/endpoint/search

import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clip, httpsRequest, scrub, serve, SNIPPET_LENGTH } from './lib.mjs';

export const ENDPOINT = 'https://api.tavily.com/search';

const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim();

/** The HTTP request for one search: `{ url, method, headers, body }`. */
export function buildRequest({ query, maxResults, apiKey, version = '0' }) {
  return {
    url: ENDPOINT,
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      authorization: `Bearer ${apiKey}`,
      'user-agent': `lulu-tavily/${version}`,
    },
    body: JSON.stringify({
      query,
      max_results: maxResults,
      search_depth: 'basic',
      include_answer: false,
      include_raw_content: false,
      include_images: false,
    }),
  };
}

/**
 * The results of a Tavily answer as `{ title, url, snippet }[]`. Throws an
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
  if (!data || !Array.isArray(data.results)) throw new Error('Tavily sent an answer this plugin cannot read.');
  return data.results
    .filter((result) => result && typeof result.url === 'string' && result.url !== '')
    .slice(0, maxResults)
    .map((result) => ({
      title: oneLine(result.title),
      url: result.url,
      snippet: clip(oneLine(typeof result.content === 'string' ? result.content : ''), SNIPPET_LENGTH),
    }));
}

/** Tavily's message: `{"detail":{"error":"..."}}`, or a list of validation problems. */
function detailOf(data, apiKey) {
  const detail = data?.detail;
  let text = '';
  if (typeof detail?.error === 'string') text = detail.error;
  else if (typeof detail === 'string') text = detail;
  else if (Array.isArray(detail) && typeof detail[0]?.msg === 'string') text = detail[0].msg;
  return text ? ` ${clip(scrub(oneLine(text), apiKey), 200)}` : '';
}

function failure(status, data, apiKey) {
  const tail = detailOf(data, apiKey);
  if (status === 401) return `Tavily refused the API key (status 401). Set a valid TAVILY_API_KEY in lulu's settings.${tail}`;
  if (status === 429) return `Tavily is rate limiting this key (status 429). Try again later.${tail}`;
  if (status === 432 || status === 433) return `Tavily says the plan's usage limit is used up (status ${status}).${tail}`;
  if (status >= 500) return `Tavily had a server error (status ${status}). Try again later.${tail}`;
  return `Tavily refused the search (status ${status}).${tail}`;
}

/**
 * The server's `search`. `request` stands in for the network (tests); `env`
 * carries `TAVILY_API_KEY` and `HTTPS_PROXY`.
 */
export function makeSearch({ env = process.env, request = httpsRequest, version } = {}) {
  return async ({ query, maxResults }) => {
    const apiKey = env.TAVILY_API_KEY;
    if (!apiKey) throw new Error('No Tavily API key. Set TAVILY_API_KEY in lulu (Settings, Integrations).');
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
  await serve({ name: 'lulu-tavily', version, search: makeSearch({ version }) });
}
