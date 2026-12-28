// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  render,
  screen,
  fireEvent,
  within,
} from '@testing-library/react';
import {
  existsSync,
  mkdtempSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL, URL as NodeURL } from 'node:url';
import { Site } from './Site';
import { App } from '../App';
import { load, status } from '../model';
function visit(route = 'home') {
  window.history.replaceState(null, '', '/site/#' + route);
  return render(<Site />);
}
const button = (name: string) => screen.getByRole('button', { name });
beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw Error('offline');
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});
it('offers an offline tour without embedding or fetching a dashboard until requested', () => {
  const { container } = visit();
  expect(screen.getByText(/No wallet required/)).toBeTruthy();
  expect(container.querySelector('iframe')).toBeNull();
  expect(screen.getByText('Launch interactive demo').getAttribute('href')).toBe(
    '../index.html',
  );
  expect(fetch).not.toHaveBeenCalled();
});
it.each([
  ['Healthy', 'healthy'],
  ['Disrupted', 'missing-holder'],
  ['Needs review', 'different-issuer'],
] as const)('shows %s from the fixed Market evidence', (label, key) => {
  const { container } = visit();
  fireEvent.click(button(label));
  const rows = load()!.find((d) => d.key === key)!.resources;
  expect(
    [...container.querySelectorAll('.node small')]
      .map((el) => el.textContent)
      .sort(),
  ).toEqual(rows.map(status).sort());
  expect(container.querySelectorAll('.map g')).toHaveLength(
    rows.flatMap((r) => r.dependencies).length,
  );
  expect(
    screen.getByLabelText('Inspect this comparison').getAttribute('href'),
  ).toContain('market=' + key);
});
it('dismisses mobile navigation and restores its toggle', () => {
  visit();
  const menu = button('Navigation menu');
  fireEvent.click(menu);
  expect(menu.getAttribute('aria-expanded')).toBe('true');
  fireEvent.keyDown(screen.getByText('Home'), { key: 'Escape' });
  expect(document.activeElement).toBe(menu);
  expect(menu.getAttribute('aria-expanded')).toBe('false');
});
it('opens each tour in the real local dashboard entry', () => {
  visit();
  fireEvent.click(button('Load interactive preview'));
  for (const name of [
    'Overview',
    'Dependency Graph',
    'Compare',
    'Recovery Plan',
    'Recovery Lab',
  ]) {
    fireEvent.click(button(name));
    expect(
      screen.getByTitle('Interactive synthetic ' + name).getAttribute('src'),
    ).toMatch('../index.html?view=' + encodeURIComponent(name));
  }
});
function guidePath(file: string, moduleURL = import.meta.url) {
  return fileURLToPath(new NodeURL('../../../../' + file, moduleURL));
}

it.each(['ordinary', 'with spaces', 'naïve-日本語', 'literal%20percent'])(
  'resolves present and missing guides under %s',
  (name) => {
    const root = mkdtempSync(join(tmpdir(), 'guide-' + name + '-'));
    const guide = join(root, 'README.md');
    try {
      writeFileSync(guide, '# Example', { flag: 'wx' });
      const moduleURL = pathToFileURL(
        join(root, 'apps/dashboard/src/site/site.test.tsx'),
      ).href;
      expect(guidePath('README.md', moduleURL)).toBe(guide);
      expect(existsSync(guidePath('README.md', moduleURL))).toBe(true);
      expect(existsSync(guidePath('missing.md', moduleURL))).toBe(false);
    } finally {
      if (existsSync(guide)) unlinkSync(guide);
      rmdirSync(root);
    }
  },
);

it('uses existing GitHub guides and user initiated links only', () => {
  const { container } = visit('docs');
  const links = container.querySelectorAll('a[href^="https:"]');
  expect(links.length).toBeGreaterThan(16);
  for (const link of links) {
    const u = new URL((link as HTMLAnchorElement).href);
    expect(u.origin).toBe('https://github.com');
    expect(u.pathname).toMatch(/^\/Sumanpradhan1706\/stellar-revive/);
    const file = u.pathname.split('/blob/main/')[1];
    if (file) expect(existsSync(guidePath(file)), file).toBe(true);
  }
  expect(fetch).not.toHaveBeenCalled();
});
it('loads guided multi at its first lab stage', async () => {
  visit('start');
  const link = screen.getByText('Multi-resource disruption').closest('a')!;
  window.history.replaceState(null, '', link.href);
  cleanup();
  render(<App />);
  expect(
    within(screen.getByRole('navigation', { name: 'Dashboard' }))
      .getByRole('button', { name: 'Recovery Lab' })
      .getAttribute('aria-current'),
  ).toBe('page');
  expect((await screen.findAllByText(/Baseline/)).length).toBeGreaterThan(0);
  expect(fetch).not.toHaveBeenCalled();
});
it.each([true, false])(
  'reports clipboard success or denial (%s)',
  async (allowed) => {
    const writeText = vi.fn(async () => {
      if (!allowed) throw Error('private diagnostic');
    });
    const old = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    try {
      visit('start');
      fireEvent.click(button('Copy Build and validate locally'));
      expect(
        await screen.findByText(allowed ? 'Copied' : /Copy unavailable/),
      ).toBeTruthy();
      expect(writeText).toHaveBeenCalledWith(
        'pnpm build\nnode apps/cli/dist/index.js validate examples/minimal/revive.yaml',
      );
      expect(screen.queryByText('private diagnostic')).toBeNull();
    } finally {
      if (old) Object.defineProperty(navigator, 'clipboard', old);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  },
);
it('handles an invalid fragment and returns to documentation on navigation', async () => {
  visit('unknown');
  expect(screen.getByText('Page unavailable')).toBeTruthy();
  window.location.hash = 'docs';
  expect(await screen.findByText('Blueprint format')).toBeTruthy();
  expect(document.title).toContain('Documentation');
});
