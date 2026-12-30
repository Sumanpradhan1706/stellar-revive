// @vitest-environment jsdom
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import {
  act,
  cleanup,
  render,
  screen,
  fireEvent,
  within,
} from '@testing-library/react';
import { App } from './App';
import projection from '../.generated/recovery.json';
import { loadRecovery, stories, type Projection } from './recovery';
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const select = (value: string, label = 'Scenario') =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const lab = async () => {
  render(<App />);
  press('Recovery Lab');
  await screen.findByText('Start simulation');
};
const advance = () =>
  act(() => {
    vi.advanceTimersByTime(3300);
  });
const stage = (text: string) =>
  fireEvent.click(
    within(screen.getByLabelText('Simulation timeline')).getByText(text),
  );
const fetchGuard = vi.fn(() => {
  throw Error('online');
});
beforeEach(() => {
  window.history.replaceState(null, '', '/');
  vi.stubGlobal('fetch', fetchGuard);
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
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(fetchGuard).not.toHaveBeenCalled();
});
it('separates configuration and ledger, with filters, sorting and evidence links', () => {
  render(<App />);
  press('Compare');
  select('missing-holder');
  select('Missing', 'Filter changes');
  expect(screen.getByText('Unchanged / Missing')).toBeTruthy();
  press('Resource ID');
  expect(
    screen
      .getByRole('button', { name: 'Resource ID' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  fireEvent.change(screen.getByLabelText('Search comparison'), {
    target: { value: 'issuer' },
  });
  expect(screen.getByText(/No matching changes/)).toBeTruthy();
  press('Reset');
  fireEvent.click(screen.getByText('account:holder', { selector: 'b' }));
  expect(screen.getByRole('dialog').textContent).toContain('Downstream');
  press('View plan');
  expect(screen.getByLabelText('Scenario')).toHaveProperty(
    'value',
    'missing-holder',
  );
  expect(document.querySelector('details[open]')?.textContent).toContain(
    'Review account',
  );
});
it('keeps unknown evidence out of missing results and exposes conflicts', () => {
  render(<App />);
  press('Compare');
  select('incomplete');
  select('Missing', 'Filter changes');
  expect(screen.getByText(/No matching/)).toBeTruthy();
  select('Unknown or incomplete', 'Filter changes');
  expect(screen.getAllByText('Rpc timeout').length).toBeGreaterThan(0);
  select('different-issuer');
  select('Identity conflict', 'Filter changes');
  expect(document.querySelector('.change')?.textContent).toContain(
    'Identity conflict',
  );
});
it('uses planner order, direct blockers and the related standalone simulation', async () => {
  render(<App />);
  press('Recovery Plan');
  select('lab:multi');
  expect(
    [...document.querySelectorAll('summary b')].map((x) => x.textContent),
  ).toEqual([
    'account:admin',
    'account:holder',
    'account:issuer',
    'asset:usd',
    'trustline:holder:usd',
    'contract:shop',
  ]);
  expect(document.querySelector('details:last-child')?.textContent).toContain(
    'trustline:holder:usd',
  );
  press('Open recovery simulation');
  await screen.findByText('Start simulation');
  stage('Verification');
  expect(screen.getByText('6/6')).toBeTruthy();
  expect(screen.getByText('Verification · Partial')).toBeTruthy();
  expect(screen.getByText('Attention required')).toBeTruthy();
  expect(screen.getAllByText(/Balance and sequence changed/)).toHaveLength(2);
  press('Compare disruption');
  expect(screen.getByLabelText('Scenario')).toHaveProperty(
    'value',
    'lab:multi',
  );
});
it('stays paused until requested and cancels timers on seek, reset, switch and navigation', async () => {
  await lab();
  vi.useFakeTimers();
  advance();
  expect(screen.getByText('Start simulation')).toBeTruthy();
  press('Play');
  advance();
  expect(screen.getByRole('heading', { name: 'Disruption' })).toBeTruthy();
  press('Pause');
  advance();
  press('Previous step');
  expect(screen.getByText('Start simulation')).toBeTruthy();
  press('Play');
  press('Restart');
  advance();
  expect(screen.getByText('Start simulation')).toBeTruthy();
  press('Play');
  select('healthy');
  advance();
  expect(screen.getByText('Start simulation')).toBeTruthy();
  press('Play');
  press('About');
  advance();
  expect(vi.getTimerCount()).toBe(0);
});
it('auto stops on verification and returns to baseline', async () => {
  await lab();
  vi.useFakeTimers();
  press('Play');
  for (let i = 0; i < 6; i++) advance();
  expect(screen.getByRole('button', { name: 'Play' })).toHaveProperty(
    'disabled',
    true,
  );
  press('Return to baseline');
  expect(screen.queryByText('6/6')).toBeNull();
});
it.each([
  ['false-success', 'Failed', '3/6'],
  ['interrupted', 'Interrupted', '2/6'],
  ['failed-prerequisite', 'Failed', '3/6'],
  ['partial', 'Incomplete', '4/6'],
  ['unchanged-unhealthy', 'Incomplete', '4/6'],
])('retains %s verification limits', async (key, result, count) => {
  await lab();
  select(key);
  stage('Verification');
  expect(screen.getByText(count)).toBeTruthy();
  expect(screen.getAllByText(result).length).toBeGreaterThan(0);
  if (key === 'false-success')
    expect(screen.getByText(/rejects that claim/)).toBeTruthy();
  if (key === 'failed-prerequisite')
    expect(screen.getAllByText(/Blocked by/).length).toBeGreaterThan(0);
});
it('rejects tampering before showing any plan or playback', async () => {
  await lab();
  select('tampered');
  expect(screen.getByRole('alert').textContent).toContain('digest');
  expect(screen.queryByText('Play')).toBeNull();
  expect(screen.queryByText('Original plan')).toBeNull();
  press('Open guided example');
  expect(screen.getByText('Start simulation')).toBeTruthy();
});
it('validates exact inventory and rejects modified nested decisions', () => {
  expect(Object.keys(stories).sort()).toEqual(
    projection.labs.map((l) => l.key).sort(),
  );
  const cases: ((p: Projection) => void)[] = [
    (p) => p.labs.pop(),
    (p) => p.market.reverse(),
    (p) => p.rows.find((r) => r.dependencies.length)!.dependencies.pop(),
    (p) => {
      const r = p.rows.find((r) => r.dependencies.length)!;
      r.dependencies.push(r.dependencies[0]!);
    },
    (p) => {
      p.labs[0]!.evidence!.counts.satisfied = 0;
    },
    (p) => {
      p.labs.find((l) => l.key === 'false-success')!.simulation =
        'verified-synthetic';
    },
    (p) => {
      p.labs[0]!.evidence!.results[0]!.transition.outcome = 'failed';
    },
    (p) => {
      p.labs[0]!.evidence!.results[0]!.post = 500;
    },
  ];
  for (const mutate of cases) {
    const copy = structuredClone(projection);
    mutate(copy);
    expect(loadRecovery(copy)).toBeNull();
  }
});
it('fails closed in the shell when the generated projection is incomplete', () => {
  const last = projection.labs.pop()!;
  try {
    render(<App />);
    expect(screen.getByRole('alert').textContent).toContain('Demo unavailable');
  } finally {
    projection.labs.push(last);
  }
});
