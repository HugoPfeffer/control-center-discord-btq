import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'platform/*/vitest.config.ts',
      'sdks/typescript',
      'tools/new-bot',
      'bots/*/vitest.config.ts',
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['**/src/**/*.ts'],
      exclude: ['**/*.test.ts'],
    },
  },
});
