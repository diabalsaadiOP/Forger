import { effective } from './resolve-overrides.js';
import { parseGitUrl } from './git-url.js';

describe('parseGitUrl', () => {
  it('accepts https repos and derives the name', () => {
    expect(parseGitUrl(' https://github.com/acme/my-skill.git/ ')).toEqual({ ok: true, url: 'https://github.com/acme/my-skill.git', name: 'my-skill' });
  });

  it.each([
    '',
    '   ',
    'http://github.com/a/b',
    'ssh-style:a/b.git',
    'ssh://github.com/a/b',
    'https://u:p@github.com/a/b',
    'https://github.com',
    'nope',
    `https://x.com/${'a'.repeat(300)}`,
    // host hardening
    'https://127.0.0.1/a/b',
    'https://2130706433/a/b',
    'https://0x7f.1/a/b',
    'https://[::1]/a/b',
    'https://localhost/a/b',
    'https://localhost./a/b',
    'https://app.localhost/a/b',
    'https://printer.local/a/b',
    'https://git.internal/a/b',
    'https://intranet/a/b',
  ])('rejects %j', (v) => expect(parseGitUrl(v).ok).toBe(false));
});

describe('effective', () => {
  const row = (id: string, name: string, projectId: string | null, enabled: boolean | null = true) => ({ id, name, projectId, enabled });
  it('a project row overrides the team row of the same name', () => {
    expect(effective([row('a', 'x', null), row('b', 'x', 'p'), row('c', 'y', null)]).map((r) => r.id)).toEqual(['b', 'c']);
  });
  it('a disabled project row overrides nothing and is dropped', () => {
    expect(effective([row('a', 'x', null), row('b', 'x', 'p', false)]).map((r) => r.id)).toEqual(['a']);
  });
  it('drops disabled team rows and keeps rows without an enabled flag', () => {
    expect(effective([row('a', 'x', null, false), row('b', 'y', null, null)]).map((r) => r.id)).toEqual(['b']);
  });
});
