import { defineConfig } from 'vitest/config';

// Real-container tests: `RUN_SANDBOX_TESTS=1 npm run test:container` (needs the runtime and the image; see docs/sandbox.md).
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    fileParallelism: false,
    include: ['**/*.container-spec.ts'],
    testTimeout: 180_000,
    hookTimeout: 300_000,
  },
});
