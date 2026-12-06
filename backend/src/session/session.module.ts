import { Global, Module } from '@nestjs/common';
import { CurrentTeam } from './current-team.js';
import { SessionController } from './session.controller.js';

@Global()
@Module({ controllers: [SessionController], providers: [CurrentTeam], exports: [CurrentTeam] })
export class SessionModule {}
