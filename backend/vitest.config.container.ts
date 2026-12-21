import { defineConfig } from 'vitest/config';

// Real-container tests: `RUN_SANDBOX_TESTS=1 npm run test:container` (needs the runtime and the image; see docs/sandbox.md).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // drops what a crashed run left behind in the live databases (test/global-cleanup.ts)
    globalSetup: ['./test/global-cleanup.ts'],
    root: './',
    fileParallelism: false,
    include: ['**/*.container-spec.ts'],
    testTimeout: 180_000,
    hookTimeout: 300_000,
  },
});
