import { Global, Module } from '@nestjs/common';
import { RunActivity } from './run-activity.js';
import { RunsController } from './runs.controller.js';
import { RunsService } from './runs.service.js';

@Global()
@Module({ controllers: [RunsController], providers: [RunsService, RunActivity], exports: [RunActivity] })
export class RunsModule {}
