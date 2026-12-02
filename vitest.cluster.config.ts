import { defineConfig } from 'vitest/config';

/** Tests that need the primary + standby cluster of `scripts/test-cluster.sh`. */
export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.cluster.spec.ts'],
    environment: 'node',
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
