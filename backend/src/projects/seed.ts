// Idempotent sample data, the same as the frontend mocks (frontend/src/lib/api/mock.ts and mock-runs.ts).
// Never run against `public` from a test; the orchestrator runs it after the migration.
import { sql } from 'drizzle-orm';
import type { Database } from '../database/database.js';
import { runCounters, runs } from '../runs/runs.schema.js';
import type { RunPlan, RunResult, RunStage } from '../runs/runs.types.js';
import { projects } from './projects.schema.js';

const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms);

const gatePending: RunStage = { label: 'Approve plan', state: 'gate', note: { text: 'You', tone: 'warn' } };
const pending = (label: string): RunStage => ({ label, state: 'pending' });
const architectDone: RunStage = { label: 'Architect', state: 'done', meta: '4m 10s' };

const ssoPlan: RunPlan = {
  model: 'Claude Opus',
  tokens: '18.2k tokens',
  personaCheck: '6 of 6 rules pass',
  approach:
    "Add Google as an OpenID Connect provider next to the existing email and password login. Organizations get an `enforceSso` flag; when set, password login is refused for that organization's admins.",
  changes: ['`auth/google.strategy.ts`: new OIDC strategy', '`organizations`: migration adds `enforce_sso`', 'Login page: “Continue with Google” button, Portal UI kit'],
  decision: { title: 'Decision recorded · ADR-031', text: 'Use OIDC over SAML for Google; reuses the session model from Billing service ADR-012.' },
  promptLayers: [
    { label: '1 · Platform rules', kind: 'fixed' },
    { label: '2 · Architect role', kind: 'fixed' },
    { label: '3 · Enterprise SaaS', kind: 'persona' },
    { label: '4 · Task prompt', kind: 'generated' },
  ],
  toolCalls: ['graph_search “sso login”', 'code_context AuthService', 'load_skill gitnexus-plan', 'github.read_file auth.module.ts'],
  toolCallTotal: 7,
};

const retryPlan: RunPlan = {
  model: 'Claude Opus',
  tokens: '12.6k tokens',
  personaCheck: '5 of 5 rules pass',
  approach: 'Retry failed webhook deliveries with exponential backoff (1 min, 5 min, 30 min) and give up after five attempts. Attempts are stored in `webhook_deliveries`.',
  changes: ['`webhooks/retry.service.ts`: backoff scheduler', '`webhook_deliveries`: migration adds `attempt` and `next_try_at`'],
  promptLayers: [
    { label: '1 · Platform rules', kind: 'fixed' },
    { label: '2 · Architect role', kind: 'fixed' },
    { label: '3 · Fintech API', kind: 'persona' },
    { label: '4 · Task prompt', kind: 'generated' },
  ],
  toolCalls: ['graph_search “webhook retry”', 'code_context WebhookService'],
  toolCallTotal: 2,
};

const csvResult: RunResult = {
  minutes: 41,
  sendBacks: 1,
  files: [
    { path: 'src/invoices/export-csv.service.ts', added: 88, removed: 0 },
    { path: 'src/invoices/invoices.controller.ts', added: 12, removed: 3 },
    { path: 'src/invoices/csv-escape.ts', added: 41, removed: 0 },
    { path: 'web/app/invoices/page.tsx', added: 22, removed: 15 },
    { path: 'test/invoices/export-csv.e2e-spec.ts', added: 51, removed: 0 },
  ],
  qa: { headline: 'All tests pass · attempt 2', detail: 'Attempt 1 failed: values starting with “=” were not escaped. Sent back to Dev, fixed in the escape helper.' },
  review: { headline: 'Approved with 2 notes', notes: ['security-audit: CSV formula injection covered, no findings', 'Persona check: 5 of 5 rules pass'] },
  graph: ['ADR-044 · Stream CSV exports', '4 artifacts · plan, patch, test report, review', '5 files linked to this run'],
};

export async function seed(db: Database, teamId = 'optimum'): Promise<void> {
  await db
    .insert(projects)
    .values([
      { teamId, id: 'client-portal', name: 'Client portal', repoUrl: 'github.com/optimum/client-portal', personaId: 'enterprise-saas' },
      { teamId, id: 'billing', name: 'Billing service', repoUrl: 'github.com/optimum/billing', personaId: 'fintech-api' },
      { teamId, id: 'forger', name: 'Forger', repoUrl: 'github.com/diabalsaadiOP/Forger', personaId: 'forger-house' },
    ])
    .onConflictDoNothing();

  const sso = (id: string, startedAt: Date) => ({
    teamId,
    id,
    projectId: 'client-portal',
    request: 'Add SSO login with Google',
    status: 'waiting' as const,
    stage: 'Approval gate',
    branch: `forger/${id}`,
    personaName: 'Enterprise SaaS',
    startedBy: 'Diab',
    startedAt,
    stages: [architectDone, gatePending, pending('Dev'), pending('QA'), pending('Review')],
    plan: ssoPlan,
  });
  await db
    .insert(runs)
    .values([
      sso('run-142', ago(12 * MIN)),
      sso('run-143', ago(MIN)),
      {
        teamId,
        id: 'run-141',
        projectId: 'billing',
        request: 'Retry failed webhooks with backoff',
        status: 'running' as const,
        stage: 'QA',
        branch: 'forger/run-141',
        personaName: 'Fintech API',
        startedBy: 'Diab',
        startedAt: ago(3 * MIN),
        stages: [architectDone, { label: 'Approve plan', state: 'done', meta: 'Diab' }, { label: 'Dev', state: 'done', meta: '1m 52s' }, { label: 'QA', state: 'current', meta: 'running' }, pending('Review')],
        plan: retryPlan,
      },
      {
        teamId,
        id: 'run-139',
        projectId: 'billing',
        request: 'Export invoices as CSV',
        status: 'done' as const,
        stage: 'Done',
        branch: 'forger/run-139',
        personaName: 'Fintech API',
        startedBy: 'Diab',
        startedAt: ago(24 * 60 * MIN),
        stages: [
          { label: 'Architect', state: 'done' },
          { label: 'Approved by Diab', state: 'done' },
          { label: 'Dev', state: 'done', meta: '2 attempts' },
          { label: 'QA', state: 'done', note: { text: 'sent back once', tone: 'warn' } },
          { label: 'Review', state: 'done' },
        ],
        result: csvResult,
      },
    ])
    .onConflictDoNothing();

  // The next started run is run-144; never lower an existing counter.
  await db
    .insert(runCounters)
    .values({ teamId, last: 143 })
    .onConflictDoUpdate({ target: runCounters.teamId, set: { last: sql`greatest(${runCounters.last}, 143)` } });
}
