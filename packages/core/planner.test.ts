import { expect, it } from 'vitest';
import {
  createPlan,
  blueprintSchema,
  loadBlueprint,
  parseBlueprint,
  type ProvisioningPlan,
} from './src/index.js';

const base = {
  version: 1,
  project: 'shop',
  network: 'testnet',
  accounts: [{ name: 'admin' }, { name: 'buyer' }],
};
const asset = { name: 'usd', code: 'Usd2', issuer: 'admin' };
it('applies semantic checks to direct schema consumers', () => {
  expect(
    blueprintSchema.safeParse({
      ...base,
      accounts: [{ name: 'a' }, { name: 'a' }],
    }).success,
  ).toBe(false);
  expect(
    blueprintSchema.safeParse({
      ...base,
      assets: [{ ...asset, issuer: 'missing' }],
    }).success,
  ).toBe(false);
});
const line = { account: 'buyer', asset: 'usd' };
const contract = (name: string, ...dependsOn: string[]) => ({
  name,
  deployer: 'admin',
  wasm: './bin/' + name + '.wasm',
  dependsOn,
});
function parse(extra: object) {
  return parseBlueprint(JSON.stringify({ ...base, ...extra }));
}
function verify(plan: ProvisioningPlan) {
  const done = new Set<string>();
  for (const step of plan.steps) {
    expect(done.has(step.id)).toBe(false);
    for (const dep of step.dependencies) expect(done.has(dep)).toBe(true);
    done.add(step.id);
  }
  return plan;
}

it('normalizes omitted and empty collections identically', () => {
  expect(parse({})).toEqual(
    parse({ assets: [], contracts: [], trustlines: [] }),
  );
});
it('models every payment resource and its prerequisites', async () => {
  const plan = verify(
    createPlan(await loadBlueprint('examples/payment-demo/revive.yaml')),
  );
  expect(plan).toMatchObject({
    version: 1,
    mode: 'offline',
    network: 'testnet',
    project: 'stellar-payment-demo',
  });
  expect(plan.steps.map((s) => [s.id, s.intent, s.dependencies])).toEqual([
    ['account:admin', 'ensure-account', []],
    ['account:customer', 'ensure-account', []],
    ['account:issuer', 'ensure-account', []],
    ['asset:shopusd', 'resolve-asset', ['account:issuer']],
    ['contract:payment', 'deploy-contract', ['account:admin']],
    [
      'trustline:customer:shopusd',
      'ensure-trustline',
      ['account:customer', 'asset:shopusd'],
    ],
  ]);
});
it('preserves case, permits different issuers and accepts boundary lengths', () => {
  expect(
    parse({
      assets: [
        asset,
        { ...asset, name: 'other', issuer: 'buyer' },
        { ...asset, name: 'short', code: 'A' },
        { ...asset, name: 'long', code: '0123456789ab' },
      ],
    }).assets,
  ).toHaveLength(4);
});
it.each(['', 'FOO_BAR', 'ABCDEFGHIJKLM', 'é', 'A B'])(
  'rejects bad code %j',
  (code) =>
    expect(() => parse({ assets: [{ ...asset, code }] })).toThrow(
      /assets.0.code/,
    ),
);
it.each([
  [{ assets: [asset, { ...asset, code: 'B' }] }, /Duplicate resource ID/],
  [{ assets: [asset, { ...asset, name: 'other' }] }, /Duplicate classic/],
  [{ assets: [asset], trustlines: [line, line] }, /Duplicate resource ID/],
  [{ contracts: [contract('a'), contract('a')] }, /Duplicate resource ID/],
  [{ assets: [{ ...asset, issuer: 'x' }] }, /account:x/],
  [{ assets: [asset], trustlines: [{ ...line, account: 'x' }] }, /account:x/],
  [
    { assets: [asset], trustlines: [{ ...line, account: 'admin' }] },
    /own asset/,
  ],
  [{ trustlines: [line] }, /asset:usd/],
  [{ contracts: [{ ...contract('a'), deployer: 'x' }] }, /account:x/],
  [{ contracts: [contract('a', 'contract:x')] }, /contract:x/],
  [{ contracts: [contract('a', 'unknown:x')] }, /resource ID/],
  [{ contracts: [contract('a', 'contract:a')] }, /Self-dependency/],
  [
    { contracts: [contract('a', 'account:buyer', 'account:buyer')] },
    /Duplicate dependency/,
  ],
  [{ contracts: [contract('a', 'account:admin')] }, /Duplicate dependency/],
  [{ contracts: [{ ...contract('a'), secret: 'forbidden' }] }, /Unexpected/],
  [{ contracts: [contract('a', 'trustline:buyer')] }, /resource ID/],
] as const)('rejects invalid resources %#', (extra, error) =>
  expect(() => parse(extra)).toThrow(error),
);
it.each([
  '/x.wasm',
  '../x.wasm',
  'a/../x.wasm',
  'a/./x.wasm',
  'a//x.wasm',
  'a\\x.wasm',
  'C:x.wasm',
  'C:/x.wasm',
  '\\\\server\\x.wasm',
  '//host/a.wasm',
  'https://x.wasm',
  'file:x.wasm',
  '%2e%2e/x.wasm',
  'a.wasm:stream.wasm',
  'aux.wasm',
  'COM1/a.wasm',
  'x. /b.wasm',
  'x.wat',
  'x\0.wasm',
  '.wasm',
  'a'.repeat(240) + '.wasm',
])('rejects unsafe path %j', (wasm) =>
  expect(() => parse({ contracts: [{ ...contract('a'), wasm }] })).toThrow(
    /wasm/,
  ),
);
it('bounds each resource collection and explicit fan-in', () => {
  for (const [key, item] of Object.entries({
    accounts: base.accounts[0],
    contracts: contract('a'),
    assets: asset,
    trustlines: line,
  })) {
    expect(() => parse({ [key]: Array(101).fill(item) })).toThrow(/100/);
  }
  expect(() =>
    parse({ contracts: [contract('a', ...Array(17).fill('account:buyer'))] }),
  ).toThrow(/16/);
});
it('canonicalizes reordered branches, chains, and independent nodes without mutating inputs', () => {
  const b = parse({
    assets: [asset, { ...asset, name: 'eur', code: 'EUR' }],
    trustlines: [line, { ...line, asset: 'eur' }],
    contracts: [
      contract('z'),
      contract('b', 'contract:z'),
      contract('a', 'contract:z'),
      contract('c', 'contract:b', 'contract:a', 'trustline:buyer:usd'),
      contract('d', 'contract:c'),
    ],
  });
  const before = structuredClone(b);
  const plan = verify(createPlan(b));
  expect(b).toEqual(before);
  expect(
    plan.steps.filter((s) => s.type === 'contract').map((s) => s.id),
  ).toEqual([
    'contract:z',
    'contract:a',
    'contract:b',
    'contract:c',
    'contract:d',
  ]);
  b.accounts.reverse();
  b.assets.reverse();
  b.trustlines.reverse();
  b.contracts.reverse();
  for (const c of b.contracts) c.dependsOn.reverse();
  expect(JSON.stringify(verify(createPlan(b)))).toBe(JSON.stringify(plan));
});
it('selects newly ready IDs ahead of larger waiting IDs', () => {
  const b = parse({
    contracts: [contract('z'), contract('a', 'contract:b'), contract('b')],
  });
  expect(
    verify(createPlan(b))
      .steps.slice(-3)
      .map((s) => s.id),
  ).toEqual(['contract:b', 'contract:a', 'contract:z']);
});
it('separates disjoint cyclic components from a blocked chain', () => {
  expect(() =>
    parse({
      contracts: [
        contract('a', 'contract:b'),
        contract('b', 'contract:a'),
        contract('c', 'contract:e'),
        contract('e', 'contract:d'),
        contract('d', 'contract:c'),
        contract('f', 'contract:b', 'contract:c'),
        contract('g', 'contract:f'),
        contract('free'),
      ],
    }),
  ).toThrow(
    'Circular dependency detected in [contract:a, contract:b]; [contract:c, contract:d, contract:e]\nBlocked by cycles: contract:f, contract:g',
  );
});
