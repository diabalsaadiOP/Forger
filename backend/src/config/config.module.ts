import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { validateEnv, type Env } from './env.js';

/** Typed `ConfigService`: inject as `ConfigService<Env, true>` and call `config.get('DATABASE_URL', { infer: true })`. */
export type AppConfigService = ConfigService<Env, true>;

// ConfigModule loads `.env` from the process cwd (backend/) for start, start:dev and start:prod;
// real environment variables win over the file.
@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true, validate: validateEnv })],
})
export class AppConfigModule {}
