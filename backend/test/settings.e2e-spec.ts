import { Test } from '@nestjs/testing';
import { Global, INestApplication, Module } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PROJECT_LOOKUP, SETTINGS_READER, type ProjectLookup, type SettingsReader } from '../src/contracts/services.js';
import { seed } from '../src/settings/seed.js';
import * as schema from '../src/settings/settings.schema.js';
import { createTestDatabase, type TestDatabase } from './db-test-utils.js';

// Real AppModule, database provider replaced by a throwaway test_settings_* schema, PROJECT_LOOKUP by a double.
const known = new Set(['client-portal', 'billing']);
const lookup: ProjectLookup = {
  findById: async (_team, id) => (known.has(id) ? { id, name: id, repoUrl: 'github.com/x/y', personaId: 'enterprise-saas' } : null),
  list: async () => [],
};

@Global()
@Module({ providers: [{ provide: PROJECT_LOOKUP, useValue: lookup }], exports: [PROJECT_LOOKUP] })
class TestProjectsModule {}

describe('Settings endpoints (e2e)', () => {
  let t: TestDatabase;
  let app: INestApplication<App>;
  let reader: SettingsReader;
  const team = 'optimum';

  beforeAll(async () => {
    t = await createTestDatabase('settings', schema);
    await seed(t.db);
    await seed(t.db); // idempotent
    const moduleRef = await Test.createTestingModule({ imports: [AppModule, TestProjectsModule] })
      .overrideProvider(PROJECT_LOOKUP)
      .useValue(lookup)
      .overrideProvider('DrizzleDatabase')
      .useValue(t.db)
      .compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api');
    await app.init();
    reader = app.get(SETTINGS_READER);
  });

  afterAll(async () => {
    await app?.close();
    await t?.teardown();
  });

  const http = () => request(app.getHttpServer());
  const itemShape = { id: expect.any(String), name: expect.any(String), description: expect.any(String), scope: expect.stringMatching(/^(team|project)$/) };

  it('lists every tab with the SettingItem shape', async () => {
    for (const [tab, count] of [['skills', 5], ['mcp', 4], ['personas', 4], ['roles', 5], ['models', 5]] as const) {
      const res = await http().get(`/api/projects/client-portal/settings/${tab}`).expect(200);
      expect(res.body).toHaveLength(count);
      for (const item of res.body) expect(item).toMatchObject(itemShape);
    }
    const skills = (await http().get('/api/projects/client-portal/settings/skills')).body;
    expect(skills[0]).toEqual({ id: 'ponytail', name: 'ponytail', description: expect.any(String), scope: 'team', detail: 'Dev', enabled: true });
    expect(skills.find((s: { id: string }) => s.id === 'nestjs-auth')).not.toHaveProperty('detail');
    expect(skills.find((s: { id: string }) => s.id === 'portal-ui-kit').scope).toBe('project');
  });

  it('another project sees team rows only', async () => {
    const res = await http().get('/api/projects/billing/settings/skills').expect(200);
    expect(res.body.map((s: { scope: string }) => s.scope)).not.toContain('project');
  });

  it('404 for an unknown project, 400 for an unknown tab', async () => {
    await http().get('/api/projects/nope/settings/skills').expect(404);
    await http().get('/api/projects/client-portal/settings/nope').expect(400);
    await http().post('/api/projects/nope/skills').send({ gitUrl: 'https://github.com/a/b', scope: 'team' }).expect(404);
  });

  it('adds a project skill, then 409 on a duplicate', async () => {
    const res = await http().post('/api/projects/billing/skills').send({ gitUrl: 'https://github.com/acme/billing-kit.git', scope: 'project' }).expect(201);
    expect(res.body).toEqual({ id: 'billing-billing-kit', name: 'billing-kit', description: 'Added from github.com/acme/billing-kit.git', scope: 'project', enabled: true });
    const dup = await http().post('/api/projects/billing/skills').send({ gitUrl: 'https://github.com/other/billing-kit', scope: 'project' }).expect(409);
    expect(dup.body.message).toBe('A project skill named billing-kit already exists.');
    // the same name in another project is fine
    await http().post('/api/projects/client-portal/skills').send({ gitUrl: 'https://github.com/acme/billing-kit', scope: 'project' }).expect(201);
  });

  it('team-scope duplicates are 409 too (project_id is NULL)', async () => {
    await http().post('/api/projects/billing/skills').send({ gitUrl: 'https://github.com/acme/team-kit', scope: 'team' }).expect(201);
    const dup = await http().post('/api/projects/client-portal/skills').send({ gitUrl: 'https://github.com/acme/team-kit', scope: 'team' }).expect(409);
    expect(dup.body.message).toBe('A team skill named team-kit already exists.');
    await http().post('/api/projects/client-portal/skills').send({ gitUrl: 'https://github.com/acme/ponytail', scope: 'team' }).expect(409);
  });

  it('rejects bad input with 400', async () => {
    const bad = (body: unknown) => http().post('/api/projects/billing/skills').send(body as object).expect(400);
    await bad({ gitUrl: 'http://github.com/a/b', scope: 'team' });
    await bad({ gitUrl: 'https://u:p@github.com/a/b', scope: 'team' });
    await bad({ gitUrl: 'https://127.0.0.1/a/b', scope: 'team' });
    await bad({ gitUrl: 'https://github.com', scope: 'team' });
    await bad({ gitUrl: 'https://github.com/a/b', scope: 'galaxy' });
    await bad({ scope: 'team' });
    const res = await bad({ gitUrl: 'http://github.com/a/b', scope: 'team' });
    expect(res.body.message).toBe('Only https:// URLs are allowed.');
    await http().post('/api/projects/billing/skills/ponytail').send({ enabled: 'yes' }).expect(400);
  });

  it('toggles a skill and returns the updated row', async () => {
    const res = await http().post('/api/projects/client-portal/skills/portal-ui-kit').send({ enabled: false }).expect(200);
    expect(res.body).toMatchObject({ id: 'portal-ui-kit', scope: 'project', enabled: false });
    await http().post('/api/projects/client-portal/skills/portal-ui-kit').send({ enabled: true }).expect(200);
  });

  it("another project's skill, an unknown id and a non-skill row are 404", async () => {
    await http().post('/api/projects/billing/skills/portal-ui-kit').send({ enabled: false }).expect(404);
    await http().post('/api/projects/billing/skills/nope').send({ enabled: false }).expect(404);
    await http().post('/api/projects/billing/skills/github').send({ enabled: false }).expect(404); // an mcp row
    const still = (await http().get('/api/projects/client-portal/settings/skills')).body.find((s: { id: string }) => s.id === 'portal-ui-kit');
    expect(still.enabled).toBe(true);
  });

  describe('SettingsReader', () => {
    it('counts and runTools use effective enabled rows', async () => {
      // client-portal skills: ponytail, security-audit, nestjs-auth (team, brand-guidelines disabled), portal-ui-kit, billing-kit, team-kit
      expect(await reader.counts(team, 'client-portal')).toEqual({ skills: 6, mcpServers: 3 }); // github (project overrides), postgres, figma
      expect(await reader.runTools(team, 'client-portal')).toEqual({
        skills: { total: 6, team: 4, project: 2 },
        mcpServers: ['postgres', 'figma', 'github'],
        needsApproval: ['postgres.execute'],
      });
      expect((await reader.counts(team, 'billing')).mcpServers).toBe(2);
    });

    it('a disabled project row overrides nothing, an enabled one does', async () => {
      await http().post('/api/projects/client-portal/skills').send({ gitUrl: 'https://github.com/acme/ponytail', scope: 'project' }).expect(201);
      expect((await reader.runTools(team, 'client-portal')).skills).toEqual({ total: 6, team: 3, project: 3 }); // team ponytail is overridden
      await http().post('/api/projects/client-portal/skills/client-portal-ponytail').send({ enabled: false }).expect(200);
      expect((await reader.runTools(team, 'client-portal')).skills).toEqual({ total: 6, team: 4, project: 2 });
    });

    it('personas, models and roleSetups', async () => {
      const personas = await reader.personas(team, 'client-portal');
      expect(personas.map((p) => p.id)).toEqual(['enterprise-saas', 'forger-house', 'fintech-api', 'portal-voice']);
      expect(personas[0]).toEqual({ id: 'enterprise-saas', name: 'Enterprise SaaS', summary: 'Formal voice · NestJS conventions · Portal UI kit' });
      const models = await reader.models(team, 'client-portal');
      expect(models.map((m) => m.id)).toEqual(['claude-opus', 'claude-sonnet', 'gpt', 'gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'qwen3-coder']);
      const roles = await reader.roleSetups(team, 'client-portal');
      expect(roles.map((r) => r.role)).toEqual(['architect', 'dev', 'qa', 'review']);
      expect(roles[0]).toEqual({
        role: 'architect',
        label: '1 · Architect',
        models,
        defaultModelId: 'gemini-3.5-flash-lite',
        pinnedSkills: ['gitnexus-plan', 'doc-coauthoring'],
        gate: 'Approval gate: you approve the plan',
      });
      expect(roles[1]).not.toHaveProperty('gate');
      // client-portal's own Review row overrides the team one; billing gets the team row
      expect(roles).toHaveLength(4);
      expect(await reader.roleSetups(team, 'billing')).toHaveLength(4);
    });

    it('other teams see nothing', async () => {
      expect(await reader.counts('other-team', 'client-portal')).toEqual({ skills: 0, mcpServers: 0 });
    });
  });

  describe('personas are data: add, edit, delete', () => {
    const personas = async (project: string) => (await http().get(`/api/projects/${project}/settings/personas`).expect(200)).body as { id: string; name: string; description: string; scope: string }[];

    it('adds a project persona and a team persona, 409 on a duplicate name, and rejects bad input', async () => {
      const mine = await http().post('/api/projects/billing/personas').send({ name: 'Calm clerk', summary: 'Calm voice. Always short sentences.', scope: 'project' }).expect(201);
      expect(mine.body).toMatchObject({ id: 'billing-persona-calm-clerk', name: 'Calm clerk', description: 'Calm voice. Always short sentences.', scope: 'project' });
      await http().post('/api/projects/billing/personas').send({ name: 'Calm clerk', summary: 'again', scope: 'project' }).expect(409);
      expect((await personas('client-portal')).map((p) => p.name)).not.toContain('Calm clerk'); // another project does not see it
      const team = await http().post('/api/projects/billing/personas').send({ name: 'House voice', summary: 'Plain.', scope: 'team' }).expect(201);
      expect(team.body.scope).toBe('team');
      expect((await personas('client-portal')).map((p) => p.name)).toContain('House voice'); // every project sees a team persona
      for (const bad of [{ name: '', summary: 'x', scope: 'team' }, { name: 'a', summary: '', scope: 'team' }, { name: 'a', summary: 'x'.repeat(1501), scope: 'team' }, { name: 'a', summary: 'x', scope: 'galaxy' }]) {
        await http().post('/api/projects/billing/personas').send(bad).expect(400);
      }
      await http().post('/api/projects/nope/personas').send({ name: 'x', summary: 'y', scope: 'team' }).expect(404);
    });

    it('edits name and description, 409 when the new name is taken, 404 for another project\'s persona or an unknown id', async () => {
      const edited = await http().put('/api/projects/billing/personas/billing-persona-calm-clerk').send({ name: 'Calm clerk v2', summary: 'Calmer.' }).expect(200);
      expect(edited.body).toMatchObject({ id: 'billing-persona-calm-clerk', name: 'Calm clerk v2', description: 'Calmer.' });
      await http().put('/api/projects/billing/personas/billing-persona-calm-clerk').send({ name: 'House voice', summary: 'x' }).expect(200); // a project row may share a team row's name (it overrides it)
      await http().put('/api/projects/client-portal/personas/billing-persona-calm-clerk').send({ name: 'Hijack', summary: 'x' }).expect(404);
      await http().put('/api/projects/billing/personas/nope').send({ name: 'x', summary: 'y' }).expect(404);
      await http().put('/api/projects/billing/personas/ponytail').send({ name: 'x', summary: 'y' }).expect(404); // not a persona row
    });

    it('deletes a persona, 404 the second time, and not another project\'s', async () => {
      await http().delete('/api/projects/client-portal/personas/billing-persona-calm-clerk').expect(404);
      await http().delete('/api/projects/billing/personas/billing-persona-calm-clerk').expect(204);
      await http().delete('/api/projects/billing/personas/billing-persona-calm-clerk').expect(404);
      await http().delete('/api/projects/billing/personas/team-persona-house-voice').expect(204); // a team persona can be removed too
      expect((await personas('billing')).map((p) => p.id)).not.toContain('team-persona-house-voice');
    });
  });

  it('keeps the contract tokens resolvable', () => {
    expect(app.get<ProjectLookup>(PROJECT_LOOKUP)).toBe(lookup);
  });
});
