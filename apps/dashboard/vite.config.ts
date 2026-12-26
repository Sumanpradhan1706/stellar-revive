import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
export default defineConfig({
  envDir: false,
  plugins: [tailwindcss()],
  server: {
    host: '127.0.0.1',
    fs: {
      strict: true,
      allow: [
        import.meta.dirname,
        resolve(import.meta.dirname, '../../node_modules/.pnpm'),
      ],
    },
  },
  preview: { host: '127.0.0.1' },
  build: { assetsInlineLimit: 0, license: { fileName: 'licenses.md' } },
});
