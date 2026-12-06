import { CurrentTeam } from './current-team.js';
import { SessionController } from './session.controller.js';

describe('SessionController', () => {
  it('returns user and team from CurrentTeam', () => {
    const current = new CurrentTeam();
    expect(new SessionController(current).session()).toEqual({
      user: { name: 'Diab Al Sadi', role: 'owner' },
      team: { id: current.teamId, name: 'Optimum Partners' },
    });
  });
});
