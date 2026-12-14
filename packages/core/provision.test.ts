import { it, expect, vi } from 'vitest';
import {
  createPlan,
  parseBlueprint,
  provisionAccount,
  type AccountResult,
  type ProvisionServices,
} from './src/index.js';
vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }));
const plan = createPlan(
  parseBlueprint(
    'version: 1\nproject: sample\nnetwork: testnet\naccounts: [{name: admin}, {name: other}]',
  ),
);
const bindings = JSON.stringify({
  version: 1,
  project: 'sample',
  network: 'testnet',
  accounts: { admin: 'bound', other: 'second' },
});
const input = { plan, bindings, account: 'admin' };
const execute = { ...input, confirmTestnetFunding: true };
const absent = { state: 'absent', ledger: 5 } as const;
const present = {
  state: 'present',
  ledger: 6,
  balanceStroops: '9007199254740993',
} as const;
const unknown = { state: 'unknown', reason: 'rpc-timeout' } as const;
function fixture(...reads: AccountResult[]) {
  const lookup = vi.fn(
    async () => new Map([['bound', reads.shift() ?? unknown]]),
  );
  const reserve = vi
    .fn<ProvisionServices['attempts']['reserve']>()
    .mockResolvedValue({ verify: async () => true });
  const fund = vi
    .fn<ProvisionServices['fund']>()
    .mockResolvedValue('acknowledged');
  return {
    inspector: {
      valid: (s: string) => ['bound', 'second'].includes(s),
      lookup,
    },
    fund,
    attempts: { reserve, check: async () => 'available' as const },
  };
}
it.each([
  [present, 'already-present'],
  [absent, 'preview-ready'],
  [unknown, 'blocked-unknown'],
] as const)(
  'previews %j without reserving or sending',
  async (initial, status) => {
    const services = fixture(initial);
    expect(await provisionAccount(input, services)).toMatchObject({
      initial,
      status,
      mode: 'preview',
      fundingRequests: 0,
    });
    expect(services.attempts.reserve).not.toHaveBeenCalled();
    expect(services.fund).not.toHaveBeenCalled();
  },
);
it.each([
  [present, 'already-present'],
  [unknown, 'blocked-unknown'],
  [
    { state: 'unknown', reason: 'network-identity-mismatch' },
    'blocked-network',
  ],
  [{ ...absent, ledger: 0 }, 'blocked-unknown'],
  [{ ...absent, balanceStroops: '0' }, 'blocked-unknown'],
] as const)('blocks unsafe execution for %j', async (initial, status) => {
  const services = fixture(initial);
  expect(await provisionAccount(execute, services)).toMatchObject({
    status,
    fundingRequests: 0,
  });
  expect(services.attempts.reserve).not.toHaveBeenCalled();
  expect(services.fund).not.toHaveBeenCalled();
});
it('rejects invalid selections and files before lookup', async () => {
  const services = fixture(absent);
  for (const changes of [
    { account: '*' },
    { account: 'undeclared' },
    ...['mainnet', 'futurenet'].map((network) => ({
      bindings: bindings.replace('testnet', network),
    })),
    { bindings: bindings.replace('sample', 'different') },
    { bindings: bindings.replace('bound', 'bad') },
    {
      bindings: bindings.replace(
        '"version"',
        '"confirmTestnetFunding":true,"version"',
      ),
    },
  ])
    await expect(
      provisionAccount({ ...execute, ...changes }, services),
    ).rejects.toThrow();
  expect(services.inspector.lookup).not.toHaveBeenCalled();
  expect(services.fund).not.toHaveBeenCalled();
});
it('verifies delayed visibility and skips a second execution', async () => {
  const services = fixture(absent, absent, absent, unknown, present, present);
  expect(await provisionAccount(execute, services)).toMatchObject({
    initial: absent,
    final: present,
    status: 'present-after-attempt',
    fundingRequests: 1,
  });
  expect(await provisionAccount(execute, services)).toMatchObject({
    status: 'already-present',
    fundingRequests: 0,
  });
  expect(services.inspector.lookup).toHaveBeenCalledTimes(6);
  expect(services.inspector.lookup).toHaveBeenCalledWith(
    'testnet',
    ['bound'],
    expect.any(AbortSignal),
  );
  expect(services.fund).toHaveBeenCalledExactlyOnceWith(
    'testnet',
    'bound',
    expect.any(AbortSignal),
    true,
  );
  expect(services.attempts.reserve).toHaveBeenCalledTimes(1);
});
it('reports presence after a lost response without transaction attribution', async () => {
  const services = fixture(absent, absent, present);
  services.fund.mockRejectedValueOnce(new Error('sensitive'));
  expect(await provisionAccount(execute, services)).toMatchObject({
    response: 'indeterminate',
    status: 'present-after-attempt',
    final: present,
  });
});
it.each(['acknowledged', 'rate-limited', 'timeout', 'http-error'] as const)(
  'keeps %s unresolved on stale, missing and uncertain reads',
  async (response) => {
    const services = fixture(
      absent,
      absent,
      { ...present, ledger: 5 },
      unknown,
      absent,
    );
    services.fund.mockResolvedValueOnce(response);
    expect(await provisionAccount(execute, services)).toMatchObject({
      response,
      status: 'funding-outcome-unknown',
      final: absent,
    });
    expect(services.inspector.lookup).toHaveBeenCalledTimes(5);
    expect(services.fund).toHaveBeenCalledTimes(1);
  },
);
it('prevents a write if reservation fails', async () => {
  const services = fixture(absent);
  services.attempts.reserve.mockRejectedValueOnce(new Error('sensitive'));
  expect(await provisionAccount(execute, services)).toMatchObject({
    reason: 'storage-failure',
    fundingRequests: 0,
  });
  expect(services.fund).not.toHaveBeenCalled();
});

it('fails closed on stalled persistence even if storage later resolves', async () => {
  vi.useFakeTimers();
  try {
    const services = fixture(absent);
    services.attempts.reserve.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ verify: async () => true }), 6000),
        ),
    );
    const pending = provisionAccount(execute, services);
    await vi.advanceTimersByTimeAsync(6001);
    expect(await pending).toMatchObject({
      reason: 'storage-failure',
      fundingRequests: 0,
    });
    expect(services.fund).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it.each([
  [present, 'already-present'],
  [unknown, 'blocked-unknown'],
  [
    { state: 'unknown', reason: 'network-identity-mismatch' },
    'blocked-network',
  ],
  [{ ...absent, ledger: 4 }, 'blocked-unknown'],
  [{ ...present, ledger: 5 }, 'blocked-unknown'],
] as const)(
  'rechecks after reserving and skips a write on %j',
  async (recheck, status) => {
    const services = fixture(absent, recheck);
    const result = await provisionAccount(execute, services);
    expect(result).toMatchObject({
      initial: absent,
      recheck,
      status,
      fundingRequests: 0,
    });
    expect(services.attempts.reserve.mock.invocationCallOrder[0]).toBeLessThan(
      services.inspector.lookup.mock.invocationCallOrder[1]!,
    );
    expect(services.fund).not.toHaveBeenCalled();
  },
);
it('rejects presence at the same ledger as the second absence', async () => {
  const services = fixture(
    absent,
    { ...absent, ledger: 6 },
    present,
    present,
    present,
  );
  expect(await provisionAccount(execute, services)).toMatchObject({
    status: 'funding-outcome-unknown',
    final: { state: 'unknown', reason: 'invalid-rpc-response' },
  });
});
it('blocks a recheck for a different address', async () => {
  const services = fixture();
  services.inspector.lookup
    .mockResolvedValueOnce(new Map([['bound', absent]]))
    .mockResolvedValueOnce(new Map([['second', absent]]));
  expect(await provisionAccount(execute, services)).toMatchObject({
    status: 'blocked-unknown',
    fundingRequests: 0,
  });
  expect(services.fund).not.toHaveBeenCalled();
});
