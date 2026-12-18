// @ts-check
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/',
      '**/dist/',
      '**/coverage/',
      'eslint.config.js',
      '**/vitest.config.ts',
      'sdks/typescript/src/generated/',
      'platform/control-plane/src/generated/',
      'platform/dashboard/src/generated/',
      // Each bot's config type, written by `platform-sdk generate-config` like the folders above.
      '**/*.generated.ts',
      '**/vite.config.ts',
      '**/playwright.config.ts',
      '**/test-results/',
      '**/playwright-report/',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          // Plain scripts with no tsconfig of their own.
          allowDefaultProject: [
            'deploy/dev-bot.mjs',
            'deploy/test/discord-live.mjs',
            'tools/dev-stack/*.mjs',
            'tools/dev-stack/demo-bot/*.mjs',
            'bots/pago/scripts/*.mjs',
            'bots/bebu/scripts/*.mjs',
          ],
          // The default cap is 8 files; the bot scripts above take it past that.
          maximumDefaultProjectFileMatchCount_THIS_WILL_SLOW_DOWN_LINTING: 24,
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // Explicit return types on exported functions keep SDK and protocol surfaces readable.
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ['bots/*/test/**/*.ts', 'templates/bot-typescript/test/**/*.ts'],
    languageOptions: {
      parserOptions: { projectService: false, project: ['./bots/tsconfig.tests.json'] },
    },
  },
  {
    files: ['platform/dashboard/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat.recommended,
    languageOptions: { globals: globals.browser },
  },
  {
    files: [
      'deploy/dev-bot.mjs',
      'deploy/test/*.mjs',
      'tools/dev-stack/**/*.mjs',
      'bots/pago/scripts/*.mjs',
      'bots/bebu/scripts/*.mjs',
    ],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { globals: globals.node },
  },
  prettier,
);
