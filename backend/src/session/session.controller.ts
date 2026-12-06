import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { CurrentTeam } from './current-team.js';

@ApiTags('auth')
@Controller('auth')
export class SessionController {
  constructor(private readonly current: CurrentTeam) {}

  /** Matches `Session` in frontend/src/lib/api/types.ts. */
  @Get('session')
  @ApiOkResponse({ description: 'The current user and team (stub until auth lands)' })
  session() {
    return { user: this.current.user, team: this.current.team };
  }
}
