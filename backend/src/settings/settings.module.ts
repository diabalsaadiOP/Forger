import { Global, Module } from '@nestjs/common';
import { PERSONA_WRITER, SETTINGS_READER } from '../contracts/services.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Global()
@Module({
  controllers: [SettingsController],
  providers: [SettingsService, { provide: SETTINGS_READER, useExisting: SettingsService }, { provide: PERSONA_WRITER, useExisting: SettingsService }],
  exports: [SETTINGS_READER, PERSONA_WRITER],
})
export class SettingsModule {}
