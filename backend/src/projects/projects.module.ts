import { Global, Module } from '@nestjs/common';
import { PROJECT_LOOKUP, PROJECT_VIEW } from '../contracts/services.js';
import { ProjectViewService } from './project-view.service.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

@Global()
@Module({
  controllers: [ProjectsController],
  providers: [
    ProjectsService,
    ProjectViewService,
    { provide: PROJECT_LOOKUP, useExisting: ProjectsService },
    { provide: PROJECT_VIEW, useExisting: ProjectViewService },
  ],
  exports: [PROJECT_LOOKUP, PROJECT_VIEW],
})
export class ProjectsModule {}
