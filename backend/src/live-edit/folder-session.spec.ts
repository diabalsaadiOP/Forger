import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FolderSession, MAX_FILES_PER_EDIT, type WriteEvent } from './folder-session.js';

describe('FolderSession: a model that tries to leave the folder', () => {
  let root: string;
  let dir: string;
  let outside: string;
  let s: FolderSession;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'forger-folder-'));
    dir = join(root, 'project');
    outside = join(root, 'outside');
    mkdirSync(join(dir, 'src'), { recursive: true });
    mkdirSync(join(dir, '.git'));
    mkdirSync(join(dir, 'node_modules/x'), { recursive: true });
    mkdirSync(outside);
    writeFileSync(join(dir, 'src/a.ts'), 'export const a = 1;\n');
    writeFileSync(join(dir, '.env'), 'SECRET=1\n');
    writeFileSync(join(dir, '.git/config'), '[core]\n');
    writeFileSync(join(outside, 'secret.txt'), 'top secret\n');
    s = new FolderSession(dir);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('refuses absolute paths, .. and paths that normalise out of the folder, for reading and writing', async () => {
    for (const p of ['/etc/passwd', '../outside/secret.txt', 'src/../../outside/secret.txt', 'C:\\Windows\\x', 'a\0b']) {
      await expect(s.readFile(p), p).rejects.toThrow();
      await expect(s.writeFile(p, 'x'), p).rejects.toThrow();
    }
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('top secret\n');
  });

  it('refuses a symlink that points outside, as a file and as a folder, and writing through it', async () => {
    symlinkSync(join(outside, 'secret.txt'), join(dir, 'src/link.txt'));
    symlinkSync(outside, join(dir, 'src/linkdir'));
    await expect(s.readFile('src/link.txt')).rejects.toThrow();
    await expect(s.writeFile('src/link.txt', 'pwned')).rejects.toThrow();
    await expect(s.readFile('src/linkdir/secret.txt')).rejects.toThrow();
    await expect(s.writeFile('src/linkdir/new.txt', 'pwned')).rejects.toThrow();
    expect(existsSync(join(outside, 'new.txt'))).toBe(false);
    expect(readFileSync(join(outside, 'secret.txt'), 'utf8')).toBe('top secret\n');
  });

  it('keeps git, secrets, dependencies and workflow files off limits, and hides them from listing and search', async () => {
    for (const p of ['.git/config', '.env', '.env.local', 'node_modules/x/index.js', '.github/workflows/ci.yml', '.gitmodules', 'sub/.git/hooks/pre-commit']) {
      await expect(s.readFile(p), p).rejects.toThrow('not available');
      await expect(s.writeFile(p, 'x'), p).rejects.toThrow('not available');
    }
    expect(await s.listFiles()).toEqual(['./src/a.ts']);
    expect(await s.search('SECRET|core')).toBe('');
  });

  it('writes a new file inside the folder, reports the diff, and restore puts everything back exactly', async () => {
    const events: WriteEvent[] = [];
    s.onWrite = (e) => events.push(e);
    await s.writeFile('src/a.ts', 'export const a = 2;\n');
    await s.writeFile('src/deep/new.ts', 'export const n = 1;\n');
    expect(events.map((e) => [e.path, e.isNew, e.added, e.removed])).toEqual([['src/a.ts', false, 1, 1], ['src/deep/new.ts', true, 1, 0]]);
    expect(readFileSync(join(dir, 'src/a.ts'), 'utf8')).toBe('export const a = 2;\n');
    await s.restore();
    expect(readFileSync(join(dir, 'src/a.ts'), 'utf8')).toBe('export const a = 1;\n');
    expect(existsSync(join(dir, 'src/deep/new.ts'))).toBe(false);
  });

  it('one edit may touch only a few files, but the same file can be rewritten', async () => {
    for (let i = 0; i < MAX_FILES_PER_EDIT; i++) await s.writeFile(`src/f${i}.ts`, 'x\n');
    await expect(s.writeFile('src/one-too-many.ts', 'x\n')).rejects.toThrow('should be a run');
    await expect(s.writeFile('src/f0.ts', 'y\n')).resolves.toBeDefined();
    expect(s.touched).toHaveLength(MAX_FILES_PER_EDIT);
  });

  it('finds text with search and lists up to three levels', async () => {
    expect(await s.search('const a')).toBe('src/a.ts:1:export const a = 1;');
    await expect(s.search('(')).rejects.toThrow('regular expression');
  });
});
