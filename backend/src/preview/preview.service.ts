import { ConflictException, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { planPreview, type PreviewPlan } from './preview-plan.js';

export type PreviewStatus = 'stopped' | 'installing' | 'starting' | 'running' | 'failed';
export interface PreviewState {
  status: PreviewStatus;
  kind?: 'web' | 'expo';
  /** The app, to show in a frame. */
  url?: string;
  /** Expo only: the address Expo Go opens, and the same as a QR code image (data URL). */
  expoUrl?: string;
  expoQr?: string;
  /** What is running, one line per process: shown before and while it runs. */
  commands?: string[];
  error?: string;
  /** The last lines the processes printed (no colors). */
  logs: string[];
}

const PORT_FROM = 5300;
const PORT_TO = 5399;
const MAX_PREVIEWS = 2;
const MAX_LOG_LINES = 200;
const READY_TIMEOUT_MS = 120_000;
const INSTALL_TIMEOUT_MS = 300_000;
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g; // eslint-disable-line no-control-regex

interface Entry {
  state: PreviewState;
  children: ChildProcess[];
  stopped: boolean;
}

/** An environment with only what a dev server needs. Forger's own keys and database addresses are never passed on. */
export function scrubbedEnv(port: number, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const keep = ['PATH', 'HOME', 'LANG', 'USER', 'SHELL', 'TMPDIR', 'XDG_CACHE_HOME', 'NVM_DIR', 'NVM_BIN'];
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'development', PORT: String(port), HOST: '127.0.0.1', BROWSER: 'none', CI: '1', FORCE_COLOR: '0', EXPO_NO_TELEMETRY: '1', NEXT_TELEMETRY_DISABLED: '1' };
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  return { ...env, ...extra };
}

const lanAddress = (): string | undefined =>
  Object.values(networkInterfaces()).flat().find((i) => i?.family === 'IPv4' && !i.internal)?.address;

const portFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = createServer();
    s.once('error', () => resolve(false));
    s.listen(port, '127.0.0.1', () => s.close(() => resolve(true)));
  });

async function freePort(taken: Set<number>): Promise<number | null> {
  for (let p = PORT_FROM; p <= PORT_TO; p++) if (!taken.has(p) && (await portFree(p))) return p;
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs a local project's dev server on this machine so the chat can show the app. One preview per project, at most two at once.
 * It starts only when the user asks (the controller), runs only what preview-plan.ts allows, with a scrubbed environment, and installs
 * dependencies with `--ignore-scripts`. The processes are killed when the preview is stopped and when the backend shuts down.
 */
@Injectable()
export class PreviewService implements OnModuleDestroy {
  private readonly log = new Logger(PreviewService.name);
  private readonly entries = new Map<string, Entry>();

  state(key: string): PreviewState {
    return this.entries.get(key)?.state ?? { status: 'stopped', logs: [] };
  }

  async start(key: string, dir: string): Promise<PreviewState> {
    const existing = this.entries.get(key);
    if (existing && ['installing', 'starting', 'running'].includes(existing.state.status)) return existing.state;
    if ([...this.entries.values()].filter((e) => ['installing', 'starting', 'running'].includes(e.state.status)).length >= MAX_PREVIEWS) throw new ConflictException(`At most ${MAX_PREVIEWS} previews can run at once. Stop one first.`);
    const taken = new Set([...this.entries.values()].map((e) => Number(new URL(e.state.url ?? 'http://x:0').port)).filter(Boolean));
    const port = await freePort(taken);
    if (!port) throw new ConflictException('No free port for the preview.');
    const planned = planPreview({ read: (d) => (existsSync(join(dir, d, 'package.json')) ? readFileSync(join(dir, d, 'package.json'), 'utf8') : null), port });
    const entry: Entry = { state: { status: 'installing', logs: [] }, children: [], stopped: false };
    if (!planned.ok) {
      entry.state = { status: 'failed', error: planned.reason, logs: [] };
      this.entries.set(key, entry);
      return entry.state;
    }
    entry.state = { status: 'installing', kind: planned.plan.kind, commands: planned.plan.processes.map((p) => (p.dir === '.' ? p.display : `${p.dir}: ${p.display}`)), logs: [] };
    this.entries.set(key, entry);
    void this.run(entry, dir, planned.plan, port); // runs in the background; the state is polled
    return entry.state;
  }

  async stop(key: string): Promise<PreviewState> {
    const entry = this.entries.get(key);
    if (entry) await this.kill(entry);
    this.entries.delete(key);
    return { status: 'stopped', logs: [] };
  }

  async onModuleDestroy(): Promise<void> {
    await Promise.all([...this.entries.values()].map((e) => this.kill(e)));
  }

  private say(entry: Entry, text: string) {
    for (const line of text.replace(ANSI, '').split(/\r?\n/)) if (line.trim()) entry.state.logs.push(line.slice(0, 300));
    if (entry.state.logs.length > MAX_LOG_LINES) entry.state.logs.splice(0, entry.state.logs.length - MAX_LOG_LINES);
  }

  private fail(entry: Entry, error: string) {
    if (entry.stopped) return;
    entry.state.status = 'failed';
    entry.state.error = error;
    void this.kill(entry);
  }

  private spawnIn(entry: Entry, cwd: string, command: string[], env: NodeJS.ProcessEnv, label: string): ChildProcess {
    const child = spawn(command[0]!, command.slice(1), { cwd, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    entry.children.push(child);
    child.stdout?.on('data', (d: Buffer) => this.say(entry, `[${label}] ${d.toString()}`));
    child.stderr?.on('data', (d: Buffer) => this.say(entry, `[${label}] ${d.toString()}`));
    child.on('error', (e) => this.fail(entry, `Could not start ${command[0]}: ${e.message}`));
    return child;
  }

  private exited(child: ChildProcess, ms: number): Promise<number | null> {
    return new Promise((resolve) => {
      if (child.exitCode !== null) return resolve(child.exitCode);
      const t = setTimeout(() => resolve(null), ms);
      child.once('exit', (code) => (clearTimeout(t), resolve(code ?? 1)));
    });
  }

  private async run(entry: Entry, dir: string, plan: PreviewPlan, port: number): Promise<void> {
    try {
      for (const p of plan.processes) {
        const cwd = join(dir, p.dir);
        if (existsSync(join(cwd, 'node_modules')) || !existsSync(join(cwd, 'package.json'))) continue;
        this.say(entry, `Installing dependencies in ${p.dir} (scripts disabled)...`);
        const code = await this.exited(this.spawnIn(entry, cwd, ['npm', 'install', '--ignore-scripts', '--no-audit', '--no-fund'], scrubbedEnv(port), 'install'), INSTALL_TIMEOUT_MS);
        if (entry.stopped) return;
        if (code !== 0) return this.fail(entry, code === null ? 'Installing the dependencies took too long.' : `Installing the dependencies failed (exit ${code}). See the log.`);
      }
      entry.state.status = 'starting';
      const web = plan.processes.find((p) => p.name === 'web')!;
      for (const p of plan.processes) {
        const env = scrubbedEnv(p.port ?? port);
        if (!p.port) delete env.PORT; // the api keeps its own default port
        const child = this.spawnIn(entry, join(dir, p.dir), p.command, env, p.name);
        child.on('exit', (code) => {
          if (!entry.stopped && p.name === 'web' && entry.state.status !== 'running') this.fail(entry, `The dev server stopped (exit ${code ?? '?'}). See the log.`);
        });
      }
      const deadline = Date.now() + READY_TIMEOUT_MS;
      while (!entry.stopped && entry.state.status === 'starting' && Date.now() < deadline) {
        if (await this.answers(web.port ?? port)) break;
        await sleep(700);
      }
      if (entry.stopped || entry.state.status !== 'starting') return;
      if (!(await this.answers(web.port ?? port))) return this.fail(entry, 'The dev server did not answer in time. See the log.');
      entry.state.url = `http://127.0.0.1:${web.port ?? port}`;
      if (plan.kind === 'expo') {
        const ip = lanAddress();
        if (ip) {
          entry.state.expoUrl = `exp://${ip}:${web.port ?? port}`;
          entry.state.expoQr = await QRCode.toDataURL(entry.state.expoUrl, { margin: 1, width: 220 });
        }
      }
      entry.state.status = 'running';
    } catch (e) {
      this.log.warn(`Preview failed: ${e instanceof Error ? e.message : String(e)}`);
      this.fail(entry, 'The preview could not be started.');
    }
  }

  private async answers(port: number): Promise<boolean> {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) });
      await r.arrayBuffer().catch(() => undefined);
      return true; // any HTTP answer means the server is up (a 404 or 500 page included)
    } catch {
      return false;
    }
  }

  private async kill(entry: Entry): Promise<void> {
    entry.stopped = true;
    const signal = (sig: NodeJS.Signals) => {
      for (const c of entry.children) {
        if (!c.pid) continue;
        try {
          process.kill(-c.pid, sig); // the whole process group: npm starts the dev server as a child
        } catch {
          // already gone
        }
      }
    };
    signal('SIGTERM');
    await sleep(800);
    if (entry.children.some((c) => c.exitCode === null)) signal('SIGKILL');
    entry.children = [];
  }
}
