import type { WebHit } from '../contracts/services.js';
import { groundResearch } from './foundation-agents.js';

const seen = new Map<string, WebHit>([
  ['https://example.gov.jo/pdpl', { title: 'Personal Data Protection Law', url: 'https://example.gov.jo/pdpl', snippet: 's' }],
  ['https://news.example/a', { title: 'News', url: 'https://news.example/a', snippet: 's' }],
]);

describe('groundResearch: a report may only cite what a search returned', () => {
  it('keeps links to real results and builds the Sources list from them, titles from the result not the model', () => {
    const out = groundResearch('Guests are covered ([the law](https://example.gov.jo/pdpl)).', seen);
    expect(out.content).toContain('[the law](https://example.gov.jo/pdpl)');
    expect(out.content).toContain('## Sources\n- [Personal Data Protection Law](https://example.gov.jo/pdpl)');
    expect(out.sources).toEqual([{ title: 'Personal Data Protection Law', url: 'https://example.gov.jo/pdpl' }]);
  });

  it('reduces a link to an unknown url to its text, and removes a bare unknown url', () => {
    const out = groundResearch('See [a made-up page](https://invented.example/law) and https://invented.example/raw. Also https://news.example/a.', seen);
    expect(out.content).not.toContain('invented.example');
    expect(out.content).toContain('a made-up page');
    expect(out.content).toContain('(link removed: not from a search result)');
    expect(out.sources.map((s) => s.url)).toEqual(['https://news.example/a']);
  });

  it('has no Sources section when nothing real is cited', () => {
    const out = groundResearch('Just words, and [x](https://invented.example).', seen);
    expect(out.content).not.toContain('## Sources');
    expect(out.sources).toEqual([]);
  });

  it('does not let a look-alike url pass', () => {
    const out = groundResearch('[x](https://example.gov.jo/pdpl.evil.example/) [y](https://example.gov.jo/pdpl/extra)', seen);
    expect(out.sources).toEqual([]);
  });
});
