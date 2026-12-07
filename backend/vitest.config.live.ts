import { defineConfig } from 'vitest/config';

// Live model checks, never part of `npm test`: LIVE_AI=1 npx vitest run --config ./vitest.config.live.ts
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { globals: true, root: './', include: ['**/*.live-spec.ts'] },
});
