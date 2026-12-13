import { expect, it, vi } from 'vitest';
import {
  loadPlan,
  inspectPlan,
  parseBindings,
  reconcile,
  type Observation,
  type AccountInspector,
} from './src/index.js';
const plan = await loadPlan('examples/payment-demo/revive.yaml');
const doc = {
  version: 1,
  project: plan.project,
  network: 'testnet',
  accounts: {},
};
const json = (accounts: object) => JSON.stringify({ ...doc, accounts });
const valid = (value: string) => ['public-a', 'public-b'].includes(value);
const present = {
  id: 'account:admin',
  type: 'account',
  state: 'present',
  reason: 'account-found',
  address: 'public-a',
  ledger: 20,
  balanceStroops: '0',
} as const;
const absent = {
  id: 'account:customer',
  type: 'account',
  state: 'absent',
  reason: 'account-not-found',
  address: 'public-b',
  ledger: 20,
} as const;
it('accepts partial bindings and rejects duplicate names even after JSON unescaping', () => {
  expect(
    parseBindings(json({ admin: 'public-a' }), plan, valid).get('admin'),
  ).toBe('public-a');
  for (const bad of [
    json({ admin: 'public-a' }).replace(
      '"admin":',
      '"adm\\u0069n":"public-b","admin":',
    ),
    json({}).replace('"version":', '"version":2,"version":'),
  ])
    expect(() => parseBindings(bad, plan, valid)).toThrow(/duplicate key/);
});
it.each([
  { version: 2 },
  { project: 'other' },
  { network: 'mainnet' },
  { network: 'local' },
  { extra: true },
  { accounts: [] },
  { accounts: { other: 'public-a' } },
  { accounts: { admin: 'private-value' } },
  { accounts: { admin: 'public-a', customer: 'public-a' } },
])('rejects invalid bindings %#', (bad) => {
  expect(() =>
    parseBindings(JSON.stringify({ ...doc, ...bad }), plan, valid),
  ).toThrow();
});
it('enforces byte and mapping limits', () => {
  expect(() =>
    parseBindings(json({}) + ' '.repeat(16384), plan, valid),
  ).toThrow(/16 KiB/);
  expect(() =>
    parseBindings(
      json(
        Object.fromEntries(
          Array.from({ length: 101 }, (_, i) => [i, 'public-a']),
        ),
      ),
      plan,
      valid,
    ),
  ).toThrow(/100/);
});
it('avoids RPC for empty bindings and explains dependency blockers', async () => {
  const lookup = vi.fn();
  const report = await inspectPlan(plan, json({}), { valid, lookup });
  expect(lookup).not.toHaveBeenCalled();
  expect(report.summary).toEqual({
    present: 0,
    absent: 0,
    unknown: 3,
    'not-inspected': 3,
  });
  expect(report.resources[4]).toMatchObject({
    state: 'not-inspected',
    recommendation: 'deferred',
    blockedBy: ['account:admin'],
  });
  expect(report.resources[5]?.blockedBy).toEqual([
    'account:customer',
    'asset:shopusd',
  ]);
});
it('distinguishes found, missing and unbound accounts in plan order', async () => {
  const lookup: AccountInspector['lookup'] = async () =>
    new Map<string, import('./src/index.js').AccountResult>([
      ['public-a', { state: 'present', ledger: 20, balanceStroops: '0' }],
      ['public-b', { state: 'absent', ledger: 20 }],
    ]);
  const report = await inspectPlan(
    plan,
    json({ customer: 'public-b', admin: 'public-a' }),
    { valid, lookup },
  );
  expect(report.resources.map((r) => r.id)).toEqual(
    plan.steps.map((s) => s.id),
  );
  expect(report.resources.map((r) => r.recommendation)).toEqual([
    'keep',
    'recommend-provision',
    'blocked-unknown',
    'deferred',
    'deferred',
    'deferred',
  ]);
  expect(report.resources[2]?.reason).toBe('identity-unbound');
  expect(report.summary).toEqual({
    present: 1,
    absent: 1,
    unknown: 1,
    'not-inspected': 3,
  });
  expect(report.resources[3]?.blockedBy).toEqual(['account:issuer']);
  expect(report.resources[4]?.blockedBy).toEqual([]);
});
it('treats incomplete inspector results as unknown', async () => {
  const r = await inspectPlan(plan, json({ admin: 'public-a' }), {
    valid,
    lookup: async () => new Map(),
  });
  expect(r.resources[0]).toMatchObject({
    state: 'unknown',
    reason: 'invalid-rpc-response',
  });
});
it('preserves inputs and makes missing observations explicit regardless of order', () => {
  const items = [present, absent];
  const before = structuredClone({ plan, items });
  const r = reconcile(plan, items, valid);
  expect(r).toEqual(reconcile(plan, [absent, present], valid));
  expect({ plan, items }).toEqual(before);
  expect(r.resources[2]).toMatchObject({
    state: 'unknown',
    reason: 'observation-missing',
    recommendation: 'blocked-unknown',
  });
});
it.each([
  [present, present],
  [{ ...present, id: 'account:x' }],
  [{ ...present, id: 'asset:shopusd' }],
  [{ ...present, ledger: 0 }],
  [{ ...present, address: 'bad' }],
  [{ ...present, state: 'broken' }],
  [{ ...present, balanceStroops: undefined }],
  [{ ...present, balanceStroops: '1.5' }],
  [{ ...present, balanceStroops: '9223372036854775808' }],
  [{ ...absent, reason: 'rpc-timeout' }],
])('rejects inconsistent evidence %#', (...items) => {
  expect(() =>
    reconcile(plan, items as unknown as Observation[], valid),
  ).toThrow();
});
