import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.spec.ts'],
    exclude: ['packages/*/test/**/*.integration.spec.ts', 'packages/*/test/**/*.cluster.spec.ts', '**/node_modules/**'],
    environment: 'node',
  },
});
