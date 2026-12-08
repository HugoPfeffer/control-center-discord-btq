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
            'tools/scripts/*.mjs',
            'tools/dev-stack/*.mjs',
            'tools/dev-stack/demo-bot/*.mjs',
            'bots/*/test/*.ts',
          ],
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
    files: ['platform/dashboard/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat.recommended,
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['tools/scripts/**/*.mjs', 'tools/dev-stack/**/*.mjs'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { globals: globals.node },
  },
  prettier,
);
