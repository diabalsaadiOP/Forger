import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    // The live Neon pooler can drop a session's search_path when several test files hit it at once.
    fileParallelism: false,
    include: ['**/*.e2e-spec.ts'],
  },
});
