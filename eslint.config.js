import js from '@eslint/js';
import tseslint from 'typescript-eslint';
export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      '.tools/**',
      '.tmp/**',
      '.stellar-transactions/**',
      '.revive/**',
      '**/.revive-checkpoints/**',
      'coverage/**',
      '.vscode/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
);
