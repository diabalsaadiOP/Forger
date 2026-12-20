import { Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Post, StandardSchemaValidationPipe, UsePipes } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { PROJECT_LOOKUP, type ProjectDocRecord, type ProjectLookup } from '../contracts/services.js';
import { CurrentTeam } from '../session/current-team.js';
import { MAX_UPLOAD_BYTES } from './extract-text.js';
import { FoundationService } from './foundation.service.js';

const idSchema = z.string().trim().min(1).max(100);
const docIdSchema = z.coerce.number().int().positive();
// JSON with base64 (no multipart parser needed): 5 MB of file is about 6.7 MB of base64.
const uploadSchema = z.object({ name: z.string().trim().min(1).max(200), contentBase64: z.string().min(1).max(Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 8) });

const view = (d: ProjectDocRecord, withContent: boolean) => ({
  id: d.id,
  kind: d.kind,
  title: d.title,
  status: d.status,
  version: d.version,
  chars: d.content.length,
  updatedAt: d.updatedAt.toISOString(),
  ...(d.screens?.length ? { screenCount: d.screens.length } : {}),
  ...(withContent ? { content: d.content, ...(d.screens?.length ? { screens: d.screens } : {}) } : {}),
});

// Matches frontend/src/lib/api: listDocuments, getDocument, uploadDocument, deleteDocument.
@ApiTags('documents')
@Controller('projects/:id/documents')
@UsePipes(new StandardSchemaValidationPipe())
export class FoundationController {
  constructor(
    private readonly docs: FoundationService,
    private readonly current: CurrentTeam,
    @Inject(PROJECT_LOOKUP) private readonly projects: ProjectLookup,
  ) {}

  private async project(id: string): Promise<string> {
    if (!(await this.projects.findById(this.current.teamId, id))) throw new NotFoundException('Project not found.');
    return this.current.teamId;
  }

  @Get()
  async list(@Param('id', { schema: idSchema }) id: string) {
    return (await this.docs.list(await this.project(id), id)).map((d) => view(d, false));
  }

  @Get(':docId')
  async get(@Param('id', { schema: idSchema }) id: string, @Param('docId', { schema: docIdSchema }) docId: number) {
    return view(await this.docs.get(await this.project(id), id, docId), true);
  }

  @Post()
  async upload(@Param('id', { schema: idSchema }) id: string, @Body({ schema: uploadSchema }) body: z.infer<typeof uploadSchema>) {
    const teamId = await this.project(id);
    return view(await this.docs.upload(teamId, id, body.name, Buffer.from(body.contentBase64, 'base64')), false);
  }

  @Delete(':docId')
  @HttpCode(204)
  async remove(@Param('id', { schema: idSchema }) id: string, @Param('docId', { schema: docIdSchema }) docId: number): Promise<void> {
    await this.docs.removeUpload(await this.project(id), id, docId);
  }
}
