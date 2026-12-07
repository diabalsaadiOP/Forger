import { Global, Module } from '@nestjs/common';
import { PROJECT_LOOKUP, PROJECT_VIEW, REPO_CREDENTIALS } from '../contracts/services.js';
import { RepoCredentialsService } from './repo-credentials.service.js';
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
    RepoCredentialsService,
    { provide: REPO_CREDENTIALS, useExisting: RepoCredentialsService },
  ],
  exports: [PROJECT_LOOKUP, PROJECT_VIEW, REPO_CREDENTIALS],
})
export class ProjectsModule {}
