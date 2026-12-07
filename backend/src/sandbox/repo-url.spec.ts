import { isPrivateAddress, normalizeRepoUrl, parseGithubRepo } from './repo-url.js';

describe('normalizeRepoUrl', () => {
  it('turns the stored value into a clone URL', () => {
    expect(normalizeRepoUrl('github.com/acme/app')).toEqual({ url: 'https://github.com/acme/app.git', host: 'github.com' });
    expect(normalizeRepoUrl('https://GitHub.com/acme/app.git/').url).toBe('https://github.com/acme/app.git');
  });

  it.each([
    'http://github.com/a/b',
    'ssh://github.com/a/b',
    'git@github.com:a/b.git',
    'https://user:pw@github.com/a/b',
    'https://token@github.com/a/b',
    'https://127.0.0.1/a/b',
    'https://[::1]/a/b',
    'https://2130706433/a/b',
    'https://0x7f.1/a/b',
    'https://10.0.0.5/a/b',
    'https://localhost/a/b',
    'https://foo.localhost/a/b',
    'https://git.internal/a/b',
    'https://nas.local/a/b',
    'https://intranet/a/b',
    'https://github.com:8443/a/b',
    'https://github.com/onlyowner',
    'https://github.com/a/b?x=1',
    'file:///tmp/repo',
    '/tmp/repo',
    'https://github.com/a/b c',
    '',
  ])('rejects %s', (url) => {
    expect(() => normalizeRepoUrl(url)).toThrow();
  });

  it('accepts a local path or file:// only with allowLocal', () => {
    expect(normalizeRepoUrl('/tmp/repo.git', { allowLocal: true })).toEqual({ url: 'file:///tmp/repo.git', host: null });
    expect(normalizeRepoUrl('file:///tmp/repo.git', { allowLocal: true }).host).toBeNull();
  });
});

describe('isPrivateAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.16.5.5', '169.254.169.254', '100.64.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1'])('%s is private', (a) =>
    expect(isPrivateAddress(a)).toBe(true),
  );
  it.each(['140.82.112.3', '8.8.8.8', '2606:4700::1111'])('%s is public', (a) => expect(isPrivateAddress(a)).toBe(false));
});

describe('parseGithubRepo', () => {
  it.each([
    'github.com/acme/app',
    'https://github.com/acme/app',
    'https://github.com/acme/app.git',
    'https://www.github.com/acme/app/',
    'HTTPS://GitHub.com/acme/app.git',
  ])('normalises %s', (raw) => {
    expect(parseGithubRepo(raw)).toBe('github.com/acme/app');
  });

  it('keeps dots, dashes and underscores in owner and repo', () => {
    expect(parseGithubRepo('github.com/a-b_c/my.repo-1')).toBe('github.com/a-b_c/my.repo-1');
  });

  it.each([
    'github.com/acme',
    'github.com/acme/app/tree/main',
    'github.com/acme/app/issues',
    'https://gitlab.com/acme/app',
    'https://evil.github.com/acme/app',
    'https://github.com.evil.com/acme/app',
    'http://github.com/acme/app',
    'https://user:pw@github.com/acme/app',
    'https://github.com/acme/app?x=1',
    'https://github.com/acme/app#frag',
    'https://github.com:8443/acme/app',
    'https://140.82.112.3/acme/app',
    'https://[::1]/acme/app',
    'https://github.com/acme/%41pp',
    'https://github.com/acme/ap$p',
    'github.com/acme/..',
    'github.com/../app',
    'git@github.com:acme/app.git',
    'file:///tmp/x/y',
    '/tmp/x/y',
    '',
  ])('rejects %s', (raw) => {
    expect(() => parseGithubRepo(raw)).toThrow();
  });
});
