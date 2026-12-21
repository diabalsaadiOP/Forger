import type { HostGit } from './host-git.js';
/** Shapes shared by the sandbox files. The runtime interface is deliberately tiny: the common subset of kiri, podman and docker. */

export interface ContainerSpec {
  name: string;
  image: string;
  /** Always includes `forger.sandbox` and `forger.sandbox.owner`. */
  labels: Record<string, string>;
  /** The whole environment of the container. Never copy anything from the backend's `process.env` into it. */
  env: Record<string, string>;
  memory: string;
  cpus: string;
  pidsLimit: number;
  workspaceMb: number;
  tmpMb: number;
}

export interface ExecOptions {
  timeoutMs: number;
  /** Cap per stream (stdout and stderr each). */
  maxOutputBytes: number;
  cwd?: string;
  signal?: AbortSignal;
}

export interface ExecResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  truncated: boolean;
  timedOut: boolean;
}

export interface OwnedContainer {
  id: string;
  labels: Record<string, string>;
}

export interface ContainerRuntime {
  create(spec: ContainerSpec): Promise<string>;
  exec(id: string, argv: string[], opts: ExecOptions): Promise<ExecResult>;
  copyIn(id: string, hostPath: string, containerPath: string): Promise<void>;
  copyOut(id: string, containerPath: string, hostPath: string): Promise<void>;
  /** Detaches the container from every network it is on. */
  disconnectNetworks(id: string): Promise<void>;
  remove(id: string): Promise<void>;
  /** Every container that carries the `forger.sandbox` label (any owner). */
  listOwned(): Promise<OwnedContainer[]>;
  imageAvailable(image: string): Promise<boolean>;
  pullImage(image: string): Promise<void>;
  version(): Promise<string>;
}

export const CONTAINER_RUNTIME = Symbol('CONTAINER_RUNTIME');

export const LABEL_SANDBOX = 'forger.sandbox';
export const LABEL_OWNER = 'forger.sandbox.owner';
export const LABEL_PID = 'forger.sandbox.pid';

/** Message is safe to show to a model or a client: never put a token, a host path or raw tool output in one. */
export class SandboxError extends Error {
  override name = 'SandboxError';
}
export class SandboxPathError extends SandboxError {
  override name = 'SandboxPathError';
}
export class SandboxClosedError extends SandboxError {
  override name = 'SandboxClosedError';
}
export class SandboxBusyError extends SandboxError {
  override name = 'SandboxBusyError';
}

export type SandboxPhase = 'preparing' | 'installing' | 'ready' | 'closed';

export interface SandboxInput {
  runId: string;
  teamId: string;
  projectId: string;
  /** Stored project value (`github.com/owner/repo`) or an https URL. */
  repoUrl: string;
  branchBase?: string;
  /** Read once, by the host-side clone. Never enters the container. */
  token?: string;
  /** Overrides the lockfile-based install command. Runs in the container with network. */
  installCommand?: string;
  signal?: AbortSignal;
  /** A local project's folder is cloned with a git that accepts local paths; GitHub projects use the service's own (https only). */
  git?: HostGit;
}

export interface RunOptions {
  timeoutMs?: number;
  cwd?: string;
  signal?: AbortSignal;
}

export interface RunResult extends ExecResult {
  /** True when the sandbox had to be destroyed because a runaway process could not be stopped. */
  destroyed?: boolean;
}

export interface PrepareResult {
  baseCommit: string;
  /** null when there was nothing to install. A failed install is data here, not an exception. */
  install: ({ command: string } & RunResult) | null;
}
