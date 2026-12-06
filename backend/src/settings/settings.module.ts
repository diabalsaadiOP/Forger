import { Global, Module } from '@nestjs/common';
import { SETTINGS_READER } from '../contracts/services.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Global()
@Module({
  controllers: [SettingsController],
  providers: [SettingsService, { provide: SETTINGS_READER, useExisting: SettingsService }],
  exports: [SETTINGS_READER],
})
export class SettingsModule {}
