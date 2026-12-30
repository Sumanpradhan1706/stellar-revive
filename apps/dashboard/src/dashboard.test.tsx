// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import {
  cleanup,
  render,
  screen,
  fireEvent,
  within,
} from '@testing-library/react';
import { App } from './App';
import { validate, load, edges, related, layout, status } from './model';
const data = load()!;
const button = (name: string) => screen.getByRole('button', { name });
const click = (name: string) => fireEvent.click(button(name));
const select = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw Error('offline');
    }),
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function () {
    this.open = false;
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('SR010 dashboard', () => {
  it('labels synthetic offline mode across pages and never fetches', () => {
    render(<App />);
    for (const page of ['Resources', 'About', 'Overview']) {
      click(page);
      expect(button(page).getAttribute('aria-current')).toBe('page');
      for (const label of [
        'Synthetic demo',
        'Testnet',
        'Offline',
        'No transaction execution or blockchain writes',
      ])
        expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it('counts the six resources and updates review totals across navigation', () => {
    render(<App />);
    expect(screen.getByText('6 healthy')).toBeTruthy();
    select('Scenario', 'simulated-reset');
    expect(screen.getByText('6 need review')).toBeTruthy();
    click('Explore');
    expect(
      within(screen.getByRole('table')).getAllByText('Missing'),
    ).toHaveLength(3);
    select('Finding', 'Missing');
    expect(screen.getByText('Showing 3 of 6 resources')).toBeTruthy();
    click('Reset');
    expect(screen.getByText('Showing 6 of 6 resources')).toBeTruthy();
    click('Overview');
    expect(screen.getByText('0 healthy')).toBeTruthy();
  });
  it.each([
    ['missing-holder', 'account:holder', 'Missing'],
    ['different-issuer', 'account:issuer', 'Identity conflict'],
    ['missing-line', 'trustline:holder:usd', 'Missing'],
    ['missing-code', 'contract:shop', 'Missing'],
    ['missing-instance', 'contract:shop', 'Missing'],
    ['incomplete', 'account:issuer', 'Unknown'],
    ['blocked', 'contract:shop', 'Blocked'],
  ])('shows %s without substituting other states', (key, id, label) => {
    render(<App />);
    click('Resources');
    select('Scenario', key);
    const row = button(id).closest('tr')!;
    expect(within(row).getByText(label)).toBeTruthy();
    if (key === 'incomplete') expect(screen.queryByText('Missing')).toBeNull();
    if (key === 'missing-code' || key === 'missing-instance')
      expect(row.textContent).toContain(
        key === 'missing-code' ? 'No active code' : 'No active instance',
      );
  });
  it('searches, sorts, filters and clears empty results', () => {
    render(<App />);
    click('Resources');
    click('Resource ID');
    expect(screen.getAllByRole('row')[1]!.textContent).toContain(
      'trustline:holder:usd',
    );
    select('Resource type', 'account');
    select('Search resources', 'ISSUER');
    expect(screen.getByText('Showing 1 of 6 resources')).toBeTruthy();
    select('Finding', 'Healthy');
    select('Search resources', 'unknown');
    expect(screen.getByText(/No resources match/)).toBeTruthy();
    click('Clear filters');
    expect(screen.getByText('Showing 6 of 6 resources')).toBeTruthy();
  });
  it('links through prerequisites in the evidence drawer', () => {
    render(<App />);
    click('Resources');
    click('contract:shop');
    const dialog = within(screen.getByRole('dialog'));
    expect(dialog.getByText(/cannot prove initialization/)).toBeTruthy();
    fireEvent.click(dialog.getByRole('button', { name: 'account:admin' }));
    expect(dialog.getByText('Admin')).toBeTruthy();
    click('Close panel');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('computes direct prerequisites, transitive dependents and deterministic non-overlapping ranks', () => {
    const rows = data[0]!.resources,
      points = layout(rows);
    expect(related(rows, 'asset:usd')).toEqual({
      upstream: ['account:issuer'],
      downstream: new Set(['trustline:holder:usd', 'contract:shop']),
    });
    expect(new Set(points.map((p) => [p.x, p.y].join())).size).toBe(
      rows.length,
    );
    expect(edges(rows)).toHaveLength(5);
    for (const edge of edges(rows))
      expect(points.find((n) => n.r.id === edge.source)!.x).toBeLessThan(
        points.find((n) => n.r.id === edge.target)!.x,
      );
  });
  it('exposes keyboard-selectable graph alternatives with affected resources', async () => {
    render(<App />);
    select('Scenario', 'missing-holder');
    click('Dependency Graph');
    fireEvent.click(await screen.findByRole('button', { name: 'List' }));
    const row = (id: string) =>
      within(document.querySelector<HTMLElement>('.adjacency')!).getByRole(
        'button',
        { name: id },
      );
    click('trustline:holder:usd');
    expect(button('trustline:holder:usd').getAttribute('aria-pressed')).toBe(
      'true',
    );
    expect(row('account:holder').parentElement?.className).toBe('Blocker');
    expect(row('asset:usd').parentElement?.className).toBe('Prerequisite');
    expect(row('contract:shop').parentElement?.className).toBe('Downstream');
  });
  it('rejects duplicates, unknown dependencies, false healthy verdicts and incomplete summaries', () => {
    for (const change of ['duplicate', 'invalid', 'incomplete', 'falsified']) {
      const copy = structuredClone(data);
      const d = copy[0]!;
      if (change === 'duplicate') d.resources.push(d.resources[0]!);
      if (change === 'invalid') d.resources[0]!.dependencies.push('made-up');
      if (change === 'incomplete') d.complete = false;
      if (change === 'falsified') copy[1]!.status = 'healthy';
      expect(() => validate(copy)).toThrow();
    }
    expect(status({ ...data[0]!.resources[0]!, attention: true })).toBe(
      'Review',
    );
  });
});
