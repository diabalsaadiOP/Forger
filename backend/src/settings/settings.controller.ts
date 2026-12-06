import { Body, Controller, Get, HttpCode, Param, Post, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { addSkillSchema, setEnabledSchema, tabSchema, type AddSkill, type Tab } from './settings.schemas.js';
import { SettingsService, type SettingItemDto } from './settings.service.js';

const idSchema = z.string().min(1).max(200);

/** Shapes match `SettingItem` in frontend/src/lib/api/types.ts. */
@ApiTags('settings')
@Controller('projects/:id')
@UsePipes(new StandardSchemaValidationPipe())
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get('settings/:tab')
  @ApiOkResponse({ description: 'Team rows and this project rows for one tab; the UI resolves overrides' })
  list(@Param('id', { schema: idSchema }) id: string, @Param('tab', { schema: tabSchema }) tab: Tab): Promise<SettingItemDto[]> {
    return this.settings.list(id, tab);
  }

  @Post('skills')
  @HttpCode(201)
  addSkill(@Param('id', { schema: idSchema }) id: string, @Body({ schema: addSkillSchema }) body: AddSkill): Promise<SettingItemDto> {
    return this.settings.addSkill(id, body);
  }

  @Post('skills/:skillId')
  @HttpCode(200)
  setEnabled(
    @Param('id', { schema: idSchema }) id: string,
    @Param('skillId', { schema: idSchema }) skillId: string,
    @Body({ schema: setEnabledSchema }) body: { enabled: boolean },
  ): Promise<SettingItemDto> {
    return this.settings.setSkillEnabled(id, skillId, body.enabled);
  }
}
