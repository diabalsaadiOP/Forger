import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';

// Needs backend/.env (read-only queries against Neon and Aura: `select 1`, `RETURN 1`).
describe('Foundation endpoints (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
  });

  it('GET /api/health reports both databases', () => {
    return request(app.getHttpServer())
      .get('/api/health')
      .expect(200)
      .expect((res) => {
        expect(res.body).toMatchObject({ status: 'ok', postgres: { status: 'up' }, neo4j: { status: 'up' } });
        expect(typeof res.body.uptime).toBe('number');
      });
  });

  it('GET /api/auth/session matches the Session type', () => {
    return request(app.getHttpServer())
      .get('/api/auth/session')
      .expect(200)
      .expect((res) => {
        expect(res.body).toEqual({
          user: { name: expect.any(String), role: expect.stringMatching(/^(owner|member)$/) },
          team: { id: expect.any(String), name: expect.any(String) },
        });
      });
  });

  afterAll(async () => {
    await app.close();
  });
});
