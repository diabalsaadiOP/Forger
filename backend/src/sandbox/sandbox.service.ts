import { randomUUID } from 'node:crypto';
import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import type { HostGit } from './host-git.js';
import { DEFAULT_LIMITS, SandboxSession, type SessionLimits } from './sandbox-session.js';
import {
  LABEL_OWNER,
  LABEL_PID,
  LABEL_SANDBOX,
  SandboxBusyError,
  SandboxError,
  type ContainerRuntime,
  type SandboxInput,
} from './sandbox.types.js';

export interface SandboxServiceOptions {
  bin: string;
  image: string;
  maxConcurrent: number;
  lifetimeMs: number;
  /** Overrides of the per-sandbox resource limits (memory, workspace size, ...). */
  limits?: Partial<Omit<SessionLimits, 'image'>>;
  /** How long `open` waits in the queue for a free slot before failing. */
  queueTimeoutMs?: number;
}

const RUN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface SandboxStatus {
  status: 'up' | 'down';
  runtime: string;
  reason?: string;
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Hands out sandboxes. At most `maxConcurrent` are open at once; further `open` calls wait in a FIFO queue
 * (up to `queueTimeoutMs`, then SandboxBusyError). Every sandbox is destroyed after `lifetimeMs`.
 * Only containers labelled `forger.sandbox` are ever listed or removed, never by name pattern, never a prune.
 */
@Injectable()
export class SandboxService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger('Sandbox');
  readonly ownerId = randomUUID();
  private readonly sessions = new Set<SandboxSession>();
  private readonly waiters: Array<() => void> = [];
  private active = 0;
  private readonly queueTimeoutMs: number;

  constructor(
    private readonly runtime: ContainerRuntime,
    private readonly git: HostGit,
    private readonly opts: SandboxServiceOptions,
  ) {
    this.queueTimeoutMs = opts.queueTimeoutMs ?? 5 * 60_000;
  }

  async onModuleInit(): Promise<void> {
    await this.sweepOrphans().catch((e: unknown) => this.log.warn(`orphan sweep skipped: ${e instanceof SandboxError ? e.message : 'runtime unavailable'}`));
  }

  async onApplicationShutdown(): Promise<void> {
    await this.destroyAll();
  }

  /** Removes sandboxes of dead backend processes (label-matched). Live foreign owners and unlabelled containers are never touched. */
  async sweepOrphans(): Promise<number> {
    let removed = 0;
    for (const c of await this.runtime.listOwned()) {
      if (!(LABEL_SANDBOX in c.labels)) continue; // never trust the runtime's filter alone
      const owner = c.labels[LABEL_OWNER];
      const pid = Number(c.labels[LABEL_PID]);
      if (owner === this.ownerId) continue;
      if (Number.isInteger(pid) && pid > 0 && pidAlive(pid)) continue;
      await this.runtime.remove(c.id).then(() => removed++, () => undefined);
    }
    if (removed) this.log.log(`removed ${removed} orphaned sandbox(es)`);
    return removed;
  }

  /** Closes every open session, then removes any container still labelled with this process's owner id. */
  async destroyAll(): Promise<void> {
    await Promise.all([...this.sessions].map((s) => s.close()));
    for (const c of await this.runtime.listOwned().catch(() => [])) {
      if (LABEL_SANDBOX in c.labels && c.labels[LABEL_OWNER] === this.ownerId) await this.runtime.remove(c.id).catch(() => undefined);
    }
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (this.active < this.opts.maxConcurrent) {
      this.active++;
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      const wake = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        resolve(); // the releasing session handed its slot over: `active` stays the same
      };
      const drop = (err: Error) => {
        clearTimeout(timer);
        const i = this.waiters.indexOf(wake);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(err);
      };
      const timer = setTimeout(() => drop(new SandboxBusyError('All sandboxes are busy; try again shortly.')), this.queueTimeoutMs);
      const onAbort = () => drop(new SandboxError('Cancelled while waiting for a sandbox.'));
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(wake);
    });
  }

  private release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.active--;
  }

  async open(input: SandboxInput): Promise<SandboxSession> {
    if (!RUN_ID_RE.test(input.runId)) throw new SandboxError('Invalid run id.');
    await this.acquire(input.signal);
    let released = false;
    let timer: NodeJS.Timeout | undefined;
    const session: SandboxSession = new SandboxSession(
      this.runtime,
      input.git ?? this.git,
      input,
      { ...DEFAULT_LIMITS, ...this.opts.limits, image: this.opts.image },
      { id: this.ownerId, pid: process.pid },
      () => {
        if (released) return;
        released = true;
        clearTimeout(timer);
        this.sessions.delete(session);
        this.release();
      },
    );
    this.sessions.add(session);
    timer = setTimeout(() => {
      this.log.warn(`sandbox for run ${input.runId} hit its lifetime cap; destroying it`);
      void session.close();
    }, this.opts.lifetimeMs);
    timer.unref();
    return session;
  }

  /** For `GET /api/health`: informational, never throws. */
  async status(): Promise<SandboxStatus> {
    const bin = this.opts.bin;
    try {
      const runtime = await withTimeout(this.runtime.version(), 4_000);
      if (!(await withTimeout(this.runtime.imageAvailable(this.opts.image), 4_000))) return { status: 'down', runtime, reason: 'image not pulled' };
      return { status: 'up', runtime };
    } catch (e) {
      return { status: 'down', runtime: bin, reason: e instanceof Error && e.message === 'timeout' ? 'timeout' : /not found/.test((e as Error)?.message ?? '') ? 'runtime not found' : 'runtime unavailable' };
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error('timeout')), ms)))]).finally(() => clearTimeout(t));
}
