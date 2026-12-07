import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: ['platform/*', 'sdks/typescript', 'tools/new-bot'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['**/src/**/*.ts'],
      exclude: ['**/*.test.ts'],
    },
  },
});
