import { Global, Module } from '@nestjs/common';
import { USAGE_RECORDER } from '../contracts/services.js';
import { UsageController } from './usage.controller.js';
import { UsageService } from './usage.service.js';

@Global()
@Module({
  controllers: [UsageController],
  providers: [UsageService, { provide: USAGE_RECORDER, useExisting: UsageService }],
  exports: [USAGE_RECORDER],
})
export class UsageModule {}
