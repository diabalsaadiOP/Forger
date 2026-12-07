import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.js';
import { CliContainerRuntime } from './cli-container-runtime.js';
import { HostGit } from './host-git.js';
import { SandboxService } from './sandbox.service.js';
import { CONTAINER_RUNTIME, type ContainerRuntime } from './sandbox.types.js';

@Global()
@Module({
  providers: [
    { provide: CONTAINER_RUNTIME, inject: [ConfigService], useFactory: (c: ConfigService<Env, true>) => new CliContainerRuntime(c.get('SANDBOX_RUNTIME_BIN', { infer: true })) },
    // Production never sets allowLocalRepos.
    { provide: HostGit, useFactory: () => new HostGit() },
    {
      provide: SandboxService,
      inject: [ConfigService, CONTAINER_RUNTIME, HostGit],
      useFactory: (c: ConfigService<Env, true>, runtime: ContainerRuntime, git: HostGit) =>
        new SandboxService(runtime, git, {
          bin: c.get('SANDBOX_RUNTIME_BIN', { infer: true }),
          image: c.get('SANDBOX_IMAGE', { infer: true }),
          maxConcurrent: c.get('SANDBOX_MAX_CONCURRENT', { infer: true }),
          lifetimeMs: c.get('SANDBOX_LIFETIME_MINUTES', { infer: true }) * 60_000,
          limits: { memory: c.get('SANDBOX_MEMORY', { infer: true }), workspaceMb: c.get('SANDBOX_WORKSPACE_MB', { infer: true }) },
        }),
    },
  ],
  exports: [SandboxService, HostGit],
})
export class SandboxModule {}
