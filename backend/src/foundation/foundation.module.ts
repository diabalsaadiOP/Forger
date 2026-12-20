import { Global, Module } from '@nestjs/common';
import { PROJECT_DOCS } from '../contracts/services.js';
import { FoundationController } from './foundation.controller.js';
import { FoundationService } from './foundation.service.js';

@Global()
@Module({
  controllers: [FoundationController],
  providers: [FoundationService, { provide: PROJECT_DOCS, useExisting: FoundationService }],
  exports: [PROJECT_DOCS],
})
export class FoundationModule {}
