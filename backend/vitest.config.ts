import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Resolves the path aliases declared in tsconfig.json, including the ones
  // added by `nest g library`. Requires Vite 8, which ships this option.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // drops what a crashed run left behind in the live databases (test/global-cleanup.ts)
    globalSetup: ['./test/global-cleanup.ts'],
    root: './',
    // The live Neon pooler can drop a session's search_path when several test files hit it at once.
    fileParallelism: false,
    include: ['**/*.spec.ts'],
  },
});
