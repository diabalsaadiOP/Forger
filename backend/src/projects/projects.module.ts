import { Global, Module } from '@nestjs/common';
import { LOCAL_REPOS, PROJECT_LOOKUP, PROJECT_PERSONA, PROJECT_VIEW, REPO_CREDENTIALS } from '../contracts/services.js';
import { RepoCredentialsService } from './repo-credentials.service.js';
import { ProjectViewService } from './project-view.service.js';
import { LocalReposService } from './local-repos.service.js';
import { PersonasController } from './personas.controller.js';
import { ProjectLifecycleService } from './project-lifecycle.service.js';
import { ProjectsController } from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

@Global()
@Module({
  controllers: [ProjectsController, PersonasController],
  providers: [
    ProjectsService,
    ProjectViewService,
    ProjectLifecycleService,
    { provide: PROJECT_LOOKUP, useExisting: ProjectsService },
    { provide: PROJECT_PERSONA, useExisting: ProjectsService },
    LocalReposService,
    { provide: LOCAL_REPOS, useExisting: LocalReposService },
    { provide: PROJECT_VIEW, useExisting: ProjectViewService },
    RepoCredentialsService,
    { provide: REPO_CREDENTIALS, useExisting: RepoCredentialsService },
  ],
  exports: [LOCAL_REPOS, PROJECT_LOOKUP, PROJECT_PERSONA, PROJECT_VIEW, REPO_CREDENTIALS],
})
export class ProjectsModule {}
