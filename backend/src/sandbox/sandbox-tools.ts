import { tool } from 'ai';
import { z } from 'zod';
import type { SandboxSession } from './sandbox-session.js';
import { SandboxError } from './sandbox.types.js';

/** Errors become data the model can read; only SandboxError messages (written to be safe) are passed on. */
async function safe<T extends object>(fn: () => Promise<T>): Promise<T | { error: string }> {
  try {
    return await fn();
  } catch (e) {
    return { error: e instanceof SandboxError ? e.message : 'The sandbox operation failed.' };
  }
}

/**
 * AI SDK v7 tools over one session. Everything they return is untrusted data from the container:
 * the caller must put it in delimited data blocks, never treat it as instructions.
 */
export function makeSandboxTools(session: SandboxSession, { signal }: { signal?: AbortSignal } = {}) {
  return {
    read_file: tool({
      description: 'Read a text file from the repository workspace. Path is relative to the workspace root.',
      inputSchema: z.object({ path: z.string().min(1).max(500) }),
      execute: ({ path }) => safe(() => session.readFile(path)),
    }),
    list_files: tool({
      description: 'List files and directories (up to 3 levels deep, without .git and node_modules). Defaults to the workspace root.',
      inputSchema: z.object({ dir: z.string().max(500).optional() }),
      execute: ({ dir }) => safe(async () => ({ files: await session.listFiles(dir) })),
    }),
    search_files: tool({
      description: 'Search file contents with an extended regular expression (grep -E). Returns matching lines as path:line:text.',
      inputSchema: z.object({ pattern: z.string().min(1).max(200), dir: z.string().max(500).optional() }),
      execute: ({ pattern, dir }) => safe(async () => ({ matches: await session.search(pattern, dir) })),
    }),
    write_file: tool({
      description: 'Create or overwrite a text file in the workspace (at most 1 MB). Parent directories are created.',
      inputSchema: z.object({ path: z.string().min(1).max(500), content: z.string().max(1_000_000) }),
      execute: ({ path, content }) => safe(() => session.writeFile(path, content)),
    }),
    run_command: tool({
      description: 'Run a shell command in the workspace (no network). Returns exit code, stdout and stderr (each capped). Use it to run the tests.',
      inputSchema: z.object({ command: z.string().min(1).max(10_000), timeoutSeconds: z.number().int().min(1).max(600).optional() }),
      execute: ({ command, timeoutSeconds }) => safe(() => session.run(command, { timeoutMs: timeoutSeconds ? timeoutSeconds * 1000 : undefined, signal })),
    }),
  };
}
