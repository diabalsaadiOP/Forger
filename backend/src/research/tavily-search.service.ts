import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import type { WebHit, WebSearch } from '../contracts/services.js';

const ENDPOINT = 'https://api.tavily.com/search';
const TIMEOUT_MS = 15_000;
const MAX_RESULTS = 5;
const SNIPPET_CHARS = 800;
const MAX_QUERY = 200;

/** Only http(s) pages are kept: a result is shown as a link and read as text, never fetched or run by Forger. */
const text = (v: unknown): string => (typeof v === 'string' ? v : '');

const httpUrl = (u: unknown): string | undefined => {
  if (typeof u !== 'string' || u.length > 500) return undefined;
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
};

/** Web search through Tavily. The key goes only in the Authorization header and is never logged or put in an error. */
@Injectable()
export class TavilySearchService implements WebSearch {
  private readonly logger = new Logger(TavilySearchService.name);
  private readonly key: string | undefined;

  constructor(config: ConfigService<Env, true>) {
    // Tests build the real AppModule with the developer's .env: they must never spend real searches by accident. A test that wants this
    // service sets FORGER_TEST_WEB=1; everything else overrides WEB_SEARCH with a fake.
    const testing = process.env.NODE_ENV === 'test' && process.env.FORGER_TEST_WEB !== '1';
    this.key = testing ? undefined : config.get('TAVILY_API_KEY', { infer: true });
  }

  available(): boolean {
    return Boolean(this.key);
  }

  async search(query: string): Promise<WebHit[]> {
    if (!this.key) return [];
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.key}` },
        body: JSON.stringify({ query: query.slice(0, MAX_QUERY), max_results: MAX_RESULTS, search_depth: 'basic', include_answer: false, include_raw_content: false }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
        redirect: 'error',
      });
      if (!res.ok) {
        this.logger.warn(`Web search answered ${res.status}`);
        return [];
      }
      const body = (await res.json()) as { results?: { title?: unknown; url?: unknown; content?: unknown }[] };
      return (body.results ?? []).slice(0, MAX_RESULTS).flatMap((r) => {
        const url = httpUrl(r.url);
        if (!url) return [];
        return [{ title: (text(r.title) || url).replace(/\s+/g, ' ').slice(0, 160), url, snippet: text(r.content).replace(/\s+/g, ' ').slice(0, SNIPPET_CHARS) }];
      });
    } catch (error) {
      this.logger.warn(`Web search failed: ${error instanceof Error ? error.name : 'error'}`); // the message could echo request details: name only
      return [];
    }
  }
}
