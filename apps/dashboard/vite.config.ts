import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { resolve } from 'node:path';
import type { Connect } from 'vite';
const start: Connect.NextHandleFunction = (req, res, next) => {
  if (req.url === '/') {
    res.writeHead(302, { Location: './site/' });
    res.end();
  } else next();
};
export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/' : './',
  publicDir: mode === 'pages' ? false : 'public',
  envDir: false,
  plugins: [
    tailwindcss(),
    mode === 'website' && {
      name: 'website-entry',
      configureServer(server) {
        server.middlewares.use(start);
      },
      configurePreviewServer(server) {
        server.middlewares.use(start);
      },
    },
  ],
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
  build: {
    outDir: mode === 'pages' ? 'pages/dist' : 'dist',
    rolldownOptions: {
      input: {
        dashboard: resolve(import.meta.dirname, 'index.html'),
        website: resolve(import.meta.dirname, 'site/index.html'),
      },
    },
    assetsInlineLimit: 0,
    license: { fileName: 'licenses.md' },
  },
}));
