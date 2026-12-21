import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '../../test/db-test-utils.js';
import * as settingsSchema from '../settings/settings.schema.js';
import { settingsItems } from '../settings/settings.schema.js';
import { PER_SKILL_CHARS, SkillLibrary, TOTAL_CHARS, opening, parseSkill } from './skill-library.service.js';

const skill = (name: string, body: string, desc = `${name} guidance`) => `---\nname: ${name}\ndescription: '${desc}'\nlicense: MIT\n---\n${body}`;

describe('parseSkill and opening', () => {
  it('reads the description from the frontmatter and returns the body after it', () => {
    expect(parseSkill('x', skill('x', '# Title\nText', 'Audit spacing. Use when asked.'))).toEqual({ description: 'Audit spacing. Use when asked.', body: '# Title\nText' });
  });
  it('tolerates a skill without frontmatter, and bounds the description', () => {
    expect(parseSkill('plain', '# Just text')).toEqual({ description: 'Design guidance: plain', body: '# Just text' });
    expect(parseSkill('long', `---\ndescription: ${'d'.repeat(900)}\n---\nbody`).description).toHaveLength(300);
  });
  it('cuts at a paragraph boundary and says so, and leaves a short body alone', () => {
    expect(opening('short', 100)).toBe('short');
    const cut = opening(`${'a'.repeat(60)}\n\n${'b'.repeat(60)}`, 100);
    expect(cut).toBe(`${'a'.repeat(60)}\n[cut]`);
  });
});

describe('SkillLibrary (a skills folder on disk, the settings table in a test schema)', () => {
  let t: TestDatabase;
  let dir: string;
  let lib: SkillLibrary;
  const team = 'team-a';
  const before = process.env.FORGER_SKILLS_DIR;

  beforeAll(async () => {
    t = await createTestDatabase('skills', { ...settingsSchema });
  }, 60_000);
  afterAll(() => t?.teardown(), 60_000);

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'forger-skills-test-'));
    process.env.FORGER_SKILLS_DIR = dir;
    const put = (name: string, body: string) => {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'SKILL.md'), skill(name, body));
    };
    put('refactoring-ui', `# Refactoring UI\n${'Make the hierarchy clear. '.repeat(400)}`); // longer than one skill may contribute
    put('web-typography', '# Typography\nUse a type scale.');
    put('apple-design-system', '# Apple\nPill buttons.'); // style specific: registered but off
    mkdirSync(join(dir, 'not-in-the-bundle'));
    writeFileSync(join(dir, 'not-in-the-bundle', 'SKILL.md'), skill('not-in-the-bundle', 'ignored'));
    mkdirSync(join(dir, 'ux-heuristics')); // a folder without a SKILL.md
    lib = new SkillLibrary(t.db as never, { teamId: team } as never);
    await t.db.delete(settingsItems);
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    if (before === undefined) delete process.env.FORGER_SKILLS_DIR;
    else process.env.FORGER_SKILLS_DIR = before;
  });

  it('registers each bundled skill once, as a team skill: general ones on, style specific ones off, and never touches the user\'s choice', async () => {
    expect(await lib.register(team)).toBe(3);
    const rows = await t.db.select().from(settingsItems).where(eq(settingsItems.teamId, team));
    expect(rows.map((r) => [r.name, r.enabled, r.detail, r.projectId] as const).sort((a, b) => a[0].localeCompare(b[0]))).toEqual([['apple-design-system', false, 'Design', null], ['refactoring-ui', true, 'Design', null], ['web-typography', true, 'Design', null]]);
    await t.db.update(settingsItems).set({ enabled: false }).where(and(eq(settingsItems.teamId, team), eq(settingsItems.name, 'web-typography')));
    expect(await lib.register(team)).toBe(0); // idempotent
    expect((await t.db.select().from(settingsItems).where(eq(settingsItems.name, 'web-typography')))[0]!.enabled).toBe(false); // the user's toggle stays
  });

  it('builds bounded guidance from the enabled design skills only', async () => {
    await lib.register(team);
    const g = await lib.designGuidance(team, 'p1', false);
    expect(g.names.sort()).toEqual(['refactoring-ui', 'web-typography']);
    expect(g.text).toContain('### refactoring-ui');
    expect(g.text).toContain('Use a type scale.');
    expect(g.text).not.toContain('Pill buttons'); // off by default
    expect(g.text.length).toBeLessThanOrEqual(TOTAL_CHARS);
    expect(g.text.split('### refactoring-ui')[1]!.split('### web-typography')[0]!.length).toBeLessThanOrEqual(PER_SKILL_CHARS + 20);
    expect(g.text).toContain('[cut]');
  });

  it('for screens it keeps only the skills that apply to the fixed component kit', async () => {
    await lib.register(team);
    expect((await lib.designGuidance(team, 'p1', true)).names).toEqual(['refactoring-ui']); // typography is set by the tokens, not by the screen
  });

  it('a project can replace a skill for itself (a same-name project row wins), and a disabled team skill is not used', async () => {
    await lib.register(team);
    await t.db.insert(settingsItems).values({ id: 'p1-own', teamId: team, projectId: 'p1', kind: 'skills', name: 'refactoring-ui', enabled: true, config: { bundled: true, stage: 'design', inject: false, screens: false } });
    expect((await lib.designGuidance(team, 'p1', false)).names).toEqual(['web-typography']);
    expect((await lib.designGuidance(team, 'p2', false)).names.sort()).toEqual(['refactoring-ui', 'web-typography']); // another project is unaffected
    await t.db.update(settingsItems).set({ enabled: false }).where(and(eq(settingsItems.teamId, team), eq(settingsItems.name, 'web-typography'), eq(settingsItems.id, 'skill-web-typography')));
    expect((await lib.designGuidance(team, 'p2', false)).names).toEqual(['refactoring-ui']);
  });

  it('an empty or missing folder is an empty library, and other teams see nothing of this team\'s rows', async () => {
    process.env.FORGER_SKILLS_DIR = join(dir, 'does-not-exist');
    const empty = new SkillLibrary(t.db as never, { teamId: team } as never);
    expect(await empty.register(team)).toBe(0);
    expect(await empty.designGuidance(team, 'p1', false)).toEqual({ text: '', names: [] });
    await lib.register(team);
    expect(await lib.designGuidance('team-b', 'p1', false)).toEqual({ text: '', names: [] });
  });
});
