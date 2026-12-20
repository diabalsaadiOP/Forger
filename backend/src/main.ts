import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';
import { UPLOAD_PATH, uploadBodyParser } from './foundation/upload-body.js';
import type { Env } from './config/env.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  app.setGlobalPrefix('api');
  app.enableCors({ origin: config.get('CORS_ORIGIN', { infer: true }).split(',') });
  app.use(UPLOAD_PATH, uploadBodyParser); // before the default parser (it skips a body that is already parsed): only uploads may be large
  app.enableShutdownHooks(); // closes the pg pool and the Neo4j driver on SIGTERM

  const docs = new DocumentBuilder().setTitle('Forger API').setVersion('0.1.0').build();
  SwaggerModule.setup('api/docs', app, () => SwaggerModule.createDocument(app, docs));

  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
