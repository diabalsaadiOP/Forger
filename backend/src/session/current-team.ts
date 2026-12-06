import { Injectable } from '@nestjs/common';

/**
 * The caller's team and user. Every service takes `teamId` from here, never from the request.
 * shortcut: one hard-coded team and user, replace with the real session when auth lands (M1);
 * only this class changes, callers keep using `currentTeam.teamId`.
 */
@Injectable()
export class CurrentTeam {
  readonly teamId = 'optimum';
  readonly team = { id: this.teamId, name: 'Optimum Partners' };
  readonly user: { name: string; role: 'owner' | 'member' } = { name: 'Diab Al Sadi', role: 'owner' };
}
