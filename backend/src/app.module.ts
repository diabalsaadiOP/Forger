import { Module } from '@nestjs/common';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { GraphModule } from './graph/graph.module.js';
import { HealthModule } from './health/health.module.js';
import { SessionModule } from './session/session.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { RunsModule } from './runs/runs.module.js';

// Phase 2 agents: add exactly one import line and one entry here for your module.
@Module({
  imports: [AppConfigModule, DatabaseModule, GraphModule, SessionModule, HealthModule, ProjectsModule, RunsModule],
})
export class AppModule {}
