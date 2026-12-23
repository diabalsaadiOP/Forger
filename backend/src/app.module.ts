import { Module } from '@nestjs/common';
import { AiModule } from './ai/ai.module.js';
import { ChatModule } from './chat/chat.module.js';
import { AppConfigModule } from './config/config.module.js';
import { DatabaseModule } from './database/database.module.js';
import { FoundationModule } from './foundation/foundation.module.js';
import { GraphModule } from './graph/graph.module.js';
import { HealthModule } from './health/health.module.js';
import { LiveEditModule } from './live-edit/live-edit.module.js';
import { PipelineModule } from './pipeline/pipeline.module.js';
import { PreviewModule } from './preview/preview.module.js';
import { ProjectsModule } from './projects/projects.module.js';
import { RunsModule } from './runs/runs.module.js';
import { ResearchModule } from './research/research.module.js';
import { SkillsModule } from './skills/skills.module.js';
import { SandboxModule } from './sandbox/sandbox.module.js';
import { SessionModule } from './session/session.module.js';
import { SettingsModule } from './settings/settings.module.js';
import { UsageModule } from './usage/usage.module.js';

// Each service adds one import line and one entry here for its module.
@Module({
  imports: [
    AppConfigModule,
    AiModule,
    DatabaseModule,
    GraphModule,
    SessionModule,
    SandboxModule,
    HealthModule,
    ProjectsModule,
    RunsModule,
    PipelineModule,
    PreviewModule,
    LiveEditModule,
    SettingsModule,
    ChatModule,
    UsageModule,
    FoundationModule,
    ResearchModule,
    SkillsModule,
  ],
})
export class AppModule {}
