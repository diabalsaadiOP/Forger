import { execFile, spawn } from 'node:child_process';
import {
  SandboxError,
  type ContainerRuntime,
  type ContainerSpec,
  type ExecOptions,
  type ExecResult,
  type OwnedContainer,
} from './sandbox.types.js';

/** Only these variables reach the runtime client. Nothing else from the backend's environment is passed on. */
const CLIENT_ENV_KEYS = ['PATH', 'HOME', 'XDG_RUNTIME_DIR', 'TMPDIR', 'LANG', 'DOCKER_HOST', 'CONTAINER_HOST', 'USER'];

/** PID 1 of every sandbox: no children (so `kill -KILL -1` inside can never end it), exits fast on SIGTERM so `rm -f` is quick. */
const PID1 = ['node', '-e', "process.on('SIGTERM',()=>process.exit(0));setInterval(()=>{},1e9)"];

const KILL_ALL = ['sh', '-c', 'kill -KILL -1'];

function clientEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const k of CLIENT_ENV_KEYS) if (process.env[k] !== undefined) env[k] = process.env[k];
  return env;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Drives a Docker-compatible CLI (`kiri`, `podman`, `docker`) through argument arrays only (no host shell).
 * Subcommands and flags used: run -d --name --label --user --workdir --network --memory --cpus --pids-limit --cap-drop
 * --security-opt --read-only --tmpfs --env, exec -w, cp, rm -f, inspect, ps -a -q --filter label=, network disconnect,
 * image inspect, pull, version.
 */
export class CliContainerRuntime implements ContainerRuntime {
  constructor(private readonly bin: string) {}

  private cli(args: string[], timeoutMs = 60_000): Promise<{ code: number; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      execFile(this.bin, args, { env: clientEnv(), timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return reject(new SandboxError(`container runtime "${this.bin}" not found`));
        const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      });
    });
  }

  private async must(args: string[], what: string, timeoutMs?: number): Promise<string> {
    const r = await this.cli(args, timeoutMs);
    if (r.code !== 0) throw new SandboxError(`${what} failed: ${r.stderr.trim().slice(0, 300)}`);
    return r.stdout.trim();
  }

  async create(spec: ContainerSpec): Promise<string> {
    const args = ['run', '-d', '--name', spec.name];
    for (const [k, v] of Object.entries(spec.labels)) args.push('--label', `${k}=${v}`);
    args.push(
      '--user', '1000:1000',
      '--workdir', '/workspace',
      // `bridge`, not the rootless default: it is the one network mode that `network disconnect` can later detach (pasta cannot).
      '--network', 'bridge',
      '--memory', spec.memory,
      '--cpus', spec.cpus,
      '--pids-limit', String(spec.pidsLimit),
      '--cap-drop', 'ALL',
      '--security-opt', 'no-new-privileges',
      '--read-only',
      // `exec` so dependency binaries and scripts can run; the mounts stay nosuid,nodev and size-capped.
      '--tmpfs', `/workspace:rw,exec,size=${spec.workspaceMb}m`,
      '--tmpfs', `/tmp:rw,exec,size=${spec.tmpMb}m`,
    );
    for (const [k, v] of Object.entries(spec.env)) args.push('--env', `${k}=${v}`);
    args.push(spec.image, ...PID1);
    return this.must(args, 'creating the sandbox container', 120_000);
  }

  exec(id: string, argv: string[], opts: ExecOptions): Promise<ExecResult> {
    const args = ['exec'];
    if (opts.cwd) args.push('-w', opts.cwd);
    args.push(id, ...argv);
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, { env: clientEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let outLen = 0;
      let errLen = 0;
      let truncated = false;
      let timedOut = false;
      let aborted = false;
      let settled = false;
      let killing: Promise<void> | undefined;
      const cap = opts.maxOutputBytes;
      const take = (chunk: Buffer, bucket: Buffer[], len: number) => {
        if (len >= cap) {
          truncated = true;
          return len;
        }
        const room = cap - len;
        if (chunk.length > room) truncated = true;
        bucket.push(chunk.length > room ? chunk.subarray(0, room) : chunk);
        return len + Math.min(chunk.length, room);
      };
      child.stdout.on('data', (c: Buffer) => (outLen = take(c, out, outLen)));
      child.stderr.on('data', (c: Buffer) => (errLen = take(c, err, errLen)));

      // Killing the client does not stop the process in the container, so kill everything of ours inside it too.
      const killInside = async () => {
        child.kill('SIGKILL');
        for (let i = 0; i < 3; i++) {
          const r = await this.cli(['exec', id, ...KILL_ALL], 10_000).catch(() => ({ code: 1 }));
          if (r.code === 0) return;
          await sleep(500);
        }
      };
      const timer = setTimeout(() => {
        timedOut = true;
        killing ??= killInside();
      }, opts.timeoutMs);
      const onAbort = () => {
        aborted = true;
        killing ??= killInside();
      };
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      if (opts.signal?.aborted) onAbort();

      const finish = (exitCode: number) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        resolve({
          exitCode: timedOut ? 124 : aborted ? 130 : exitCode,
          stdout: Buffer.concat(out).toString('utf8'),
          stderr: Buffer.concat(err).toString('utf8'),
          truncated,
          timedOut,
        });
      };
      child.on('error', (e) => {
        clearTimeout(timer);
        if (settled) return;
        settled = true;
        reject(new SandboxError((e as NodeJS.ErrnoException).code === 'ENOENT' ? `container runtime "${this.bin}" not found` : 'could not run the container runtime'));
      });
      child.on('close', (code) => void (killing ?? Promise.resolve()).then(() => finish(code ?? 1)));
    });
  }

  async copyIn(id: string, hostPath: string, containerPath: string): Promise<void> {
    await this.must(['cp', hostPath, `${id}:${containerPath}`], 'copying into the sandbox', 120_000);
  }

  async copyOut(id: string, containerPath: string, hostPath: string): Promise<void> {
    await this.must(['cp', `${id}:${containerPath}`, hostPath], 'copying out of the sandbox', 120_000);
  }

  async disconnectNetworks(id: string): Promise<void> {
    const raw = await this.must(['inspect', '--format', '{{json .NetworkSettings.Networks}}', id], 'inspecting the sandbox');
    const nets = Object.keys((JSON.parse(raw) as Record<string, unknown> | null) ?? {});
    for (const net of nets) await this.must(['network', 'disconnect', net, id], 'detaching the sandbox network');
  }

  async remove(id: string): Promise<void> {
    const r = await this.cli(['rm', '-f', id], 60_000);
    if (r.code !== 0 && !/no such|not found|does not exist/i.test(r.stderr)) throw new SandboxError(`removing the sandbox failed: ${r.stderr.trim().slice(0, 300)}`);
  }

  async listOwned(): Promise<OwnedContainer[]> {
    const ids = (await this.must(['ps', '-a', '-q', '--filter', 'label=forger.sandbox'], 'listing sandboxes'))
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const found: OwnedContainer[] = [];
    for (const id of ids) {
      const r = await this.cli(['inspect', '--format', '{{json .Config.Labels}}', id]);
      if (r.code !== 0) continue; // removed in the meantime
      try {
        const labels = JSON.parse(r.stdout) as Record<string, string> | null;
        if (labels && 'forger.sandbox' in labels) found.push({ id, labels });
      } catch {
        // unreadable labels: not ours to touch
      }
    }
    return found;
  }

  async imageAvailable(image: string): Promise<boolean> {
    return (await this.cli(['image', 'inspect', image], 15_000)).code === 0;
  }

  async pullImage(image: string): Promise<void> {
    await this.must(['pull', image], 'pulling the sandbox image', 30 * 60_000);
  }

  async version(): Promise<string> {
    const r = await this.cli(['version', '--format', '{{.Client.Version}}'], 10_000);
    if (r.code === 0 && r.stdout.trim()) return `${this.bin} ${r.stdout.trim()}`;
    return `${this.bin} ${(await this.must(['version'], 'reading the runtime version', 10_000)).split('\n')[0]?.slice(0, 60) ?? ''}`.trim();
  }
}
