import { Global, Module } from '@nestjs/common';
import { RunsController } from './runs.controller.js';
import { RunsService } from './runs.service.js';

@Global()
@Module({ controllers: [RunsController], providers: [RunsService] })
export class RunsModule {}
