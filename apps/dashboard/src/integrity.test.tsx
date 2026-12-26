// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { render } from '@testing-library/react';
import fixtures from '../.generated/market.json';
import { App } from './App';
import { load, scenarios, validate, type Demo } from './model';

it('accepts all nine reviewed scenarios and isolates returned evidence', () => {
  const copy = structuredClone(fixtures);
  const result = validate(copy);
  expect(result).toEqual(fixtures);
  expect(result).toHaveLength(9);
  expect(result.map((d) => d.key).sort()).toEqual(
    Object.keys(scenarios).sort(),
  );
  result[0]!.resources.pop();
  expect(load()).toEqual(copy);
  expect(copy[0]!.resources).toHaveLength(6);
});

it.each([
  ['account', 'account-not-found'],
  ['account', null],
  ['asset', 'account-found'],
  ['trustline', 'trustline-unauthorized'],
  ['contract', 'code-not-found'],
  ['contract', 'instance-not-found'],
] as const)('rejects identical unhealthy %s evidence (%s)', (type, value) => {
  const data = structuredClone(fixtures);
  const row = data[0]!.resources.find((r) => r.type === type)!;
  Object.assign(row, { previous: value, current: value, reason: value });
  expect(() => validate(data)).toThrow('Invalid Market evidence');
});

const corruptions: Record<string, (data: Demo[]) => void> = {
  'absent scenario': (d) => d.pop(),
  'duplicate scenario': (d) => {
    d[1] = d[0]!;
  },
  'consistent removal of Admin and incident edges': (d) => {
    for (const demo of d) {
      demo.resources = demo.resources.filter((r) => r.id !== 'account:admin');
      for (const row of demo.resources)
        for (const key of ['dependencies', 'blockedBy'] as const)
          row[key] = row[key].filter((id) => id !== 'account:admin');
    }
  },
  'lost prerequisites': (d) => {
    d[0]!.resources.at(-1)!.dependencies = [];
  },
  'duplicate edge': (d) =>
    d[0]!.resources.at(-1)!.dependencies.push('account:admin'),
  'reordered prerequisites': (d) =>
    d[0]!.resources.at(-1)!.dependencies.reverse(),
  'resource order': (d) => d[0]!.resources.reverse(),
  'lost blocker': (d) => d[1]!.resources.at(-1)!.blockedBy.pop(),
  'unjustified blocker': (d) =>
    d[1]!.resources.at(-1)!.blockedBy.push('account:admin'),
  'wrong type': (d) => {
    d[0]!.resources[0]!.type = 'contract';
  },
  'inconsistent verdict': (d) => {
    d[1]!.status = 'healthy';
  },
  'false completeness': (d) => {
    d.find((s) => s.key === 'incomplete')!.complete = true;
  },
};
it.each(Object.keys(corruptions))('rejects %s', (name) => {
  const data = structuredClone(fixtures);
  corruptions[name]!(data);
  expect(() => validate(data)).toThrow('Invalid Market evidence');
});
it.each(
  Object.entries({
    previous: 'account-not-found',
    current: 'code-match',
    previousTTLExpired: true,
    classification: 'unchanged',
    action: 'no-action',
    attention: false,
    ledger: 'unchanged',
    decision: 'Ignore',
    extra: true,
  }),
)('rejects altered missing-holder %s', (field, value) => {
  const data = structuredClone(fixtures);
  const holder = data
    .find((d) => d.key === 'missing-holder')!
    .resources.find((r) => r.id === 'account:holder')!;
  expect(Reflect.get(holder, field)).not.toBe(value);
  Object.assign(holder, { [field]: value });
  expect(() => validate(data)).toThrow('Invalid Market evidence');
});
it('renders only the unavailable state for a false healthy account', () => {
  const row = fixtures[0]!.resources[0]!;
  const saved = { ...row };
  try {
    row.current = row.previous = row.reason = 'account-not-found';
    const view = render(<App />);
    try {
      expect(view.getByRole('alert').textContent).toContain('Demo unavailable');
      expect(view.container.textContent).not.toMatch(/healthy/i);
    } finally {
      view.unmount();
    }
  } finally {
    Object.assign(row, saved);
  }
});
