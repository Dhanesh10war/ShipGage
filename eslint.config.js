import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';
import eslintConfigPrettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: ['dist', 'dist-worker', 'node_modules', 'coverage', 'shipgage-specs', 'qaforge-specs'],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended, eslintConfigPrettier],
    files: ['**/*.{ts,tsx,mjs}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  {
    files: ['worker/**/*.mjs'],
    ignores: ['worker/executor/scratch.mjs'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'fs',
              message: 'Only worker/executor/scratch.mjs may touch local disk.',
            },
            {
              name: 'node:fs',
              message: 'Only worker/executor/scratch.mjs may touch local disk.',
            },
            {
              name: 'fs/promises',
              message: 'Only worker/executor/scratch.mjs may touch local disk.',
            },
            {
              name: 'node:fs/promises',
              message: 'Only worker/executor/scratch.mjs may touch local disk.',
            },
          ],
        },
      ],
    },
  }
);
