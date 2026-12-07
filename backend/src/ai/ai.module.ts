import { Global, Module } from '@nestjs/common';
import { ModelRegistry } from './model-registry.js';
import { DEFAULT_RETRY_POLICY, PROVIDER_RETRY } from './provider-retry.js';

@Global()
@Module({
  providers: [ModelRegistry, { provide: PROVIDER_RETRY, useValue: DEFAULT_RETRY_POLICY }],
  exports: [ModelRegistry, PROVIDER_RETRY],
})
export class AiModule {}
