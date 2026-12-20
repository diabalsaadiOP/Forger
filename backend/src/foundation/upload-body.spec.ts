import { Body, Controller, Post, type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { UPLOAD_PATH, uploadBodyParser } from './upload-body.js';

@Controller('api')
class Echo {
  @Post('echo')
  echo(@Body() body: { name?: string }) {
    return { name: body?.name ?? null };
  }
  @Post('projects/:id/documents')
  upload(@Body() body: { contentBase64?: string }) {
    return { length: body?.contentBase64?.length ?? null };
  }
}

describe('upload body parser (wired like main.ts)', () => {
  let app: INestApplication<App>;
  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [Echo] }).compile();
    app = moduleRef.createNestApplication();
    app.use(UPLOAD_PATH, uploadBodyParser);
    await app.init();
  });
  afterAll(() => app.close());

  it('every other route still gets its JSON body parsed (the default parser must not be skipped) and keeps the small limit', async () => {
    const ok = await request(app.getHttpServer()).post('/api/echo').send({ name: 'hello' }).expect(201);
    expect(ok.body).toEqual({ name: 'hello' });
    await request(app.getHttpServer()).post('/api/echo').send({ name: 'x'.repeat(200_000) }).expect(413);
  });

  it('the documents route accepts a body up to the 5 MB file (as base64) and no more', async () => {
    const fiveMb = Buffer.alloc(5 * 1024 * 1024).toString('base64');
    const ok = await request(app.getHttpServer()).post('/api/projects/p1/documents').send({ contentBase64: fiveMb }).expect(201);
    expect(ok.body.length).toBe(fiveMb.length);
    await request(app.getHttpServer()).post('/api/projects/p1/documents').send({ contentBase64: 'A'.repeat(8 * 1024 * 1024) }).expect(413);
  });
});
