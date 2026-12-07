// Idempotent seed with the rows of frontend/src/lib/api/mock.ts. The orchestrator runs it after the migration.
// Additions to the mock, needed by other screens: team persona `fintech-api` (a mock project uses it), team provider `google`
// (the only connected provider: Gemini, see ai/connected-models.ts; every role defaults to it), team role `review` (every project needs all four roles; `portal-review` overrides it for client-portal).
import type { Database } from '../database/database.js';
import { settingsItems } from './settings.schema.js';

type Seed = { id: string; kind: string; name: string; description: string; detail?: string; enabled?: boolean; config?: Record<string, unknown>; project?: string };

const TEAM = 'optimum';
const PROJECT = 'client-portal';
const models = (...m: [string, string][]) => ({ models: m.map(([id, label]) => ({ id, label })) });

export const SEED_ROWS: Seed[] = [
  { id: 'ponytail', kind: 'skills', name: 'ponytail', description: 'Smallest complete change; reuse before writing', detail: 'Dev', enabled: true },
  { id: 'security-audit', kind: 'skills', name: 'security-audit', description: 'Audit auth, input handling, secrets, dependencies', detail: 'Review', enabled: true },
  { id: 'portal-ui-kit', kind: 'skills', name: 'portal-ui-kit', description: 'Client portal components and layout rules', detail: 'Dev', enabled: true, project: PROJECT },
  { id: 'nestjs-auth', kind: 'skills', name: 'nestjs-auth', description: 'Authentication and authorization in NestJS', enabled: true },
  { id: 'brand-guidelines', kind: 'skills', name: 'brand-guidelines', description: 'Team brand colors and typography', enabled: false },

  { id: 'github', kind: 'mcp', name: 'github', description: 'Repos, branches and pull requests', detail: 'HTTP', enabled: true },
  { id: 'postgres', kind: 'mcp', name: 'postgres', description: 'Read-only queries; execute needs approval', detail: 'stdio', enabled: true, config: { needsApproval: ['postgres.execute'] } },
  { id: 'figma', kind: 'mcp', name: 'figma', description: 'Design files for the portal', detail: 'HTTP', enabled: true, project: PROJECT },
  { id: 'github-project', kind: 'mcp', name: 'github', description: 'Client portal repo only, narrower token', detail: 'HTTP', enabled: true, project: PROJECT },

  { id: 'enterprise-saas', kind: 'personas', name: 'Enterprise SaaS', description: 'Formal voice · NestJS conventions · Portal UI kit', detail: 'Formal' },
  { id: 'forger-house', kind: 'personas', name: 'Forger house style', description: 'Plain voice · Ponytail rules · Dark dev UI', detail: 'Plain' },
  { id: 'fintech-api', kind: 'personas', name: 'Fintech API', description: 'Precise voice · Ledger conventions · API-first', detail: 'Precise' },
  { id: 'portal-voice', kind: 'personas', name: 'Portal support', description: 'Friendly voice for client-facing copy', detail: 'Friendly', project: PROJECT },

  { id: 'architect', kind: 'roles', name: 'Architect', description: 'Plans the change; you approve before code', detail: 'Gemini 3.5 Flash-Lite', config: { role: 'architect', label: '1 · Architect', defaultModelId: 'gemini-3.5-flash-lite', pinnedSkills: ['gitnexus-plan', 'doc-coauthoring'], gate: 'Approval gate: you approve the plan' } },
  { id: 'dev', kind: 'roles', name: 'Dev', description: 'Writes the change on a branch', detail: 'Gemini 3.5 Flash-Lite', config: { role: 'dev', label: '2 · Dev', defaultModelId: 'gemini-3.5-flash-lite', pinnedSkills: ['ponytail', 'nestjs-auth'] } },
  { id: 'qa', kind: 'roles', name: 'QA', description: 'Runs tests and checks the UI', detail: 'Gemini 3.5 Flash-Lite', config: { role: 'qa', label: '3 · QA', defaultModelId: 'gemini-3.5-flash-lite', pinnedSkills: ['webapp-testing', 'nestjs-testing'] } },
  { id: 'review', kind: 'roles', name: 'Review', description: 'Security and ponytail review', detail: 'Gemini 3.5 Flash-Lite', config: { role: 'review', label: '4 · Review', defaultModelId: 'gemini-3.5-flash-lite', pinnedSkills: ['ponytail-review', 'security-audit'] } },
  { id: 'portal-review', kind: 'roles', name: 'Review', description: 'Security and ponytail review, stricter for the portal', detail: 'Gemini 3.5 Flash-Lite', project: PROJECT, config: { role: 'review', label: '4 · Review', defaultModelId: 'gemini-3.5-flash-lite', pinnedSkills: ['ponytail-review', 'security-audit'] } },

  { id: 'anthropic', kind: 'models', name: 'Anthropic', description: 'Shared API key', detail: 'Claude Opus, Sonnet', config: models(['claude-opus', 'Claude Opus · Anthropic'], ['claude-sonnet', 'Claude Sonnet · Anthropic']) },
  { id: 'openai', kind: 'models', name: 'OpenAI', description: 'Shared API key', detail: 'GPT', config: models(['gpt', 'GPT · OpenAI']) },
  { id: 'google', kind: 'models', name: 'Google', description: 'Shared API key', detail: 'Gemini', config: models(['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite · Google'], ['gemini-3-flash-preview', 'Gemini 3 Flash (preview) · Google']) },
  { id: 'ollama', kind: 'models', name: 'Ollama', description: 'Local endpoint http://localhost:11434', detail: 'Qwen 3 Coder', config: models(['qwen3-coder', 'Qwen 3 Coder · Ollama']) },
  { id: 'client-key', kind: 'models', name: 'Anthropic (client key)', description: "Client's own key, this project only", detail: 'Claude Sonnet', project: PROJECT, config: models(['claude-sonnet', 'Claude Sonnet · Anthropic']) },
];

export async function seed(db: Database): Promise<void> {
  const base = Date.now() - SEED_ROWS.length * 1000;
  await db
    .insert(settingsItems)
    .values(
      SEED_ROWS.map((r, i) => ({
        id: r.id,
        teamId: TEAM,
        projectId: r.project ?? null,
        kind: r.kind,
        name: r.name,
        description: r.description,
        detail: r.detail ?? null,
        enabled: r.enabled ?? null,
        config: r.config ?? {},
        createdAt: new Date(base + i * 10), // list order = seed order
      })),
    )
    .onConflictDoNothing();
}
