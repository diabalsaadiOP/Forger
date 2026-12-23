import { lstat, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { SandboxError } from '../sandbox/sandbox.types.js';
import { lineDiff, type FileChange } from './line-diff.js';

/** Paths a live edit may never read or write: git's own files, secrets, dependencies, workflow files, and build output. */
const FORBIDDEN = /(^|\/)(\.git|node_modules|\.github\/workflows|\.next|dist|build|coverage)(\/|$)|(^|\/)\.gitmodules$|(^|\/)\.env(\.|$)|(^|\/)\.(npmrc|netrc)$/i;
const SKIP_LISTING = /(^|\/)(\.git|node_modules|\.next|dist|build|coverage|\.turbo|\.expo)(\/|$)/;
const MAX_READ = 200_000;
const MAX_WRITE = 200_000;
export const MAX_FILES_PER_EDIT = 8;
const MAX_LIST = 400;
const MAX_MATCHES = 80;

export interface WriteEvent extends FileChange {
  path: string;
  isNew: boolean;
}

/**
 * The files of one project folder, as a model sees them in a live edit. Every path is checked to stay inside the folder (no absolute
 * paths, no `..`, no symlinks in or out), git's files, secrets and dependencies are off limits, and one edit may touch only a few files.
 * It records what each written file held before, so the whole edit can be undone exactly.
 */
export class FolderSession {
  private readonly originals = new Map<string, string | null>();
  /** Called after each write with the diff of that file. */
  onWrite: (e: WriteEvent) => void = () => undefined;

  constructor(readonly dir: string) {}

  get touched(): string[] {
    return [...this.originals.keys()];
  }
  originalOf(path: string): string | null | undefined {
    return this.originals.get(path);
  }

  private clean(path: string): string {
    if (typeof path !== 'string' || !path || path.length > 500 || path.includes('\0')) throw new SandboxError('The path is not valid.');
    const rel = path.replace(/^\.\//, '');
    if (rel.startsWith('/') || /^[a-zA-Z]:/.test(rel) || rel.split('/').includes('..')) throw new SandboxError('Paths are relative to the project folder and cannot leave it.');
    return rel;
  }

  /** The absolute path, after checking that no part of it leads outside the folder through a symlink. */
  private async safe(path: string, { forWrite }: { forWrite: boolean }): Promise<{ rel: string; abs: string }> {
    const rel = this.clean(path);
    if (FORBIDDEN.test(rel)) throw new SandboxError('This path is not available to edits.');
    const abs = resolve(this.dir, rel);
    const root = await realpath(this.dir);
    if (!resolve(abs).startsWith(resolve(this.dir) + sep)) throw new SandboxError('Paths cannot leave the project folder.');
    let probe = abs;
    for (;;) {
      try {
        const real = await realpath(probe);
        if (real !== root && !real.startsWith(root + sep)) throw new SandboxError('Paths cannot leave the project folder.');
        break;
      } catch (e) {
        if (e instanceof SandboxError) throw e;
        const parent = dirname(probe);
        if (parent === probe) throw new SandboxError('The path is not valid.');
        probe = parent; // the file or folder does not exist yet: judge the nearest one that does
      }
    }
    const info = await lstat(abs).catch(() => null);
    if (info?.isSymbolicLink()) throw new SandboxError('Symbolic links are not available to edits.');
    if (forWrite && info?.isDirectory()) throw new SandboxError('That path is a folder.');
    return { rel, abs };
  }

  async readFile(path: string): Promise<{ content: string; truncated: boolean }> {
    const { abs } = await this.safe(path, { forWrite: false });
    const text = await readFile(abs, 'utf8').catch(() => {
      throw new SandboxError('No such file.');
    });
    return text.length > MAX_READ ? { content: text.slice(0, MAX_READ), truncated: true } : { content: text, truncated: false };
  }

  async listFiles(dir = '.'): Promise<string[]> {
    const start = dir === '.' ? '' : (await this.safe(dir, { forWrite: false })).rel;
    const out: string[] = [];
    const walk = async (rel: string, depth: number): Promise<void> => {
      const entries = await readdir(join(this.dir, rel), { withFileTypes: true }).catch(() => []);
      for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (SKIP_LISTING.test(r) || e.isSymbolicLink() || out.length >= MAX_LIST) continue;
        if (e.isDirectory()) {
          if (depth < 3) await walk(r, depth + 1);
        } else if (!FORBIDDEN.test(r)) out.push(`./${r}`);
      }
    };
    await walk(start, 0);
    return out;
  }

  async search(pattern: string, dir?: string): Promise<string> {
    let re: RegExp;
    try {
      re = new RegExp(pattern);
    } catch {
      throw new SandboxError('The pattern is not a valid regular expression.');
    }
    const found: string[] = [];
    for (const f of await this.listFiles(dir ?? '.')) {
      if (found.length >= MAX_MATCHES) break;
      const text = await readFile(join(this.dir, f), 'utf8').catch(() => '');
      if (text.length > MAX_READ) continue;
      text.split('\n').forEach((line, i) => {
        if (found.length < MAX_MATCHES && re.test(line)) found.push(`${f.slice(2)}:${i + 1}:${line.slice(0, 200)}`);
      });
    }
    return found.join('\n');
  }

  async writeFile(path: string, content: string): Promise<{ bytes: number }> {
    const { rel, abs } = await this.safe(path, { forWrite: true });
    if (content.length > MAX_WRITE) throw new SandboxError('The file is too large for a quick edit.');
    if (!this.originals.has(rel) && this.originals.size >= MAX_FILES_PER_EDIT) throw new SandboxError(`A quick edit changes at most ${MAX_FILES_PER_EDIT} files. This change is bigger: it should be a run.`);
    const before = await readFile(abs, 'utf8').catch(() => null);
    if (!this.originals.has(rel)) this.originals.set(rel, before);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, content, 'utf8');
    this.onWrite({ path: rel, isNew: before === null, ...lineDiff(rel, before, content) });
    return { bytes: Buffer.byteLength(content) };
  }

  /** The folder as it was before the edit: every written file back to what it held, and every file the edit created removed. */
  async restore(): Promise<void> {
    for (const [rel, before] of this.originals) {
      const abs = resolve(this.dir, rel);
      if (before === null) await rm(abs, { force: true });
      else await writeFile(abs, before, 'utf8');
    }
    this.originals.clear();
  }
}
