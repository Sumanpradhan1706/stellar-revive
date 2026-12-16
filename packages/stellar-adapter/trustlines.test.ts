import { Asset, Keypair, Networks, StrKey, xdr } from '@stellar/stellar-sdk';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { accountInspector as reader, TESTNET_RPC_URL } from './src/index.js';
import {
  inspectPlan,
  loadPlan,
  parseBlueprint,
  createPlan,
  resolveClassic,
  type TrustlineQuery,
} from '../core/src/index.js';
import { runCli } from '../../apps/cli/src/cli.js';

const file = 'examples/payment-demo/revive.yaml';
const plan = await loadPlan(file);
const publicId = (n: number) =>
  StrKey.encodeEd25519PublicKey(Buffer.alloc(32, n));
const issuer = publicId(1),
  customer = publicId(2),
  admin = publicId(3);
const bindings = (
  accounts: Record<string, string> = { issuer, customer, admin },
) =>
  JSON.stringify({
    version: 1,
    network: 'testnet',
    project: plan.project,
    accounts,
  });
const inspect = (source = bindings()) => inspectPlan(plan, source, reader);
const query: TrustlineQuery = {
  id: 'trustline:customer:shopusd',
  holder: customer,
  issuer,
  code: 'SHOPUSD',
  assetType: 'credit_alphanum12',
};
const pk = (address: string) => Keypair.fromPublicKey(address).xdrPublicKey();
const key = (q: TrustlineQuery) =>
  xdr.LedgerKey.trustline(
    new xdr.LedgerKeyTrustLine({
      accountId: pk(q.holder),
      asset: new Asset(q.code, q.issuer).toTrustLineXdrObject(),
    }),
  ).toXdr('base64');
function account(address: string) {
  const accountId = pk(address);
  const a = new xdr.AccountEntry({
    accountId,
    balance: 100n,
    seqNum: 1n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 0, 0, 0),
    signers: [],
    ext: xdr.AccountEntryExt.v0(),
  });
  return {
    key: xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })).toXdr(
      'base64',
    ),
    xdr: xdr.LedgerEntryData.account(a).toXdr('base64'),
    lastModifiedLedgerSeq: 10,
  };
}
function line(
  q = query,
  flags = 1,
  balance = 9007199254740993n,
  limit = 9223372036854775807n,
  ext: xdr.TrustLineEntryExt = xdr.TrustLineEntryExt.v0(),
) {
  const t = new xdr.TrustLineEntry({
    accountId: pk(q.holder),
    asset: new Asset(q.code, q.issuer).toTrustLineXdrObject(),
    balance,
    limit,
    flags,
    ext,
  });
  return {
    key: key(q),
    xdr: xdr.LedgerEntryData.trustline(t).toXdr('base64'),
    lastModifiedLedgerSeq: 19,
  };
}
const calls: string[] = [];
let accountRows: ReturnType<typeof account>[];
let lines: unknown;
let height: number;
let network: string;
beforeEach(() => {
  calls.length = 0;
  network = Networks.TESTNET;
  accountRows = [admin, issuer, customer].map(account);
  lines = [line()];
  height = 20;
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    const { method, id, params } = JSON.parse(String(opts.body));
    calls.push(method);
    if (
      url !== TESTNET_RPC_URL ||
      opts.redirect !== 'error' ||
      !opts.signal ||
      opts.method !== 'POST'
    )
      throw new Error();
    if (method === 'getNetwork')
      return Response.json({
        jsonrpc: '2.0',
        id,
        result: { passphrase: network, protocolVersion: 30 },
      });
    if (method !== 'getLedgerEntries') throw new Error();
    const keys: string[] = params.keys;
    const first = xdr.LedgerKey.fromXdr(keys[0]!, 'base64');
    const result =
      first.type === 'account'
        ? {
            latestLedger: 20,
            entries: accountRows.filter((r) => keys.includes(r.key)),
          }
        : { latestLedger: height, entries: lines };
    return Response.json({ jsonrpc: '2.0', id, result });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(
    calls.every((m) => m === 'getNetwork' || m === 'getLedgerEntries'),
  ).toBe(true);
});
const resultFor = async () =>
  (await inspect()).resources.find((r) => r.id === query.id);
it('resolves distinct case-sensitive short and long codes and issuers in deterministic order', async () => {
  const yaml =
    'version: 1\nproject: demo\nnetwork: testnet\naccounts: [{name: one},{name: two}]\nassets: [{name: short, issuer: one, code: UsD1},{name: other, issuer: two, code: UsD1},{name: lower, issuer: one, code: usd1},{name: long, issuer: two, code: LongCode1234}]';
  const p = createPlan(parseBlueprint(yaml));
  const ids = resolveClassic(
    p,
    new Map([
      ['one', issuer],
      ['two', admin],
    ]),
    reader.valid,
  ).assets;
  expect(ids.get('short')).toEqual({
    code: 'UsD1',
    assetType: 'credit_alphanum4',
    issuer,
  });
  expect(ids.get('other')?.issuer).toBe(admin);
  expect(ids.get('lower')?.code).toBe('usd1');
  expect(ids.get('long')?.assetType).toBe('credit_alphanum12');
  const short = { ...query, ...ids.get('short')!, id: 'short' };
  lines = [line(query), line(short)];
  const found = await reader.trustlines('testnet', [short, query]);
  expect(found.get('short')?.state).toBe('present');
  expect(found.get(query.id)?.state).toBe('present');
  expect(calls).toEqual(['getNetwork', 'getLedgerEntries']);
});
it('rejects invalid code, type, address, duplicate key and self-trustline before RPC', async () => {
  for (const patch of [
    { code: 'X!' },
    { code: '' },
    { code: '1234567890123' },
    { code: 'Á' },
    { issuer: 'bad' },
    { holder: issuer },
    { assetType: 'credit_alphanum4' as const },
  ]) {
    await expect(
      reader.trustlines('testnet', [{ ...query, ...patch }]),
    ).rejects.toThrow();
  }
  await expect(
    reader.trustlines('testnet', [query, { ...query, id: 'alias' }]),
  ).rejects.toThrow();
  await expect(inspect(bindings({ issuer, customer: issuer }))).rejects.toThrow(
    /Duplicate/,
  );
  await expect(
    inspect(bindings({ issuer: 'invalid', customer })),
  ).rejects.toThrow(/Invalid/);
  expect(calls).toEqual([]);
});
it('rejects conflicting resolved assets and self-trustlines in direct planner resolution', () => {
  const p = createPlan(
    parseBlueprint(
      'version: 1\nnetwork: testnet\nproject: demo\naccounts: [{name: one},{name: two}]\nassets: [{name: first, issuer: one, code: USD},{name: second, issuer: two, code: USD}]',
    ),
  );
  expect(() =>
    resolveClassic(
      p,
      new Map([
        ['one', issuer],
        ['two', issuer],
      ]),
      reader.valid,
    ),
  ).toThrow();
  expect(() =>
    resolveClassic(
      plan,
      new Map([
        ['issuer', issuer],
        ['customer', issuer],
      ]),
      reader.valid,
    ),
  ).toThrow();
});
it('keeps exact 64-bit units, liabilities, ledger provenance and clawback status without claiming issuance', async () => {
  const ext = xdr.TrustLineEntryExt.v1(
    new xdr.TrustLineEntryV1({
      liabilities: new xdr.Liabilities({
        buying: 9007199254740995n,
        selling: 7n,
      }),
      ext: xdr.TrustLineEntryV1Ext.v0(),
    }),
  );
  lines = [line(query, 5, undefined, undefined, ext)];
  const report = await inspect();
  expect(report.resources.map((r) => r.id)).toEqual(
    plan.steps.map((s) => s.id),
  );
  expect(report.resources.find((r) => r.type === 'asset')).toMatchObject({
    state: 'not-inspected',
    reason: 'identity-resolved',
    code: 'SHOPUSD',
    issuer,
  });
  expect(report.resources.find((r) => r.type === 'trustline')).toMatchObject({
    state: 'present',
    reason: 'trustline-authorized',
    recommendation: 'keep',
    balance: '9007199254740993',
    limit: '9223372036854775807',
    buyingLiabilities: '9007199254740995',
    sellingLiabilities: '7',
    authorized: true,
    clawbackEnabled: true,
    lastModifiedLedgerSeq: 19,
    ledger: 20,
    sponsorship: 'unavailable',
    blockedBy: [],
  });
  expect(report.summary).toEqual({
    present: 4,
    absent: 0,
    unknown: 0,
    'not-inspected': 2,
  });
  expect(calls).toEqual([
    'getNetwork',
    'getLedgerEntries',
    'getNetwork',
    'getLedgerEntries',
  ]);
});
it('requires explicit validated absence and distinguishes limited authorization from full access', async () => {
  lines = [];
  expect(await resultFor()).toMatchObject({
    state: 'absent',
    recommendation: 'recommend-provision',
    reason: 'trustline-not-found',
  });
  for (const flags of [0, 2]) {
    lines = [line(query, flags)];
    expect(await resultFor()).toMatchObject({
      state: 'present',
      authorized: false,
      maintainLiabilitiesOnly: flags === 2,
      recommendation: 'review-authorization',
    });
  }
});
it('reports missing public identities and avoids dependent reads without the required bindings', async () => {
  for (const [accounts, reason] of [
    [{ issuer }, 'holder-unbound'],
    [{ customer }, 'issuer-unbound'],
  ] as const) {
    const report = await inspect(bindings(accounts));
    expect(report.resources.find((r) => r.id === query.id)).toMatchObject({
      state: 'not-inspected',
      reason,
    });
  }
  expect(calls).toHaveLength(4);
});
it('blocks orphaned lines and avoids a lookup for a confirmed absent holder', async () => {
  accountRows = [account(customer), account(admin)];
  expect(await resultFor()).toMatchObject({
    state: 'present',
    recommendation: 'blocked-dependency',
    blockedBy: ['asset:shopusd'],
  });
  accountRows = [account(issuer)];
  expect(await resultFor()).toMatchObject({
    state: 'not-inspected',
    reason: 'holder-absent',
    blockedBy: ['account:customer'],
  });
  expect(calls).toHaveLength(6);
});
it('does not join observations across ledgers or recommend action on a mixed snapshot', async () => {
  height = 21;
  expect(await resultFor()).toMatchObject({
    state: 'unknown',
    reason: 'ledger-mismatch',
    ledger: 21,
    observedState: 'present',
    recommendation: 'blocked-unknown',
  });
  height = 19;
  lines = [];
  expect(await resultFor()).toMatchObject({
    state: 'unknown',
    reason: 'ledger-mismatch',
    observedState: 'absent',
  });
});

it('rejects corrupted XDR, wrong identity, conflicting flags, impossible amounts and incomplete arrays', async () => {
  const row = line();
  for (const bad of [
    undefined,
    null,
    {},
    [row, row],
    [{ ...row, lastModifiedLedgerSeq: 21 }],
    [{ ...row, liveUntilLedgerSeq: 123 }],
    [{ ...row, xdr: '!' }],
    [{ ...row, xdr: row.xdr + ' ' }],
    [account(admin)],
    [{ ...row, xdr: account(admin).xdr }],
    ...[{ holder: admin }, { issuer: admin }, { code: 'shopusd' }].map((p) => [
      { ...row, xdr: line({ ...query, ...p }).xdr },
    ]),
    [
      line(
        query,
        1,
        1n,
        2n,
        xdr.TrustLineEntryExt.v1(
          new xdr.TrustLineEntryV1({
            liabilities: new xdr.Liabilities({ buying: 2n, selling: 0n }),
            ext: xdr.TrustLineEntryV1Ext.v0(),
          }),
        ),
      ),
    ],
    [line(query, 3)],
    [line(query, 8)],
    [line(query, 1, -1n)],
    [line(query, 1, 3n, 2n)],
  ]) {
    lines = bad;
    expect(await resultFor()).toMatchObject({
      state: 'unknown',
      reason: 'invalid-rpc-response',
    });
  }
});
it('rejects a duplicate in a multi-key batch without treating the missing key as absent', async () => {
  lines = [line(), line()];
  const rows = await reader.trustlines('testnet', [
    query,
    { ...query, id: 'other', issuer: admin },
  ]);
  expect([...rows.values()].map((r) => r.state)).toEqual([
    'unknown',
    'unknown',
  ]);
});
it('stops before ledger access on wrong network identity or unsupported network', async () => {
  network = 'unexpected';
  await expect(reader.trustlines('custom', [query])).rejects.toThrow();
  expect(
    (await reader.trustlines('testnet', [query])).get(query.id),
  ).toMatchObject({ state: 'unknown', reason: 'network-identity-mismatch' });
  expect(calls).toEqual(['getNetwork']);
  const r = await inspect();
  expect(r.resources.find((a) => a.id === 'account:issuer')).toMatchObject({
    reason: 'network-identity-mismatch',
  });
  expect(r.resources.find((a) => a.id === query.id)).toMatchObject({
    state: 'not-inspected',
    recommendation: 'blocked-dependency',
  });
  expect(calls).toEqual(['getNetwork', 'getNetwork']);
});
it('sanitizes timeout and transport failures and never infers absence', async () => {
  for (const reason of ['rpc-timeout', 'rpc-unavailable']) {
    vi.stubGlobal('fetch', async () => {
      throw reason === 'rpc-timeout'
        ? new DOMException('secret-body', 'TimeoutError')
        : new Error('secret-body');
    });
    expect((await reader.trustlines('testnet', [query])).get(query.id)).toEqual(
      { state: 'unknown', reason },
    );
  }
});
it('enforces the local 100-key boundary and handles a full batch independent of response order', async () => {
  const batch = Array.from({ length: 100 }, (_, i) => ({
    ...query,
    code: 'ASSET' + i,
    id: 'line-' + i,
  }));
  lines = batch
    .slice()
    .reverse()
    .map((q) => line(q));
  expect((await reader.trustlines('testnet', [])).size).toBe(0);
  await expect(reader.trustlines('testnet', [query, ...batch])).rejects.toThrow(
    /100/,
  );
  const rows = await reader.trustlines('testnet', batch);
  expect(rows.size).toBe(100);
  expect([...rows.values()].every((r) => r.state === 'present')).toBe(true);
  expect(calls).toEqual(['getNetwork', 'getLedgerEntries']);
});
it('renders stable CLI JSON and human details with sanitized failures and correct exit codes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sr004c-'));
  try {
    const path = join(dir, 'public.json');
    await writeFile(path, bindings());
    async function run(json = true) {
      let out = '',
        err = '';
      const code = await runCli(
        ['inspect', file, '--bindings', path, ...(json ? ['--json'] : [])],
        {
          out: (s) => {
            out += s;
          },
          err: (s) => {
            err += s;
          },
        },
        undefined,
        reader,
      );
      return { out, err, code };
    }
    const a = await run();
    expect(a).toEqual(await run());
    expect(a.code).toBe(0);
    expect(
      JSON.parse(a.out).resources.map((r: { id: string }) => r.id),
    ).toEqual(plan.steps.map((s) => s.id));
    expect(a.out).not.toContain(line().xdr);
    expect((await run(false)).out).toContain(
      'balance 9007199254740993 / limit 9223372036854775807',
    );
    height = 22;
    expect(await run()).toMatchObject({
      code: 2,
      err: expect.stringContaining('ledger-mismatch'),
    });
    lines = [{ ...line(), xdr: 'secret-body' }];
    const invalid = await run();
    expect(invalid.code).toBe(2);
    expect(invalid.out + invalid.err).not.toContain('secret-body');
    network = 'unexpected';
    expect((await run()).code).toBe(1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

it('rejects stale evidence for a reused logical ID and malformed amounts at the core boundary', async () => {
  const saved = (await reader.trustlines('testnet', [query])).get(query.id);
  if (saved?.state !== 'present') throw new Error('Expected fixture');
  for (const patch of [
    { issuer: admin },
    { holder: admin },
    { code: 'shopusd' },
    { balance: '1.5' },
    { limit: '9223372036854775808' },
  ]) {
    const report = await inspectPlan(plan, bindings(), {
      ...reader,
      trustlines: async () => new Map([[query.id, { ...saved, ...patch }]]),
    });
    expect(report.resources.find((r) => r.id === query.id)).toMatchObject({
      state: 'unknown',
      reason: 'invalid-rpc-response',
    });
  }
});
it('checks network identity again before the second batch and preserves verified accounts on failure', async () => {
  const mock = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, opts: RequestInit) => {
    if (calls.length === 2) network = 'different';
    return mock(url, opts);
  });
  const report = await inspect();
  expect(
    report.resources.find((r) => r.id === 'account:customer'),
  ).toMatchObject({ state: 'present', balanceStroops: '100' });
  expect(report.resources.find((r) => r.id === query.id)).toMatchObject({
    state: 'unknown',
    reason: 'network-identity-mismatch',
  });
  expect(calls).toEqual(['getNetwork', 'getLedgerEntries', 'getNetwork']);
});
