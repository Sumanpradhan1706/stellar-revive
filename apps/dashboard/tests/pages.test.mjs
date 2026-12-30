import { URL } from 'node:url';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { allowed, headers, manifest, route } from '../pages/release.mjs';
const rules = readFileSync(
  new URL('../pages/_headers', import.meta.url),
  'utf8',
);
const files = new Set(['index.html', 'dashboard/index.html', '_headers']);
it('serves separate root and guided dashboard entries', () => {
  expect(route(files, '/')).toEqual({ status: 200, file: 'index.html' });
  expect(route(files, '/dashboard/?page=lab')).toEqual({
    status: 200,
    file: 'dashboard/index.html',
  });
});
it('preserves encoded queries when normalizing directory aliases', () => {
  for (const path of ['/dashboard', '/dashboard/index.html']) {
    expect(route(files, path + '?q=a%26b&v=2')).toEqual({
      status: 308,
      location: '/dashboard/?q=a%26b&v=2',
    });
  }
});
it('never falls back to the application for private or unknown paths', () => {
  for (const path of [
    '/_headers',
    '/.env',
    '/dashboard/unknown',
    '/../index.html',
    '//example.org',
  ])
    expect(route(files, path)).toEqual({ status: 404, file: '404.html' });
});
it('allows same-origin frames without allowing external scripts', () => {
  for (const path of ['/', '/dashboard/', '/404']) {
    const h = headers(rules, path);
    expect(h['X-Frame-Options']).toBe('SAMEORIGIN');
    for (const directive of [
      "frame-ancestors 'self'",
      "frame-src 'self'",
      "script-src 'self'",
    ])
      expect(h['Content-Security-Policy'].split('; ')).toContain(directive);
  }
});
it('reserves immutable caching for hashed assets', () => {
  expect(headers(rules, '/assets/site-12345678.js')['Cache-Control']).toContain(
    'immutable',
  );
  for (const path of ['/', '/dashboard/'])
    expect(headers(rules, path)['Cache-Control']).toBe('no-cache');
  for (const path of [
    'assets/site.js',
    'assets/site-12345678.js.map',
    'private.zip',
    '.env',
    'dashboard/secret.json',
  ])
    expect(allowed(path)).toBe(false);
});
it('orders release entries independently of directory traversal', () => {
  expect(
    manifest(
      new Map([
        ['z', 'x'],
        ['a', 'y'],
      ]),
    ).map((row) => row.path),
  ).toEqual(['a', 'z']);
});
