import { Global, Module } from '@nestjs/common';
import { PipelineService } from './pipeline.service.js';
import { RunGraph } from './run-graph.js';

@Global()
@Module({
  providers: [PipelineService, RunGraph],
  exports: [PipelineService, RunGraph],
})
export class PipelineModule {}
