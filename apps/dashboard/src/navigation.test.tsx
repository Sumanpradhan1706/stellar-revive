// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { App } from './App';
import { load } from './model';
import { loadRecovery } from './recovery';

const select = () => screen.getByLabelText<HTMLSelectElement>('Scenario');
const choose = (value: string) =>
  fireEvent.change(select(), { target: { value } });
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const query = () => new URLSearchParams(location.search);
function open(query = '') {
  cleanup();
  history.replaceState(null, '', '/nested/index.html' + query);
  render(<App />);
}
beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
  vi.restoreAllMocks();
});

it('keeps the default and legacy embedded Lab entry paused', async () => {
  open();
  expect(select().value).toBe('healthy');
  expect(screen.getByRole('heading', { name: 'Overview' })).toBeTruthy();
  open('?view=Recovery%20Lab&market=healthy');
  expect(select().value).toBe('multi');
  expect(await screen.findByText('Play')).toBeTruthy();
});
it('restores every generated Market and lifecycle selection including linked pairs', async () => {
  for (const { key } of load()!) {
    open('?view=Compare&market=' + key);
    expect(select().value).toBe(key);
  }
  for (const { key, evidence } of loadRecovery()!.labs) {
    open('?view=Recovery+Lab&lab=' + key);
    expect(select().value).toBe(key);
    await screen.findByText('Recovery Lab', { selector: 'h1' });
    if (evidence) {
      open('?view=Recovery+Plan&market=lab%3A' + key);
      expect(select().value).toBe('lab:' + key);
      press('Open recovery simulation');
      expect(query().get('lab')).toBe(key);
      expect(query().has('market')).toBe(false);
    }
  }
});
it.each([
  'market=misspelled',
  'market=',
  'market=healthy&market=healthy',
  'market=%C0%AF',
  'market=%',
  'market=%3Csvg%3E',
  'view=Unknown',
  'view=Compare&view=Overview',
  'view=Compare&lab=multi',
  'view=Recovery+Lab&market=blocked',
  'view=Recovery+Lab&lab=multi&market=healthy',
  'view=Recovery+Lab&lab=',
  'view=Recovery+Lab&lab=multi&lab=repeat',
  'view=Recovery+Lab&lab=constructor',
  'market=lab:tampered',
])('rejects %s without showing unrelated evidence', (q) => {
  open('?' + q);
  expect(screen.getByRole('alert').textContent).toContain(
    'scenario is unavailable',
  );
  expect(screen.queryByLabelText('Scenario')).toBeNull();
  expect(document.body.textContent).not.toContain('<svg>');
});
it('explicitly replaces a bad link without losing the prefix, fragment or other parameters', () => {
  open('?ref=guide&market=bad#main');
  const count = history.length;
  press('Open default demonstration');
  expect(history.length).toBe(count);
  expect(location.pathname + location.hash).toBe('/nested/index.html#main');
  expect(query().get('ref')).toBe('guide');
  expect(query().get('market')).toBe('healthy');
  expect(select().value).toBe('healthy');
});
it('persists scenario and plan across remount and traverses actual history without duplicate pushes', async () => {
  open('?view=Compare&market=healthy&ref=test');
  choose('missing-holder');
  expect(query().get('market')).toBe('missing-holder');
  press('Review plan');
  expect(query().get('view')).toBe('Recovery Plan');
  expect(query().get('ref')).toBe('test');
  const count = history.length;
  press('Recovery Plan');
  expect(history.length).toBe(count);
  cleanup();
  render(<App />);
  expect(select().value).toBe('missing-holder');
  expect(screen.getByText('Dependency order')).toBeTruthy();
  history.back();
  await waitFor(() => expect(screen.getByText('Review plan')).toBeTruthy());
  history.back();
  await waitFor(() => expect(select().value).toBe('healthy'));
  history.forward();
  await waitFor(() => expect(select().value).toBe('missing-holder'));
  expect(history.length).toBe(count);
});
it('keeps playback out of history and carries only inspectable evidence between views', async () => {
  open('?view=Recovery+Lab&lab=multi');
  await screen.findByText('Play');
  press('Play');
  choose('false-success');
  expect(query().get('lab')).toBe('false-success');
  cleanup();
  render(<App />);
  expect(select().value).toBe('false-success');
  expect(await screen.findByText('Play')).toBeTruthy();
  press('Compare');
  expect(query().get('market')).toBe('lab:false-success');
  expect(query().has('lab')).toBe(false);
  press('Recovery Lab');
  choose('tampered');
  press('Compare');
  expect(query().get('market')).toBe('healthy');
  expect(query().has('lab')).toBe(false);
});
