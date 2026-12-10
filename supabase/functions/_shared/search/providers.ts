// Search providers. The default is the offline mock provider. Free options:
//   tavily   free monthly credits (API key)
//   brave    Brave Search API free plan (API key)
//   searxng  your own SearXNG instance (free, self-hosted; SEARXNG_URL)

import { env } from "../env.ts";
import { mockSearch } from "../core/mock-search.ts";
import { PermanentError, type SearchResult } from "../core/types.ts";

export interface SearchProvider {
  name: string;
  isMock: boolean;
  search(query: string, maxResults: number): Promise<SearchResult[]>;
}

const isHttpUrl = (u: unknown): u is string => typeof u === "string" && /^https?:\/\//.test(u);

async function getJson(name: string, url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) });
  const text = await response.text();
  if (!response.ok) {
    const message = `${name} returned HTTP ${response.status}: ${text.slice(0, 200)}`;
    throw response.status === 429 || response.status >= 500 ? new Error(message) : new PermanentError(message);
  }
  return JSON.parse(text);
}

function normalise(items: Array<{ url?: unknown; title?: unknown; snippet?: unknown }>, max: number): SearchResult[] {
  return items
    .filter((i) => isHttpUrl(i.url))
    .slice(0, max)
    .map((i, index) => ({
      url: i.url as string,
      title: typeof i.title === "string" ? i.title : "",
      snippet: typeof i.snippet === "string" ? i.snippet : "",
      rank: index + 1,
    }));
}

function requireKey(provider: string): string {
  const key = env("SEARCH_API_KEY");
  if (!key) throw new PermanentError(`Search provider ${provider} needs SEARCH_API_KEY.`);
  return key;
}

const providers: Record<string, () => SearchProvider> = {
  mock: () => ({ name: "mock", isMock: true, search: (q, max) => Promise.resolve(mockSearch(q, max)) }),

  tavily: () => {
    const key = requireKey("tavily");
    return {
      name: "tavily",
      isMock: false,
      async search(query, max) {
        const data = (await getJson("tavily", "https://api.tavily.com/search", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
          body: JSON.stringify({ query, max_results: max, search_depth: "basic", include_answer: false }),
        })) as { results?: Array<{ url?: string; title?: string; content?: string }> };
        return normalise((data.results ?? []).map((r) => ({ url: r.url, title: r.title, snippet: r.content })), max);
      },
    };
  },

  brave: () => {
    const key = requireKey("brave");
    return {
      name: "brave",
      isMock: false,
      async search(query, max) {
        const params = new URLSearchParams({ q: query, count: String(Math.min(max, 20)), country: "gb", search_lang: "en" });
        const data = (await getJson("brave", `https://api.search.brave.com/res/v1/web/search?${params}`, {
          headers: { Accept: "application/json", "X-Subscription-Token": key },
        })) as { web?: { results?: Array<{ url?: string; title?: string; description?: string }> } };
        return normalise((data.web?.results ?? []).map((r) => ({ url: r.url, title: r.title, snippet: r.description })), max);
      },
    };
  },

  searxng: () => {
    const base = env("SEARXNG_URL")?.replace(/\/+$/, "");
    if (!base) throw new PermanentError("Search provider searxng needs SEARXNG_URL.");
    return {
      name: "searxng",
      isMock: false,
      async search(query, max) {
        const params = new URLSearchParams({ q: query, format: "json", language: "en-GB" });
        const data = (await getJson("searxng", `${base}/search?${params}`, { headers: { Accept: "application/json" } })) as {
          results?: Array<{ url?: string; title?: string; content?: string }>;
        };
        return normalise((data.results ?? []).map((r) => ({ url: r.url, title: r.title, snippet: r.content })), max);
      },
    };
  },
};

export function getSearchProvider(): SearchProvider {
  const name = (env("SEARCH_PROVIDER") ?? "mock").toLowerCase();
  const make = providers[name];
  if (!make) throw new PermanentError(`Unknown SEARCH_PROVIDER "${name}".`);
  return make();
}
