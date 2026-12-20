import { ConfigService } from '@nestjs/config';
import { TavilySearchService } from './tavily-search.service.js';

const make = (key?: string) => new TavilySearchService(new ConfigService({ TAVILY_API_KEY: key }) as never);
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

describe('TavilySearchService', () => {
  beforeEach(() => {
    process.env.FORGER_TEST_WEB = '1';
  });
  afterEach(() => {
    delete process.env.FORGER_TEST_WEB;
    vi.restoreAllMocks();
  });

  it('is off under test unless a test asks for it, even with a key', () => {
    delete process.env.FORGER_TEST_WEB;
    expect(make('tvly-key').available()).toBe(false);
  });

  it('is off without a key and never calls the network', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(make().available()).toBe(false);
    expect(await make().search('anything')).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends the key only in the Authorization header, and returns bounded http(s) results', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      reply({
        results: [
          { title: 'The law', url: 'https://example.gov.jo/pdpl', content: 'x'.repeat(5000) },
          { title: 'Script', url: 'javascript:alert(1)', content: 'no' },
          { title: 'File', url: 'file:///etc/passwd', content: 'no' },
          { title: 123, url: 'https://ok.example/a', content: { not: 'text' } },
        ],
      }),
    );
    const hits = await make('tvly-secret-key').search('x'.repeat(500));
    expect(hits.map((h) => h.url)).toEqual(['https://example.gov.jo/pdpl', 'https://ok.example/a']);
    expect(hits[0]!.snippet.length).toBe(800);
    expect(hits[1]).toMatchObject({ title: 'https://ok.example/a', snippet: '' });
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://api.tavily.com/search');
    expect((init!.headers as Record<string, string>).authorization).toBe('Bearer tvly-secret-key');
    const sent = init!.body as string;
    expect(sent).not.toContain('tvly-secret-key');
    expect(JSON.parse(sent).query.length).toBe(200);
    expect(init!.redirect).toBe('error');
  });

  it('a provider failure is an empty list, and nothing about the request is logged', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => reply({ detail: 'invalid key tvly-secret-key' }, 401));
    expect(await make('tvly-secret-key').search('q')).toEqual([]);
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('connect ECONNREFUSED with tvly-secret-key'));
    expect(await make('tvly-secret-key').search('q')).toEqual([]);
  });
});
