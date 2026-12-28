import { readFileSync, readdirSync } from 'node:fs';
import { extname, relative, join, sep } from 'node:path';
import { createHash } from 'node:crypto';
export const types = {
  '.html': 'text/html; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const required = [
  'index.html',
  'dashboard/index.html',
  '404.html',
  'mark.svg',
  'licenses.md',
  'robots.txt',
  '_headers',
];
export function allowed(name) {
  return (
    required.includes(name) ||
    /^assets\/[a-zA-Z0-9_-]+-[\w-]{8}\.(js|css|woff2)$/.test(name)
  );
}
export function inventory(root) {
  const files = new Map();
  for (const entry of readdirSync(root, {
    recursive: true,
    withFileTypes: true,
  })) {
    const path = join(entry.parentPath, entry.name);
    const name = relative(root, path).split(sep).join('/');
    if (entry.isDirectory() && ['assets', 'dashboard'].includes(name)) continue;
    if (!entry.isFile() || !allowed(name))
      throw Error('Unexpected static output');
    const data = readFileSync(path);
    if (!data.length || data.length > 25 * 1024 * 1024)
      throw Error('Invalid asset size');
    if (
      !name.endsWith('.woff2') &&
      /(?:\bS[A-Z2-7]{55}\b|-----BEGIN [^-]*PRIVATE KEY|github_pat_|ghp_\w{20}|sourceMappingURL=|node:fs|node:crypto|stellar-sdk|submitTransaction|TransactionEnvelope|\.stellar-transactions|\.revive-checkpoints|localhost:|127\.0\.0\.1)/.test(
        data.toString(),
      )
    )
      throw Error('Unexpected private or runtime marker in ' + name);
    files.set(name, data);
  }
  if (required.some((f) => !files.has(f)) || files.size > 1000)
    throw Error('Invalid distribution membership');
  return files;
}
export function manifest(files) {
  return [...files.keys()].sort().map((path) => {
    const bytes = files.get(path);
    return {
      path,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  });
}
export function route(files, target) {
  const q = target.indexOf('?');
  const path = q < 0 ? target : target.slice(0, q);
  const redirect = new Map([
    ['/index.html', '/'],
    ['/dashboard', '/dashboard/'],
    ['/dashboard/index.html', '/dashboard/'],
    ['/404.html', '/404'],
  ]).get(path);
  if (redirect)
    return { status: 308, location: redirect + (q < 0 ? '' : target.slice(q)) };
  const file = path.endsWith('/')
    ? path.slice(1) + 'index.html'
    : path.slice(1);
  if (path.startsWith('/') && file !== '_headers' && files.has(file))
    return { status: 200, file };
  return { status: 404, file: '404.html' };
}
export function headers(text, path) {
  const result = {};
  let applies = false;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('/'))
      applies = line.endsWith('*')
        ? path.startsWith(line.slice(0, -1))
        : path === line;
    else if (applies && line.trim()) {
      const i = line.indexOf(':');
      if (i < 1) throw Error('Malformed header');
      const key = line.slice(0, i).trim();
      if (Object.hasOwn(result, key)) throw Error('Overlapping header policy');
      result[key] = line.slice(i + 1).trim();
    }
  }
  return result;
}
export const mime = (file) => types[extname(file)];
