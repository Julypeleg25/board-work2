import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.cluster.spec.ts'],
    environment: 'node',
    testTimeout: 30_000,
    fileParallelism: false,
  },
});
