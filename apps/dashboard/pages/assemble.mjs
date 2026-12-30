import console from 'node:console';
import {
  mkdirSync,
  renameSync,
  copyFileSync,
  rmdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { inventory, manifest } from './release.mjs';
const root = join(import.meta.dirname, 'dist');
const dest = (name) => join(root, name);
// Both entries are already linked to root-relative assets by Vite.
mkdirSync(dest('dashboard'));
renameSync(dest('index.html'), dest('dashboard/index.html'));
renameSync(dest('site/index.html'), dest('index.html'));
rmdirSync(dest('site'));
for (const name of ['_headers', '404.html', 'robots.txt'])
  copyFileSync(join(import.meta.dirname, name), dest(name));
copyFileSync(join(import.meta.dirname, '../public/mark.svg'), dest('mark.svg'));
const files = inventory(root);
writeFileSync(
  join(import.meta.dirname, '../.generated/pages-manifest.json'),
  JSON.stringify(manifest(files), null, 2) + '\n',
);
console.log(
  'Static release ready in apps/dashboard/pages/dist with ' +
    files.size +
    ' files',
);
