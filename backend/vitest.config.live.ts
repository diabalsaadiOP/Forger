import { defineConfig } from 'vitest/config';

// Live Gemini checks, run by hand: LIVE_AI=1 npx vitest run --config ./vitest.config.live.ts
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { globals: true, root: './', fileParallelism: false, testTimeout: 180_000, hookTimeout: 90_000, include: ['**/*.live-spec.ts'] },
});
