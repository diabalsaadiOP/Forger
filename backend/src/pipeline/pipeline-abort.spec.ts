import { PipelineService } from './pipeline.service.js';

// launch() is private; abortRuns is tested through it with a worker that only ends when its signal aborts.
type Launcher = { launch(teamId: string, runId: string, work: (signal: AbortSignal) => Promise<void>): void };
const make = () => new PipelineService(...(Array(8).fill(null) as ConstructorParameters<typeof PipelineService>));

describe('PipelineService.abortRuns', () => {
  it('aborts the named runs and resolves only after their workers have finished; other runs keep going', async () => {
    const svc = make();
    const events: string[] = [];
    const worker = (name: string) => (signal: AbortSignal) =>
      new Promise<void>((resolve) => {
        signal.addEventListener('abort', () =>
          setTimeout(() => {
            events.push(`${name} done`);
            resolve();
          }, 20),
        );
      });
    const launcher = svc as unknown as Launcher;
    launcher.launch('t', 'run-1', worker('run-1'));
    launcher.launch('t', 'run-2', worker('run-2'));
    launcher.launch('t', 'run-3', worker('run-3'));

    await svc.abortRuns('t', ['run-1', 'run-2']);
    expect([...events].sort()).toEqual(['run-1 done', 'run-2 done']);

    await svc.abortRuns('t', ['run-1', 'unknown']); // already gone and unknown ids are fine
    svc.abort('t', 'run-3');
    await svc.whenIdle();
    expect(events).toHaveLength(3);
  });
});
