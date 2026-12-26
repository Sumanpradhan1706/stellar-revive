import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: [
      'apps/**/*.test.ts',
      'apps/dashboard/src/**/*.test.tsx',
      'apps/dashboard/tests/*.test.mjs',
      'packages/**/*.test.ts',
    ],
  },
});
