import { ServiceUnavailableException } from '@nestjs/common';
import { HealthController } from './health.controller.js';

const db = (ok: boolean) => ({ execute: ok ? vi.fn().mockResolvedValue([]) : vi.fn().mockRejectedValue(new TypeError('secret detail')) });
const graph = (ok: boolean) => ({ ping: ok ? vi.fn().mockResolvedValue(undefined) : vi.fn().mockRejectedValue(new Error('x')) });
const sandbox = (up: boolean) => ({ status: vi.fn().mockResolvedValue(up ? { status: 'up', runtime: 'podman 5' } : { status: 'down', runtime: 'podman', reason: 'image not pulled' }) });
const make = (pg: boolean, n4: boolean, sb = true) => new HealthController(db(pg) as never, graph(n4) as never, sandbox(sb) as never);

describe('HealthController', () => {
  it('reports ok with both databases up and keeps the old fields', async () => {
    const res = await make(true, true).check();
    expect(res).toMatchObject({ status: 'ok', postgres: { status: 'up' }, neo4j: { status: 'up' } });
    expect(typeof res.uptime).toBe('number');
    expect(typeof res.timestamp).toBe('string');
  });

  it('reports the sandbox as informational: down does not fail the health check', async () => {
    const res = await make(true, true, false).check();
    expect(res).toMatchObject({ status: 'ok', sandbox: { status: 'down', reason: 'image not pulled' } });
  });

  it('answers 503 with status error when a database is down, without leaking the message', async () => {
    const err = await make(false, true).check().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ServiceUnavailableException);
    const body = (err as ServiceUnavailableException).getResponse() as Record<string, unknown>;
    expect(body).toMatchObject({ status: 'error', postgres: { status: 'down', error: 'TypeError' }, neo4j: { status: 'up' } });
    expect(JSON.stringify(body)).not.toContain('secret detail');
  });
});
