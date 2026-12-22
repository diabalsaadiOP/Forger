import { z } from 'zod';

/** Every environment variable the backend reads. Add new keys here so a missing one fails at boot. */
export const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),
  DATABASE_URL: z.url(),
  NEO4J_URI: z.string().min(1),
  NEO4J_USERNAME: z.string().min(1),
  NEO4J_PASSWORD: z.string().min(1),
  NEO4J_DATABASE: z.string().min(1),
  // Optional so the app and its tests boot without it; AI calls answer 503 until it is set.
  GOOGLE_GENERATIVE_AI_API_KEY: z.string().min(1).optional(),
  // Where a project without a GitHub repository gets its local git folder (default: ~/forger-projects).
  FORGER_PROJECTS_DIR: z.string().min(1).optional(),
  // Web search for the Researcher stage (https://tavily.com). Optional: without it the Researcher is switched off and says so.
  TAVILY_API_KEY: z.string().min(1).optional(),
  // Groq (https://console.groq.com): its models appear in the pickers when set.
  GROQ_API_KEY: z.string().min(1).optional(),
  // Cloudflare Workers AI (https://dash.cloudflare.com): both are needed for its models to appear in the pickers.
  CLOUDFLARE_API_TOKEN: z.string().min(1).optional(),
  CLOUDFLARE_ACCOUNT_ID: z.string().min(1).optional(),
  // A self-hosted OpenAI-compatible (vLLM) server: its base URL (ending in /v1) and key. Both are needed.
  TRINITY_BASE_URL: z.url().optional(),
  TRINITY_API_KEY: z.string().min(1).optional(),
  // Encrypts stored repo tokens (AES-256-GCM). Optional so the app boots without it; saving a token answers 503 until it is set.
  FORGER_SECRET: z.string().min(32).optional(),
  // The sandbox: a Docker-compatible CLI (`kiri`, `podman` or `docker`) that runs one locked-down container per run.
  SANDBOX_RUNTIME_BIN: z.string().min(1).default('kiri'),
  SANDBOX_IMAGE: z.string().min(1).default('docker.io/library/node:22-bookworm'),
  SANDBOX_MAX_CONCURRENT: z.coerce.number().int().min(1).max(16).default(2),
  SANDBOX_LIFETIME_MINUTES: z.coerce.number().int().min(1).max(120).default(30),
  // Per-sandbox resources. The workspace is a tmpfs (it counts against memory), and a real monorepo's node_modules is large.
  SANDBOX_MEMORY: z.string().regex(/^[1-9]\d*[mg]$/, 'a size like 4g or 2048m').default('4g'),
  SANDBOX_WORKSPACE_MB: z.coerce.number().int().min(256).max(16384).default(2048),
});

export type Env = z.infer<typeof envSchema>;

/**
 * Parses raw env. On failure throws an error naming the offending keys only.
 * Never include the value: zod messages for urls and strings can echo input.
 */
export function validateEnv(raw: Record<string, unknown>): Env {
  const result = envSchema.safeParse(raw);
  if (result.success) return result.data;
  const keys = [...new Set(result.error.issues.map((i) => i.path.join('.') || '(root)'))];
  throw new Error(
    `Invalid or missing environment variables: ${keys.join(', ')}. Set them in backend/.env (see .env.example).`,
  );
}
