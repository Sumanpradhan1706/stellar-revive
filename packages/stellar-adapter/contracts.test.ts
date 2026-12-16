import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Networks, StrKey, xdr as x } from '@stellar/stellar-sdk';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { accountInspector as reader, TESTNET_RPC_URL } from './src/index.js';
import {
  inspectPlan,
  loadPlan,
  createPlan,
  parseBlueprint,
} from '../core/src/index.js';
import { runCli } from '../../apps/cli/src/cli.js';

const blueprint = 'examples/payment-demo/revive.yaml';
const plan = await loadPlan(blueprint);
const id = Buffer.alloc(32, 7);
const address = StrKey.encodeContract(id);
const admin = StrKey.encodeEd25519PublicKey(id);
const source = (
  contracts: object = { payment: address },
  accounts: object = {},
) =>
  JSON.stringify({
    version: 1,
    project: plan.project,
    network: 'testnet',
    accounts,
    contracts,
  });
const bytes = Buffer.from('0061736d01000000', 'hex');
const digest = createHash('sha256').update(bytes).digest();
const hash = digest.toString('hex');
const contract = (which = id) =>
  x.ScAddress.scAddressTypeContract(new x.ContractId(which));
const instanceKey = new x.LedgerKeyContractData({
  contract: contract(),
  durability: x.ContractDataDurability.persistent,
  key: x.ScVal.scvLedgerKeyContractInstance(),
});
const first = x.LedgerKey.contractData(instanceKey).toXdr('base64');
const second = x.LedgerKey.contractCode(
  new x.LedgerKeyContractCode({ hash: new x.Hash(digest) }),
).toXdr('base64');
function instance(which = id, sac = false) {
  const executable = sac
    ? x.ContractExecutable.contractExecutableStellarAsset()
    : x.ContractExecutable.contractExecutableWasm(new x.Hash(digest));
  const val = x.ScVal.scvContractInstance(
    new x.ScContractInstance({ executable, storage: null }),
  );
  const data = new x.ContractDataEntry({
    contract: contract(which),
    key: instanceKey.key,
    durability: instanceKey.durability,
    ext: x.ExtensionPoint.v0(),
    val,
  });
  return {
    key: first,
    xdr: x.LedgerEntryData.contractData(data).toXdr('base64'),
    lastModifiedLedgerSeq: 8,
    liveUntilLedgerSeq: 99,
  };
}
function code(embedded = digest, raw = bytes) {
  const data = new x.ContractCodeEntry({
    ext: x.ContractCodeEntryExt.v0(),
    hash: new x.Hash(embedded),
    code: raw,
  });
  return {
    key: second,
    xdr: x.LedgerEntryData.contractCode(data).toXdr('base64'),
    lastModifiedLedgerSeq: 5,
  };
}
let calls: string[];
let rows: unknown[][], heights: number[], passphrase: string;
beforeEach(() => {
  calls = [];
  rows = [[instance()], [code()]];
  heights = [12, 12];
  passphrase = Networks.TESTNET;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      const { id, method, params } = JSON.parse(String(options.body));
      calls.push(method);
      expect(url).toBe(TESTNET_RPC_URL);
      expect(options.redirect).toBe('error');
      expect(options.signal).toBeDefined();
      if (method === 'getLedgerEntries')
        expect(params.keys).toEqual([heights.length === 2 ? first : second]);
      const result =
        method === 'getNetwork'
          ? { passphrase, protocolVersion: 25 }
          : { entries: rows.shift(), latestLedger: heights.shift() };
      return Response.json({ jsonrpc: '2.0', id, result });
    }),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  expect(
    calls.every((m) => ['getLedgerEntries', 'getNetwork'].includes(m)),
  ).toBe(true);
});
const inspect = async (expected = hash) => {
  const report = await inspectPlan(
    plan,
    source(),
    reader,
    async () => expected,
  );
  expect(report.resources.map((r) => r.id)).toEqual(
    plan.steps.map((s) => s.id),
  );
  return report.resources.find((r) => r.id === 'contract:payment');
};
it('checks both keys, observes TTL independently and never infers initialization or readiness', async () => {
  expect(await inspect()).toMatchObject({
    state: 'present',
    reason: 'code-match',
    applicationState: 'unverified',
    deployerState: 'unknown',
    blockedBy: ['account:admin'],
    recommendation: 'blocked-dependency',
    evidence: {
      address,
      instance: { ledger: 12, modified: 8, liveUntilLedgerSeq: 99, hash },
      code: { ledger: 12, modified: 5, liveUntilLedgerSeq: null, hash },
    },
  });
  expect(calls).toEqual([
    'getNetwork',
    'getLedgerEntries',
    'getNetwork',
    'getLedgerEntries',
  ]);
});
it('distinguishes local code mismatch from missing local evidence', async () => {
  expect(await inspect('0'.repeat(64))).toMatchObject({
    reason: 'code-different',
    state: 'present',
  });
  rows = [[instance()], [code()]];
  heights = [12, 12];
  const report = await inspectPlan(plan, source(), reader, async () => {
    throw new Error('private-path');
  });
  expect(report.resources).toContainEqual(
    expect.objectContaining({
      reason: 'artifact-unavailable',
      expectedHash: null,
    }),
  );
  expect(JSON.stringify(report)).not.toContain('private-path');
});
it('preserves account-only inspection and does no RPC for unbound resources', async () => {
  const report = await inspectPlan(plan, source({}), reader);
  expect(report.resources).toContainEqual(
    expect.objectContaining({
      reason: 'contract-unbound',
      state: 'not-inspected',
    }),
  );
  expect(calls).toEqual([]);
});
it('rejects malformed addresses, account substitution, unknown names, extra fields and duplicate properties before RPC', async () => {
  for (const bad of [
    source({ payment: admin }),
    source({ payment: address.slice(1) }),
    source({ other: address }),
    source({ payment: { secret: 'unsafe' } }),
    source().replace('"payment":', '"payment":null,"payment":'),
    source().replace('"contracts":', '"secret":true,"contracts":'),
  ])
    await expect(inspectPlan(plan, bad, reader)).rejects.toThrow();
  const multi = createPlan(
    parseBlueprint(
      JSON.stringify({
        version: 1,
        project: plan.project,
        network: 'testnet',
        accounts: [{ name: 'admin' }],
        contracts: ['payment', 'second'].map((name) => ({
          name,
          wasm: 'p.wasm',
          deployer: 'admin',
        })),
      }),
    ),
  );
  await expect(
    inspectPlan(multi, source({ payment: address, second: address }), reader),
  ).rejects.toThrow(/duplicate/);
  expect(calls).toEqual([]);
});
it('reports only active absence and makes no code request for a missing instance', async () => {
  rows = [[]];
  expect(await inspect()).toMatchObject({
    state: 'absent',
    reason: 'no-active-instance',
    archiveHistory: 'unknown',
  });
  expect(calls).toHaveLength(2);
});
it('keeps instance existence distinct from unavailable active code', async () => {
  rows[1] = [];
  expect(await inspect()).toMatchObject({
    state: 'present',
    reason: 'no-active-code',
    archiveHistory: 'unknown',
  });
});
it('recognizes a Stellar Asset Contract without querying a WASM key', async () => {
  rows = [[instance(id, true)]];
  expect(await inspect()).toMatchObject({
    reason: 'unsupported-executable',
    evidence: { executable: 'contractExecutableStellarAsset' },
  });
  expect(calls).toHaveLength(2);
});
it('rejects wrong instance identity, invalid lifetimes, bad XDR, duplicate rows and wrong ledger keys', async () => {
  const good = instance();
  for (const bad of [
    [instance(Buffer.alloc(32, 9))],
    [{ ...good, liveUntilLedgerSeq: 11 }],
    [{ ...good, lastModifiedLedgerSeq: 13 }],
    [{ ...good, xdr: 'invalid' }],
    [{ ...good, xdr: good.xdr + ' ' }],
    [good, good],
    [code()],
  ]) {
    rows = [bad];
    heights = [12, 12];
    expect(await inspect()).toMatchObject({
      state: 'unknown',
      reason: 'invalid-rpc-response',
    });
  }
});
it('rejects a substituted code hash or byte sequence and preserves partial instance evidence', async () => {
  for (const bad of [
    code(Buffer.alloc(32)),
    code(digest, Buffer.of(0)),
    { ...code(), key: first },
  ]) {
    rows = [[instance()], [bad]];
    heights = [12, 12];
    expect(await inspect()).toMatchObject({
      state: 'unknown',
      reason: 'invalid-rpc-response',
      evidence: { instance: { hash } },
    });
  }
});
it('refuses to combine instance and code across a ledger boundary', async () => {
  heights = [12, 13];
  expect(await inspect()).toMatchObject({
    state: 'unknown',
    reason: 'ledger-mismatch',
    evidence: { instance: { ledger: 12 }, code: { ledger: 13 } },
  });
});
it('detects a deployer observed at another height even if the code agrees', async () => {
  const adapter = {
    ...reader,
    lookup: async () =>
      new Map([
        [admin, { state: 'present', ledger: 11, balanceStroops: '1' } as const],
      ]),
  };
  const report = await inspectPlan(
    plan,
    source(undefined, { admin }),
    adapter,
    async () => hash,
  );
  expect(report.resources).toContainEqual(
    expect.objectContaining({
      reason: 'ledger-mismatch',
      deployerState: 'present',
    }),
  );
});
it('rejects wrong network before the first ledger call', async () => {
  passphrase = 'other';
  expect(await inspect()).toMatchObject({
    state: 'unknown',
    reason: 'network-identity-mismatch',
  });
  expect(calls).toEqual(['getNetwork']);
});
it('sanitizes timeouts and enforces streamed response size', async () => {
  vi.mocked(fetch).mockRejectedValueOnce(
    new DOMException('secret', 'TimeoutError'),
  );
  expect(await inspect()).toMatchObject({ reason: 'rpc-timeout' });
  rows = [[{ ...instance(), xdr: 'x'.repeat(512 * 1024) }]];
  const result = await inspect();
  expect(result).toMatchObject({
    state: 'unknown',
    reason: 'invalid-rpc-response',
  });
  expect(JSON.stringify(result).length).toBeLessThan(1000);
});
it('integrates bound inspections into CLI JSON and human output with incomplete status', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sr-bind-'));
  try {
    const file = join(dir, 'bindings.json');
    await writeFile(file, source());
    let out = '';
    const run = (options: string[]) =>
      runCli(
        ['inspect', blueprint, '--bindings', file, ...options],
        { out: (s) => (out += s), err: () => {} },
        undefined,
        reader,
      );
    rows = [[]];
    expect(await run(['--json'])).toBe(0);
    expect(JSON.parse(out).resources).toContainEqual(
      expect.objectContaining({ reason: 'no-active-instance' }),
    );
    out = '';
    passphrase = 'other';
    expect(await run([])).toBe(1);
    expect(out).toContain('network-identity-mismatch');
    vi.mocked(fetch).mockRejectedValueOnce(new Error('private'));
    expect(await run([])).toBe(2);
    expect(out).not.toContain('private');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
it('bounds a stalled transport and skips all reads after cancellation', async () => {
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(() => {}));
  const controller = new AbortController();
  const result = reader.contract('testnet', address, controller.signal);
  controller.abort();
  expect(await result).toMatchObject({
    kind: 'unknown',
    reason: 'rpc-timeout',
  });
  expect(
    await reader.contract('testnet', address, controller.signal),
  ).toMatchObject({ kind: 'unknown', reason: 'rpc-timeout' });
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('stops at a second network mismatch and retains the verified instance only', async () => {
  const original = vi.mocked(fetch).getMockImplementation()!;
  vi.mocked(fetch).mockImplementation(async (url, options) => {
    if (calls.length === 2) passphrase = 'different';
    return original(url, options);
  });
  expect(await inspect()).toMatchObject({
    state: 'unknown',
    reason: 'network-identity-mismatch',
    evidence: { instance: { hash } },
  });
  expect(calls).toEqual(['getNetwork', 'getLedgerEntries', 'getNetwork']);
});

it('checks returned contract identity and refuses to infer readiness from a matching hash', async () => {
  const adapter = {
    ...reader,
    lookup: async () =>
      new Map([
        [admin, { state: 'present', ledger: 12, balanceStroops: '1' } as const],
      ]),
  };
  const read = () =>
    inspectPlan(plan, source(undefined, { admin }), adapter, async () => hash);
  expect((await read()).resources).toContainEqual(
    expect.objectContaining({
      reason: 'code-match',
      recommendation: 'verify-application-state',
      blockedBy: [],
    }),
  );
  const other = StrKey.encodeContract(Buffer.alloc(32, 4));
  const malformed = await inspectPlan(plan, source(), {
    ...reader,
    contract: async () => ({
      address: other,
      kind: 'missing-instance',
      ledger: 12,
    }),
  });
  expect(malformed.resources).toContainEqual(
    expect.objectContaining({
      state: 'unknown',
      reason: 'invalid-rpc-response',
    }),
  );
});
