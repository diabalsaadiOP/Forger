import { Global, Module } from '@nestjs/common';
import { ModelRegistry } from './model-registry.js';

@Global()
@Module({ providers: [ModelRegistry], exports: [ModelRegistry] })
export class AiModule {}
