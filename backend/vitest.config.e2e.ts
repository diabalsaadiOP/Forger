import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // drops what a crashed run left behind in the live databases (test/global-cleanup.ts)
    globalSetup: ['./test/global-cleanup.ts'],
    root: './',
    // The live Neon pooler can drop a session's search_path when several test files hit it at once.
    fileParallelism: false,
    // These tests drive a background pipeline through live Neon and Aura, whose latency varies: Vitest's 5 s default flakes.
    testTimeout: 30_000,
    hookTimeout: 60_000,
    include: ['**/*.e2e-spec.ts'],
  },
});
