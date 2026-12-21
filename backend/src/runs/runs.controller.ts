import { Body, Controller, Get, HttpCode, Param, Post, Put, Query, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { answersSchema, approveSchema, idSchema, recentSchema, rejectSchema, stageModelSchema, stageSchema, startRunSchema, type Answers, type StartRun } from './runs.schemas.js';
import type { ModelStage } from './runs.types.js';
import { RunsService } from './runs.service.js';

// Matches the paths and types in frontend/src/lib/api/http.ts and types.ts.
@ApiTags('runs')
@Controller()
@UsePipes(new StandardSchemaValidationPipe())
export class RunsController {
  constructor(private readonly runs: RunsService) {}

  @Get('projects/:id/run-setup')
  runSetup(@Param('id', { schema: idSchema }) id: string) {
    return this.runs.runSetup(id);
  }

  @Post('projects/:id/runs')
  start(@Param('id', { schema: idSchema }) id: string, @Body({ schema: startRunSchema }) body: StartRun) {
    return this.runs.start(id, body);
  }

  @Get('runs')
  list(@Query({ schema: recentSchema }) _query: { recent?: boolean }) {
    return this.runs.listRecent();
  }

  @Get('runs/:id')
  get(@Param('id', { schema: idSchema }) id: string) {
    return this.runs.get(id);
  }

  /** The real diff as a download. `nosniff` plus text/plain: the content comes from a sandbox and is never rendered. */
  @Get('runs/:id/patch')
  async patch(@Param('id', { schema: idSchema }) id: string) {
    return new Response(await this.runs.patch(id), {
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Disposition': `attachment; filename="${id}.patch"`,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  @Post('runs/:id/approve')
  @HttpCode(200)
  approve(@Param('id', { schema: idSchema }) id: string, @Body({ schema: approveSchema }) body: { note?: string }) {
    return this.runs.approve(id, body.note);
  }

  /** Answers to the interview questions of the Business, Authenticity and Design workflow. */
  @Post('runs/:id/answers')
  @HttpCode(200)
  answer(@Param('id', { schema: idSchema }) id: string, @Body({ schema: answersSchema }) body: Answers) {
    return this.runs.answer(id, body.answers, body.done ?? false);
  }

  @Post('runs/:id/reject')
  @HttpCode(200)
  reject(@Param('id', { schema: idSchema }) id: string, @Body({ schema: rejectSchema }) body: { reason: string }) {
    return this.runs.reject(id, body.reason);
  }

  /** Continues a failed or cancelled run where it stopped. 409 for a run that is waiting, running or done. */
  @Post('runs/:id/resume')
  @HttpCode(200)
  resume(@Param('id', { schema: idSchema }) id: string) {
    return this.runs.resume(id);
  }

  /** Chooses the model of one stage; it applies the next time that stage runs. */
  @Put('runs/:id/stage-models/:stage')
  setStageModel(
    @Param('id', { schema: idSchema }) id: string,
    @Param('stage', { schema: stageSchema }) stage: ModelStage,
    @Body({ schema: stageModelSchema }) body: { model: string },
  ) {
    return this.runs.setStageModel(id, stage, body.model);
  }

  @Post('runs/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id', { schema: idSchema }) id: string) {
    return this.runs.cancel(id);
  }
}
