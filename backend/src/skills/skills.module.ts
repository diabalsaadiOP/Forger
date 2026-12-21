import { Global, Module } from '@nestjs/common';
import { SKILL_GUIDANCE } from '../contracts/services.js';
import { SkillLibrary } from './skill-library.service.js';

@Global()
@Module({ providers: [SkillLibrary, { provide: SKILL_GUIDANCE, useExisting: SkillLibrary }], exports: [SKILL_GUIDANCE] })
export class SkillsModule {}
