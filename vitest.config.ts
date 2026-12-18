import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      'platform/*/vitest.config.ts',
      'sdks/typescript',
      'sdks/render',
      'tools/new-bot',
      'templates/bot-typescript',
      'bots/*/vitest.config.ts',
      {
        test: {
          name: 'ops-config',
          root: '.',
          include: ['deploy/test/*.test.ts'],
        },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      include: ['**/src/**/*.ts'],
      exclude: ['**/*.test.ts'],
    },
  },
});
