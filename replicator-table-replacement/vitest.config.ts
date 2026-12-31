import { defineConfig } from 'vitest/config';

// Run from the repository root: npx vitest run --config replicator-table-replacement/vitest.config.ts
export default defineConfig({
  test: {
    include: ['replicator-table-replacement/*.integration.spec.ts'],
    environment: 'node',
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
