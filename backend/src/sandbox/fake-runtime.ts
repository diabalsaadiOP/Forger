import type { ContainerRuntime, ContainerSpec, ExecOptions, ExecResult, OwnedContainer } from './sandbox.types.js';

/** In-memory ContainerRuntime for unit tests: records calls, never starts a process. */
export class FakeRuntime implements ContainerRuntime {
  containers = new Map<string, ContainerSpec['labels']>();
  calls: string[] = [];
  execs: string[][] = [];
  execOpts: ExecOptions[] = [];
  execResult: (argv: string[]) => Partial<ExecResult> = (argv) => (argv.join(' ').includes('/sys/class/net') ? { stdout: 'lo\n' } : {});
  imageOk = true;
  private n = 0;

  create(spec: ContainerSpec): Promise<string> {
    const id = `c${++this.n}`;
    this.containers.set(id, spec.labels);
    this.calls.push('create');
    return Promise.resolve(id);
  }
  exec(_id: string, argv: string[], opts: ExecOptions): Promise<ExecResult> {
    this.execs.push(argv);
    this.execOpts.push(opts);
    return Promise.resolve({ exitCode: 0, stdout: '', stderr: '', truncated: false, timedOut: false, ...this.execResult(argv) });
  }
  copyIn(): Promise<void> {
    this.calls.push('copyIn');
    return Promise.resolve();
  }
  copyOut(): Promise<void> {
    return Promise.resolve();
  }
  disconnectNetworks(): Promise<void> {
    this.calls.push('disconnect');
    return Promise.resolve();
  }
  remove(id: string): Promise<void> {
    this.calls.push(`remove:${id}`);
    this.containers.delete(id);
    return Promise.resolve();
  }
  listOwned(): Promise<OwnedContainer[]> {
    return Promise.resolve([...this.containers].map(([id, labels]) => ({ id, labels })));
  }
  imageAvailable(): Promise<boolean> {
    return Promise.resolve(this.imageOk);
  }
  pullImage(): Promise<void> {
    return Promise.resolve();
  }
  version(): Promise<string> {
    return Promise.resolve('fake 1.0');
  }
}
