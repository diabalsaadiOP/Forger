import { ConflictException } from '@nestjs/common';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalReposService } from './local-repos.service.js';

const git = (dir: string, ...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, HOME: tmpdir(), GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

describe('LocalReposService', () => {
  let base: string;
  let repos: LocalReposService;
  const before = process.env.FORGER_PROJECTS_DIR;

  beforeEach(() => {
    base = mkdtempSync(join(tmpdir(), 'forger-projects-test-'));
    process.env.FORGER_PROJECTS_DIR = base;
    repos = new LocalReposService();
  });
  afterEach(() => {
    rmSync(base, { recursive: true, force: true });
    if (before === undefined) delete process.env.FORGER_PROJECTS_DIR;
    else process.env.FORGER_PROJECTS_DIR = before;
  });

  it('creates a git folder on main with a first commit, a README and a .gitignore', async () => {
    const dir = await repos.create('hotel-desk', 'Hotel Desk');
    expect(dir).toBe(join(base, 'hotel-desk'));
    expect(git(dir, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main');
    expect(git(dir, 'log', '--format=%an <%ae> %s')).toBe('Forger <forger@localhost> Initial commit');
    expect(readFileSync(join(dir, 'README.md'), 'utf8')).toContain('# Hotel Desk');
    expect(readFileSync(join(dir, '.gitignore'), 'utf8')).toContain('node_modules/');
    expect(git(dir, 'status', '--porcelain')).toBe(''); // everything is committed
  });

  it('never reuses an existing folder (it may hold someone else\'s work) and never overwrites it', async () => {
    mkdirSync(join(base, 'taken'));
    writeFileSync(join(base, 'taken', 'mine.txt'), 'keep me');
    await expect(repos.create('taken', 'Taken')).rejects.toBeInstanceOf(ConflictException);
    expect(readFileSync(join(base, 'taken', 'mine.txt'), 'utf8')).toBe('keep me');
    expect(existsSync(join(base, 'taken', '.git'))).toBe(false);
  });

  it('only a local:<slug> value resolves, and only inside the projects directory', () => {
    expect(repos.pathOf('local:hotel-desk')).toBe(join(base, 'hotel-desk'));
    for (const bad of ['github.com/o/r', 'local:', 'local:../etc', 'local:a/b', 'local:Hotel', 'local:-x', `local:${'a'.repeat(41)}`, 'local:a b', '/etc/passwd', 'file:///etc', 'local:..']) expect(repos.pathOf(bad), bad).toBeNull();
    expect(repos.isLocal('local:ok-1')).toBe(true);
    expect(repos.isLocal('github.com/o/r')).toBe(false);
  });

  it('refuses a slug that would leave the directory and creates nothing', async () => {
    await expect(repos.create('../escape', 'x')).rejects.toThrow();
    await expect(repos.create('a/b', 'x')).rejects.toThrow();
    expect(existsSync(join(base, '..', 'escape'))).toBe(false);
  });
});
