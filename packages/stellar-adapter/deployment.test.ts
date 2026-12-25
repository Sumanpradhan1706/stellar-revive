import { freezeOptionB } from './option-b.js';
import { bridge, readHost, type Sample } from './host-evidence.js';
import * as policy from '../deployment-policy.mjs';
import { request } from './src/accounts.js';

import {
  mkdtemp,
  realpath,
  writeFile,
  readFile,
  rm,
  mkdir,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Address,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  xdr as x,
} from '@stellar/stellar-sdk';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  deploymentAddress,
  verifyDeployment,
  simulateDeployment,
  observeDeployment,
  validClassicAddress,
} from './src/index.js';
import {
  deploymentText,
  artifactDigest,
  deploymentPlan,
  deploymentSource,
  loadPlan,
  type DeploymentIntent,
} from '../core/src/index.js';
import {
  draft as deploymentDraft,
  assembleDeployment,
} from './src/deployment.js';
import { runCli } from '../../apps/cli/src/cli.js';

import {
  fixture,
  source,
  salt,
  address,
  sha,
  moduleBytes,
  intent,
  evidence,
  bindings,
  encode,
  scenario,
  mockRpc,
  methods,
} from './deployment-fixtures.js';
const plan = await loadPlan('examples/payment-demo/revive.yaml');
let root: string, blueprint: string;

beforeEach(async () => {
  vi.spyOn(Date, 'now').mockReturnValue(1000000);
  // Only the synthetic module hash is translated in Vitest. Constructor checks
  // and all local/ledger byte comparisons still run on the supplied fixture.
  const original = policy.checkPaymentIntent;
  vi.spyOn(policy, 'checkPaymentIntent').mockImplementation((i) =>
    original(
      i.wasmHash === intent.wasmHash
        ? { ...i, wasmHash: policy.paymentDigest }
        : i,
    ),
  );
  root = await realpath(await mkdtemp(join(tmpdir(), 'sr006-')));
  blueprint = join(root, 'revive.yaml');
  await writeFile(
    blueprint,
    await readFile('examples/payment-demo/revive.yaml'),
  );
  await mkdir(join(root, 'contracts'));
  await writeFile(join(root, 'contracts/payment.wasm'), moduleBytes);
  methods.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(() => {
      throw Error('No network');
    }),
  );
});
afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
  expect(
    methods.every((m) =>
      [
        'getNetwork',
        'getLedgerEntries',
        'getLatestLedger',
        'simulateTransaction',
      ].includes(m),
    ),
  ).toBe(true);
});
function resolve(changes: object = {}) {
  return deploymentPlan(
    blueprint,
    plan,
    bindings,
    JSON.stringify({ ...intent, ...changes }),
    validClassicAddress,
    deploymentAddress,
  );
}
it('resolves exact bytes, permits planning without a pin and separates salts and sources', async () => {
  expect((await resolve()).bytes).toEqual(moduleBytes);
  expect((await resolve({ expectedAddress: undefined })).pinned).toBe(false);
  expect(deploymentAddress(source, '10'.repeat(32))).not.toBe(address);
  expect(
    deploymentAddress(
      Keypair.fromRawEd25519Seed(Buffer.alloc(32, 10)).publicKey(),
      salt,
    ),
  ).not.toBe(address);
});
it.each([
  { network: 'other' },
  { admin: address },
  { deployer: 'issuer' },
  { source: address },
  { salt: 'ab' },
  { salt: 'GG'.repeat(32) },
  { amount: '0' },
  { amount: '1.1' },
  { amount: '01' },
  { amount: 1 },
  { amount: String(1n << 127n) },
  { wasmHash: salt },
  { expectedAddress: source },
  { validitySeconds: '301' },
  { maxFeeStroops: '500' },
  { extra: true },
  { project: 'other' },
])('rejects conflicting deployment input %j', async (change) => {
  await expect(resolve(change)).rejects.toThrow();
});
it('rejects duplicate intent fields and substituted artifacts', async () => {
  await expect(
    deploymentPlan(
      blueprint,
      plan,
      bindings,
      JSON.stringify(intent).replace('{', '{"amount":"2",'),
      validClassicAddress,
      deploymentAddress,
    ),
  ).rejects.toThrow();
  await writeFile(join(root, 'contracts/payment.wasm'), Buffer.alloc(12));
  await expect(resolve()).rejects.toThrow();
});
it.each([
  { balanceStroops: '10000599' },
  { sequence: '9223372036854775807' },
  { medium: 2 },
  { extraSigners: 1 },
  { closeTime: 969 },
  { closeTime: 1001 },
  { address: 'wrong' },
  { sponsorship: true },
])('rejects unsupported source %j', (patch) => {
  expect(deploymentSource(intent, evidence, 1000).sequence).toBe(
    evidence.sequence,
  );
  expect(() =>
    deploymentSource(intent, { ...evidence, ...patch }, 1000),
  ).toThrow();
});

it.each(['upload', 'create'] as const)(
  'assembles and verifies exact %s body with a synthetic external signature',
  (kind) => {
    const { input, response } = scenario(kind);
    const record = {
      ...input,
      ...assembleDeployment(input, moduleBytes, response),
    };
    const tx = TransactionBuilder.fromXDR(record.unsignedXdr, Networks.TESTNET);
    expect(tx.fee).toBe('600');
    expect(tx.toEnvelope().type).toBe('envelopeTypeTx');
    tx.sign(fixture);
    expect(() =>
      verifyDeployment(record, moduleBytes, tx.toXDR()),
    ).not.toThrow();
    const other = TransactionBuilder.fromXDR(
      record.unsignedXdr,
      'other network',
    );
    other.sign(fixture);
    expect(() =>
      verifyDeployment(record, moduleBytes, other.toXDR()),
    ).toThrow();
    for (const changed of [
      { hash: salt },
      { source: { ...evidence, sequence: '1' } },
      { maxTime: 1061 },
      { unsignedXdr: tx.toXDR() },
      { intent: { ...input.intent, wasmHash: salt } },
    ]) {
      expect(() =>
        verifyDeployment({ ...record, ...changed }, moduleBytes, tx.toXDR()),
      ).toThrow();
    }
    tx.sign(fixture);
    expect(() => verifyDeployment(record, moduleBytes, tx.toXDR())).toThrow();
  },
);
it('rejects substituted creation arguments and unexpected nested authorizations', () => {
  const { input, response, result, auth, child } = scenario('create');
  const record = {
    ...input,
    ...assembleDeployment(input, moduleBytes, response),
  };
  const tx = TransactionBuilder.fromXDR(record.unsignedXdr, Networks.TESTNET);
  tx.sign(fixture);
  expect(() =>
    verifyDeployment(
      { ...record, intent: { ...intent, amount: '2' } },
      moduleBytes,
      tx.toXDR(),
    ),
  ).toThrow();
  for (const entries of [
    [],
    [auth([])],
    [
      auth(
        [child],
        x.SorobanCredentials.sorobanCredentialsAddress(
          new x.SorobanAddressCredentials({
            address: new Address(source).toScAddress(),
            nonce: 1n,
            signatureExpirationLedger: 101,
            signature: x.ScVal.scvVoid(),
          }),
        ),
      ),
    ],
    [auth([child, child])],
    [auth(), auth()],
    ['AAAA'],
  ]) {
    expect(() =>
      assembleDeployment(input, moduleBytes, {
        ...response,
        results: [{ ...result, auth: entries }],
      }),
    ).toThrow();
  }
});
it('requires active code for creation, absence for upload and a vacant instance', () => {
  for (const kind of ['upload', 'create'] as const) {
    const { input, response } = scenario(kind);
    for (const patch of [
      { ledger: 99 },
      { code: kind === 'upload' ? ('active' as const) : ('missing' as const) },
    ]) {
      expect(() =>
        assembleDeployment(
          { ...input, observation: { ...input.observation, ...patch } },
          moduleBytes,
          response,
        ),
      ).toThrow();
    }
  }
});
it('rejects restore, ledger drift, malformed results, fee, resource and footprint substitutions', () => {
  const { input, response, result, data, instance } = scenario();
  for (const patch of [
    { error: '' },
    { restorePreamble: {} },
    { latestLedger: 101 },
    { results: [] },
    { results: [result, result] },
    { results: [{ ...result, auth: ['AAAA'] }] },
    { results: [{ xdr: 'AAAA' }] },
    { minResourceFee: '0500' },
    { transactionData: 'AAAA' },
    { transactionData: data({}, 501n), minResourceFee: '501' },
    { transactionData: data({ instructions: 10000001 }) },
    { transactionData: data({ diskReadBytes: 50001 }) },
    { transactionData: data({ writeBytes: 50001 }) },
    {
      transactionData: data({
        footprint: new x.LedgerFootprint({
          readOnly: [],
          readWrite: [instance],
        }),
      }),
    },
    { stateChanges: [{}] },
    { events: ['bad'] },
  ]) {
    expect(() =>
      assembleDeployment(input, moduleBytes, { ...response, ...patch }),
    ).toThrow();
  }
});

it.each(['', 'active', 'occupied'])(
  'observes source and distinguishes active code from instance %s',
  async (mode) => {
    mockRpc(moduleBytes, mode);
    const report = await observeDeployment(intent, AbortSignal.timeout(2000));
    expect(report.observation).toEqual({
      protocol: 27,
      ledger: 100,
      code: mode ? 'active' : 'missing',
      instance: mode === 'occupied' ? 'occupied' : 'missing',
    });
    expect(report.source).toEqual(evidence);
  },
);
it.each(['wrong', 'ttl', 'network'])(
  'blocks mismatched bytes, short TTL or wrong network %s',
  async (mode) => {
    mockRpc(moduleBytes, mode);
    await expect(
      observeDeployment(intent, AbortSignal.timeout(2000)),
    ).rejects.toThrow();
  },
);
function anchored(anchor: ReturnType<typeof mockRpc>, protocol = 27) {
  const { input } = scenario();
  return {
    ...input,
    version: 'sr006-prepared-3',
    observation: { ...input.observation, protocol, anchor },
  };
}
it('bounds a stalled simulation even when the transport ignores cancellation', async () => {
  const anchor = mockRpc(moduleBytes, 'stall');
  await expect(
    simulateDeployment(anchored(anchor), moduleBytes, AbortSignal.timeout(100)),
  ).rejects.toThrow();
  expect(methods).toEqual(['getNetwork', 'simulateTransaction']);
});
it.each(['restore', 'network', ''])(
  'validates simulation over a read-only transport %s',
  async (change) => {
    const anchor = mockRpc(moduleBytes, change);
    const result = simulateDeployment(
      anchored(anchor),
      moduleBytes,
      AbortSignal.timeout(2000),
    );
    if (change) await expect(result).rejects.toThrow();
    else expect((await result).hash).toHaveLength(64);
    expect(methods).toEqual(
      change === 'network'
        ? ['getNetwork']
        : change
          ? ['getNetwork', 'simulateTransaction']
          : [
              'getNetwork',
              'simulateTransaction',
              'simulateTransaction',
              'simulateTransaction',
              'getNetwork',
              'getLedgerEntries',
              'getLatestLedger',
              'getNetwork',
              'getLedgerEntries',
            ],
    );
  },
);
it('rejects a substituted or additional operation with a valid fixture signature', () => {
  const { input, response } = scenario();
  const record = {
    ...input,
    ...assembleDeployment(input, moduleBytes, response),
  };
  const unsigned = x.TransactionEnvelope.fromXdr(record.unsignedXdr, 'base64');
  if (unsigned.type !== 'envelopeTypeTx') throw Error();
  const tx = unsigned.v1.tx;
  const other = Operation.uploadContractWasm({ wasm: Buffer.alloc(10) });
  for (const operations of [
    [other],
    [...tx.operations, other],
    [Operation.restoreFootprint({})],
  ]) {
    const altered = new x.Transaction({ ...tx, operations });
    const envelope = x.TransactionEnvelope.envelopeTypeTx(
      new x.TransactionV1Envelope({ tx: altered, signatures: [] }),
    );
    const signed = TransactionBuilder.fromXDR(
      encode(envelope),
      Networks.TESTNET,
    );
    signed.sign(fixture);
    expect(() =>
      verifyDeployment(record, moduleBytes, signed.toXDR()),
    ).toThrow();
  }
});

const built = '../../apps/cli/dist/cli.js';
async function cli(name: string, ...extra: string[]) {
  let out = '',
    err = '';
  const entry: typeof runCli =
    process.env.SR_VERIFY_DEPLOYMENT === '1'
      ? (await import(built)).runCli
      : runCli;
  const status = await entry(
    [
      name + '-deployment',
      blueprint,
      '--bindings',
      join(root, 'bindings.json'),
      '--intent',
      join(root, 'intent.json'),
      '--json',
      ...extra,
    ],
    { out: (s) => (out += s), err: (s) => (err += s) },
  );
  return { status, out, err, entry };
}
it('rejects duplicate flags, unknown arguments and execution switches without echoing input', async () => {
  for (const args of [
    ['--intent=secret'],
    ['--json'],
    ['--execute'],
    ['--signed', 'secret'],
  ]) {
    const result = await cli('plan', ...args);
    expect(result.status).toBe(1);
    expect(result.err).not.toContain('secret');
  }
  expect(fetch).not.toHaveBeenCalled();
});

it.each(['upload', 'create'] as const)(
  'checks supplied %s simulation state changes against the requested write',
  (operation) => {
    const { input, response, code, instance } = scenario(operation);
    const hash = new x.Hash(sha(moduleBytes));
    const storage = [
      new x.ScMapEntry({
        key: x.ScVal.scvVec([x.ScVal.scvSymbol('Admin')]),
        val: new Address(source).toScVal(),
      }),
      new x.ScMapEntry({
        key: x.ScVal.scvVec([x.ScVal.scvSymbol('Amount')]),
        val: nativeToScVal(BigInt(intent.amount), { type: 'i128' }),
      }),
      new x.ScMapEntry({
        key: x.ScVal.scvVec([x.ScVal.scvSymbol('Count')]),
        val: x.ScVal.scvU64(0n),
      }),
    ];
    const makeChange = (changed: boolean) => {
      const val = x.ScVal.scvContractInstance(
        new x.ScContractInstance({
          executable: x.ContractExecutable.contractExecutableWasm(hash),
          storage: changed ? [] : storage,
        }),
      );
      const data =
        operation === 'create'
          ? x.LedgerEntryData.contractData(
              new x.ContractDataEntry({
                ...instance.value,
                ext: x.ExtensionPoint.v0(),
                val,
              }),
            )
          : x.LedgerEntryData.contractCode(
              new x.ContractCodeEntry({
                ext: x.ContractCodeEntryExt.v0(),
                hash,
                code: changed ? Buffer.alloc(3) : moduleBytes,
              }),
            );
      return {
        type: 'created',
        key: encode(operation === 'create' ? instance : code),
        before: null,
        after: encode(
          new x.LedgerEntry({
            data,
            lastModifiedLedgerSeq: 100,
            ext: x.LedgerEntryExt.v0(),
          }),
        ),
      };
    };
    expect(() =>
      assembleDeployment(input, moduleBytes, {
        ...response,
        stateChanges: [makeChange(false)],
      }),
    ).not.toThrow();
    expect(() =>
      assembleDeployment(input, moduleBytes, {
        ...response,
        stateChanges: [makeChange(true)],
      }),
    ).toThrow();
  },
);

it.each([
  'sendTransaction',
  'requestAirdrop',
  'constructor',
  '__proto__',
  'getNetwork ',
  ['getNetwork'],
  { toString: () => 'simulateTransaction' },
])('rejects non-read methods before transport %j', async (method) => {
  await expect(request(method as 'getNetwork')).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});
it('rejects a self-consistent unreviewed module at every production boundary', async () => {
  vi.restoreAllMocks();
  const { input, response } = scenario();
  await expect(resolve()).rejects.toThrow();
  await expect(
    observeDeployment(intent, AbortSignal.timeout(1000)),
  ).rejects.toThrow();
  await expect(
    simulateDeployment(input, moduleBytes, AbortSignal.timeout(1000)),
  ).rejects.toThrow();
  expect(() => assembleDeployment(input, moduleBytes, response)).toThrow();
  expect(() =>
    verifyDeployment(
      {
        ...input,
        transactionData: response.transactionData,
        unsignedXdr: '',
        hash: salt,
      },
      moduleBytes,
      '',
    ),
  ).toThrow(/Unsupported payment/);
  expect(fetch).not.toHaveBeenCalled();
});
it('enforces constructor restrictions without a CLI caller', async () => {
  vi.restoreAllMocks();
  for (const patch of [
    { amount: '0' },
    { amount: String(1n << 127n) },
    { admin: address },
    { contract: 'other' },
    { version: 'unknown' },
  ]) {
    await expect(
      observeDeployment(
        {
          ...intent,
          wasmHash: policy.paymentDigest,
          ...patch,
        } as DeploymentIntent,
        AbortSignal.timeout(1000),
      ),
    ).rejects.toThrow(/Unsupported payment/);
  }
  expect(fetch).not.toHaveBeenCalled();
});
it.each([27, 30])(
  'binds supported protocol %i from header through simulation',
  async (protocol) => {
    const anchor = mockRpc(moduleBytes, '', 1000, protocol);
    const { observation } = await observeDeployment(
      intent,
      AbortSignal.timeout(2000),
    );
    expect(observation.protocol).toBe(protocol);
    const assembled = await simulateDeployment(
      anchored(anchor, protocol),
      moduleBytes,
      AbortSignal.timeout(2000),
    );
    expect(assembled.hash).toHaveLength(64);
  },
);
it.each([26, 28, 29, 31])('blocks unreviewed protocol %i', async (protocol) => {
  mockRpc(moduleBytes, '', 1000, protocol);
  await expect(
    observeDeployment(intent, AbortSignal.timeout(2000)),
  ).rejects.toThrow();
  expect(methods).not.toContain('simulateTransaction');
  const { input, response } = scenario();
  expect(() =>
    assembleDeployment(
      { ...input, observation: { ...input.observation, protocol } },
      moduleBytes,
      response,
    ),
  ).toThrow();
});
it.each(['header-conflict', 'code-conflict', 'unknown-representation'])(
  'rejects conflicting or malformed protocol evidence %s',
  async (mode) => {
    mockRpc(moduleBytes, mode, 1000, 30);
    await expect(
      observeDeployment(intent, AbortSignal.timeout(2000)),
    ).rejects.toThrow();
  },
);
it('rejects even another reviewed protocol before simulation', async () => {
  const anchor = mockRpc(moduleBytes, '', 1000, 30);
  await expect(
    simulateDeployment(
      anchored(anchor),
      moduleBytes,
      AbortSignal.timeout(2000),
    ),
  ).rejects.toThrow();
  expect(methods).toEqual(['getNetwork']);
});
it.each(['v0', 'v1', 'v2', 'v3'])(
  'establishes zero sponsorship via canonical %s without extXdr',
  async (mode) => {
    mockRpc(moduleBytes, mode, 1000, 30);
    expect(
      (await observeDeployment(intent, AbortSignal.timeout(2000))).source,
    ).toEqual(evidence);
  },
);
it.each([
  'sponsored',
  'sponsoring',
  'signer',
  'signer-null',
  'outer-sponsor',
  'counter-conflict',
  'invalid-ext',
  'bad-account',
  'malformed-v2',
  'future-v3',
])('rejects ambiguous or encumbered account %s', async (mode) => {
  mockRpc(moduleBytes, mode, 1000, 30);
  await expect(
    observeDeployment(intent, AbortSignal.timeout(2000)),
  ).rejects.toThrow();
  expect(methods).not.toContain('simulateTransaction');
});
it('rejects protocol 30 header millisecond conflicts despite a matching header digest', async () => {
  mockRpc(moduleBytes, 'wrong-ms', 1000, 30);
  await expect(
    observeDeployment(intent, AbortSignal.timeout(2000)),
  ).rejects.toThrow();
});
it('requires canonical successful diagnostics and rejects application events from this constructor', () => {
  const { input, response } = scenario('create');
  function event(success: boolean, type = x.ContractEventType.diagnostic) {
    return encode(
      new x.DiagnosticEvent({
        inSuccessfulContractCall: success,
        event: new x.ContractEvent({
          ext: x.ExtensionPoint.v0(),
          contractId: null,
          type,
          body: x.ContractEventBody.v0(
            new x.ContractEventV0({
              topics: [x.ScVal.scvSymbol('fn_call')],
              data: x.ScVal.scvVoid(),
            }),
          ),
        }),
      }),
    );
  }
  expect(() =>
    assembleDeployment(input, moduleBytes, {
      ...response,
      events: [event(true)],
    }),
  ).not.toThrow();
  for (const item of [
    event(false),
    event(true, x.ContractEventType.contract),
    event(true) + ' ',
  ]) {
    expect(() =>
      assembleDeployment(input, moduleBytes, { ...response, events: [item] }),
    ).toThrow();
  }
});
it.each(['upload', 'create'] as const)(
  'keeps controlled %s evidence intact through the host bridge',
  (operation) => {
    const { code, instance, response, result, data } = scenario(operation);
    const change = (key: string, readOnly: boolean) => ({
      key,
      readOnly,
      old: readOnly ? 100099 : 0,
      new: 100099,
      keyHash: sha(Buffer.from(key, 'base64')).toString('base64'),
      after: readOnly ? null : 'opaque-write',
    });
    const sample: Sample = {
      ledger: 100,
      function: 'opaque-input',
      result: result.xdr,
      auth: result.auth,
      events: [],
      diagnostics: ['opaque-event'],
      changes:
        operation === 'upload'
          ? [change(encode(code), false)]
          : [change(encode(code), true), change(encode(instance), false)],
      restored: [],
      transactionData: response.transactionData,
      fee: '500',
      instructions: 100,
      memory: 123,
    };
    const reply = bridge(sample);
    expect(reply).toEqual({
      ...response,
      events: sample.diagnostics,
      stateChanges: [
        {
          type: 'created',
          key: encode(operation === 'upload' ? code : instance),
          before: null,
          after: 'opaque-write',
        },
      ],
    });
    const changed = data({ instructions: 101 });
    expect(
      bridge({ ...sample, instructions: 101, transactionData: changed })
        .transactionData,
    ).toBe(changed);
    expect(bridge({ ...sample, auth: ['extra'] }).results[0]?.auth).toEqual([
      'extra',
    ]);
    for (const patch of [
      { events: ['event'] },
      { restored: [0] },
      { instructions: 99 },
      { fee: '501' },
      { changes: [] },
      { changes: sample.changes.concat(sample.changes) },
      { changes: sample.changes.map((c) => ({ ...c, new: 0 })) },
      { unknown: true },
    ]) {
      expect(() => bridge({ ...sample, ...patch })).toThrow();
    }
  },
);
for (const mode of ['wasm', 'production', 'experimental']) {
  const hostMode = mode !== 'wasm';
  const experimental = mode === 'experimental';
  const replay = hostMode && process.env.SR_R2_REPLAY === '1';
  if (experimental && !replay && process.env.SR_OPTION_B !== '1') continue;
  if (
    (hostMode
      ? replay
        ? '1'
        : process.env.SR_HOST_EVIDENCE
      : process.env.SR_VERIFY_DEPLOYMENT) !== '1'
  )
    continue;
  const historical = hostMode && process.env.SR_R1_REPLAY === '1';
  it.each([
    ['upload', 27],
    ['create', 27],
    ['upload', 30],
    ['create', 30],
  ] as const)(
    experimental
      ? 'option B %s CLI protocol %i'
      : replay
        ? 'R2 rejection %s CLI protocol %i'
        : hostMode
          ? historical
            ? 'R1 rejection %s CLI protocol %i'
            : 'host evidence %s CLI protocol %i'
          : 'verified SR-005 payment WASM through the controlled %s CLI protocol %i',
    async (operation, protocol) => {
      vi.restoreAllMocks();
      const host = hostMode ? await readHost(protocol, operation) : undefined;
      const bytes = await readFile(
        '.tmp/SR-005-R1-8a16f78/extracted/payment.wasm',
      );
      expect(bytes).toHaveLength(4336);
      const wasmHash = sha(bytes).toString('hex');
      expect(wasmHash).toBe(
        'a36e8f4899c1259cf994e77bc9cd814db2a6718b487b195f8f477f39a78a625b',
      );
      await writeFile(join(root, 'contracts/payment.wasm'), bytes);
      await writeFile(
        join(root, 'intent.json'),
        JSON.stringify({
          ...intent,
          wasmHash,
          ...(host
            ? {
                maxFeeStroops: '1000100',
                maxResourceFee: '1000000',
                maxInstructions: '100000000',
              }
            : {}),
        }),
      );
      await writeFile(join(root, 'bindings.json'), bindings);
      const first = await cli('plan');
      expect(first.status).toBe(0);
      if (hostMode && !historical && !replay) {
        expect(first.entry).toBe((await import(built)).runCli);
        expect(first.entry).not.toBe(runCli);
        process.stdout.write(
          `CLI wrapper=apps/cli/dist/cli.js protocol=${protocol} operation=${operation} group=${mode}\n`,
        );
      }
      expect(first).toEqual(await cli('plan'));
      expect(fetch).not.toHaveBeenCalled();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1000000);
      mockRpc(
        bytes,
        operation === 'create' ? 'active' : '',
        1000,
        protocol,
        false,
        host?.record,
        host && !experimental && !historical && !replay
          ? [host.enforce, host.observation('repeatEnforce')]
          : undefined,
      );
      const cwd = process.cwd();
      const prepared = '.stellar-transactions/test.prepared.json',
        signed = '.stellar-transactions/test.signed.xdr';
      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init', '-q', root]);
      await writeFile(
        join(root, '.gitignore'),
        '.stellar-transactions/\n.revive/\n',
      );
      try {
        process.chdir(root);
        expect((await cli('inspect')).status).toBe(0);
        const prepare = () =>
          cli('prepare', '--operation', operation, '--out', prepared);
        const prototype = async () => {
          if (!host) throw Error('Missing evidence');
          const verified = await deploymentPlan(
            blueprint,
            await loadPlan(blueprint),
            bindings,
            await readFile('intent.json', 'utf8'),
            validClassicAddress,
            deploymentAddress,
          );
          expect(verified.pinned).toBe(true);
          expect(verified.bytes).toEqual(bytes);
          const signal = new AbortController().signal;
          const snapshot = await observeDeployment(verified.intent, signal);
          expect(snapshot.observation).toMatchObject({
            instance: 'missing',
            code: operation === 'upload' ? 'missing' : 'active',
            protocol,
          });
          const minTime = Math.floor(Date.now() / 1000);
          const draft = {
            version: 'sr006-prepared-2',
            operation,
            intent: verified.intent,
            source: deploymentSource(verified.intent, snapshot.source, minTime),
            observation: {
              ...snapshot.observation,
              instance: 'missing',
              anchor: snapshot.anchor,
            },
            minTime,
            maxTime: minTime + Number(verified.intent.validitySeconds),
          } as const;
          const first = assembleDeployment(
            draft,
            bytes,
            await request(
              'simulateTransaction',
              deploymentDraft(draft, bytes).tx.toXDR(),
              signal,
            ),
          );
          expect(first).toEqual(
            assembleDeployment(draft, bytes, host.record.reply),
          );
          if (!experimental && (historical || replay)) {
            const text = deploymentText({ ...draft, ...first });
            await mkdir('.stellar-transactions', { recursive: true });
            await writeFile(prepared, text, { flag: 'wx', mode: 0o600 });
            return { digest: artifactDigest(text), hash: first.hash };
          }
          const phases: string[] = [];
          const final = await freezeOptionB(
            draft,
            bytes,
            host.record.reply,
            async (phase, tx, authMode) => {
              phases.push(phase);
              if (phase === 'candidate') expect(tx).toEqual(first);
              const sample =
                phase === 'candidate'
                  ? host.enforce
                  : host.observation('repeatEnforce');
              mockRpc(
                bytes,
                operation === 'create' ? 'active' : '',
                1000,
                protocol,
                true,
                { ...sample, prepared: tx.unsignedXdr },
              );
              expect(await observeDeployment(verified.intent, signal)).toEqual(
                snapshot,
              );
              return request(
                'simulateTransaction',
                tx.unsignedXdr,
                signal,
                authMode,
              );
            },
          );
          expect(phases).toEqual(['candidate', 'stability']);
          expect(final.estimate.transactionData).toBe(
            host.enforce.reply.transactionData,
          );
          await mkdir('.stellar-transactions', { recursive: true });
          await writeFile(prepared, final.text, { flag: 'wx', mode: 0o600 });
          return { digest: final.digest, hash: final.estimate.hash };
        };
        const released = async () => {
          const result = await prepare();
          expect(result.status).toBe(0);
          expect(result.out).not.toContain('unsignedXdr');
          return JSON.parse(result.out);
        };
        const legacy = experimental || historical || replay;
        const { digest, hash } = legacy ? await prototype() : await released();
        const original = await readFile(prepared, 'utf8');
        expect(JSON.parse(original)).toMatchObject({
          version: legacy ? 'sr006-prepared-2' : 'sr006-prepared-3',
          observation: {
            protocol,
            anchor: {
              headerHash: expect.stringMatching(/^[0-9a-f]{64}$/),
              previousHash: '00'.repeat(32),
              accountHash: expect.stringMatching(/^[0-9a-f]{64}$/),
            },
          },
        });
        if (!experimental) {
          const previous = methods.length;
          expect((await prepare()).status).toBe(1);
          expect(methods).toHaveLength(previous);
        }
        expect(await readFile(prepared, 'utf8')).toBe(original);
        const tx = TransactionBuilder.fromXDR(
          JSON.parse(original).unsignedXdr,
          Networks.TESTNET,
        );
        tx.sign(fixture);
        const signedBytes = tx.toXDR();
        await writeFile(signed, signedBytes);
        const calls = methods.length;
        const verify = (d = digest, h = hash) =>
          cli(
            'verify',
            '--prepared',
            prepared,
            '--signed',
            signed,
            '--digest',
            d,
            '--hash',
            h,
          );
        expect((await verify()).status).toBe(0);
        expect((await verify(salt)).status).toBe(1);
        expect((await verify(digest, salt)).status).toBe(1);
        clock.mockReturnValue(1060000);
        expect((await verify()).status).toBe(1);
        expect(methods).toHaveLength(calls);
        clock.mockReturnValue(1000000);
        const onValidated = vi.fn();
        mockRpc(
          bytes,
          operation === 'create' ? 'active' : '',
          1000,
          protocol,
          true,
          host
            ? {
                ...(experimental || !legacy
                  ? host.observation('independentEnforce')
                  : host.enforce),
                onValidated,
                prepared: JSON.parse(original).unsignedXdr,
              }
            : undefined,
        );
        const preview = (...extra: string[]) =>
          cli(
            'submit',
            '--network',
            'testnet',
            '--operation',
            operation,
            '--prepared',
            prepared,
            '--signed',
            signed,
            '--digest',
            digest,
            '--hash',
            hash,
            ...extra,
          );
        const previewed = await preview();
        if (host) expect(onValidated).toHaveBeenCalledTimes(1);
        expect(await readFile(signed, 'utf8')).toBe(signedBytes);
        if (historical || replay) expect(host?.stable).toBe(false);
        if (!experimental && host && (historical || replay)) {
          expect(previewed.status).toBe(1);
          expect(await readFile(prepared, 'utf8')).toBe(original);
          return;
        }
        if (host && !legacy) {
          expect(host.stable).toBe(false);
          expect(JSON.parse(original).preparation.recordingData).toBe(
            host.record.reply.transactionData,
          );
          expect(JSON.parse(original).transactionData).toBe(
            host.enforce.reply.transactionData,
          );
        }
        expect(previewed.status).toBe(0);
        expect(JSON.parse(previewed.out)).toMatchObject({
          state: 'preview',
          execution: false,
        });
        expect(previewed.out).not.toContain(tx.toXDR());
        expect(
          (await preview('--confirm-testnet-deployment', hash)).status,
        ).toBe(2);
        expect(
          (await preview('--confirm-testnet-deployment', salt)).status,
        ).toBe(1);
        expect((await preview('--hash', hash)).status).toBe(1);
        if ((experimental || !legacy) && host) {
          const checked = vi.fn();
          mockRpc(
            bytes,
            operation === 'create' ? 'active' : '',
            1000,
            protocol,
            true,
            {
              ...host.observation('doubleEnforce'),
              prepared: JSON.parse(original).unsignedXdr,
              onValidated: checked,
            },
          );
          expect((await preview()).status).toBe(1);
          expect(checked).toHaveBeenCalledTimes(1);
          expect(await readFile(prepared, 'utf8')).toBe(original);
          expect(await readFile(signed, 'utf8')).toBe(signedBytes);
          const bad = prepared.replace('test.', 'altered.');
          await writeFile(bad, original + ' ');
          const badSig = signed.replace('test.', 'altered.');
          await writeFile(badSig, JSON.parse(original).unsignedXdr);
          for (const [p, s] of [
            [bad, signed],
            [prepared, badSig],
          ] as const) {
            expect(
              (
                await cli(
                  'verify',
                  '--prepared',
                  p,
                  '--signed',
                  s,
                  '--digest',
                  digest,
                  '--hash',
                  hash,
                )
              ).status,
            ).toBe(1);
          }
        }
      } finally {
        process.chdir(cwd);
      }
    },
  );
}

async function controlledDraft(operation: 'upload' | 'create' = 'create') {
  const sample = scenario(operation);
  const verified = await resolve();
  const draft = {
    version: 'sr006-prepared-2' as const,
    ...sample.input,
    intent: verified.intent,
    observation: { ...sample.input.observation, protocol: 27 as 27 | 30 },
    source: deploymentSource(intent, evidence, 1000),
  };
  return { ...sample, draft };
}
it.each(['upload', 'create'] as const)(
  'freezes only stable enforced %s resources with one inclusion fee',
  async (operation) => {
    const { draft, response, data } = await controlledDraft(operation);
    const enforced = data({ instructions: 101 }, 499n);
    const calls: string[] = [];
    const result = await freezeOptionB(
      draft,
      moduleBytes,
      response,
      async (phase, tx, mode) => {
        calls.push(mode + '-' + phase);
        expect(tx.transactionData).toBe(
          phase === 'candidate' ? response.transactionData : enforced,
        );
        return {
          ...response,
          transactionData: enforced,
          minResourceFee: '499',
        };
      },
      () => 1000,
    );
    expect(calls).toEqual(['enforce-candidate', 'enforce-stability']);
    expect(
      TransactionBuilder.fromXDR(result.estimate.unsignedXdr, Networks.TESTNET)
        .fee,
    ).toBe('599');
    expect(sha(Buffer.from(result.text)).toString('hex')).toBe(result.digest);
  },
);
const variants = () => {
  const { data, auth, child, code, instance, result } = scenario('create');
  const entries = (...values: string[]) => ({
    results: [{ ...result, auth: values }],
  });
  const footprint = (readOnly: x.LedgerKey[], readWrite: x.LedgerKey[]) => ({
    transactionData: data({
      footprint: new x.LedgerFootprint({ readOnly, readWrite }),
    }),
  });
  return {
    'instructions only': { transactionData: data({ instructions: 101 }) },
    'fee only': { transactionData: data({}, 499n), minResourceFee: '499' },
    'read bytes': { transactionData: data({ diskReadBytes: 11 }) },
    'write bytes': { transactionData: data({ writeBytes: 5001 }) },
    'extra key': footprint([code, instance], [instance]),
    'reordered keys': footprint([instance], [code]),
    'archived extension': {
      transactionData: Buffer.concat([
        Buffer.from('000000010000000100000000', 'hex'),
        Buffer.from(data(), 'base64').subarray(4),
      ]).toString('base64'),
    },
    restore: { restorePreamble: {} },
    'regressed ledger': { latestLedger: 99 },
    'missing auth': entries(),
    'duplicate auth': entries(auth(), auth()),
    'extra descendant': entries(auth([child, child])),
    'wrong constructor': entries(auth([])),
    'fee ceiling': { transactionData: data({}, 501n), minResourceFee: '501' },
    'CPU ceiling': { transactionData: data({ instructions: 10000001 }) },
    'double counted inclusion fee': { minResourceFee: '600' },
    'unexpected writes': { stateChanges: [{}] },
    'changed result': {
      results: [{ ...result, xdr: encode(x.ScVal.scvVoid()) }],
    },
  };
};
it.each(Object.entries(variants()))(
  'refuses final drift without retry or output twice: %s',
  async (_, patch) => {
    const { draft, response } = await controlledDraft();
    const publish = vi.fn();
    for (let i = 0; i < 2; i++) {
      const enforce = vi.fn(async (phase: string) =>
        phase === 'candidate' ? response : { ...response, ...patch },
      );
      await expect(
        freezeOptionB(draft, moduleBytes, response, enforce, () => 1000).then(
          publish,
        ),
      ).rejects.toThrow();
      expect(enforce).toHaveBeenCalledTimes(2);
    }
    expect(publish).not.toHaveBeenCalled();
  },
);
it.each([
  'sequence',
  'source',
  'admin',
  'amount',
  'digest',
  'operation',
  'protocol',
  'expiry',
  'reserve',
  'fee cap',
])('stops before a second enforcement on %s drift', async (field) => {
  const { draft, response } = await controlledDraft();
  let time = 1000;
  const enforce = vi.fn(async () => {
    switch (field) {
      case 'sequence':
        draft.source.sequence = '2';
        break;
      case 'source':
        draft.source.address = address;
        break;
      case 'admin':
        draft.intent.admin = address;
        break;
      case 'amount':
        draft.intent.amount = '3';
        break;
      case 'digest':
        draft.intent.wasmHash = salt;
        break;
      case 'operation':
        draft.operation = 'upload';
        break;
      case 'protocol':
        draft.observation.protocol = 30;
        break;
      case 'expiry':
        time = 1060;
        break;
      case 'reserve':
        draft.source.balanceStroops = '1';
        break;
      case 'fee cap':
        draft.intent.maxFeeStroops = '599';
        break;
    }
    return response;
  });
  await expect(
    freezeOptionB(draft, moduleBytes, response, enforce, () => time),
  ).rejects.toThrow();
  expect(enforce).toHaveBeenCalledTimes(1);
});

it.each(['reserve', 'resource cap', 'operation', 'authorization'])(
  'rejects invalid %s before enforcing a preliminary estimate',
  async (kind) => {
    const { draft, response } = await controlledDraft();
    if (kind === 'reserve') draft.source.balanceStroops = '10000599';
    if (kind === 'resource cap') draft.intent.maxResourceFee = '499';
    if (kind === 'operation') draft.operation = 'upload';
    if (kind === 'authorization') response.results[0]!.auth = [];
    const enforce = vi.fn(async () => response);
    await expect(
      freezeOptionB(draft, moduleBytes, response, enforce, () => 1000),
    ).rejects.toThrow();
    expect(enforce).not.toHaveBeenCalled();
  },
);

// R5 transport fixtures. Every request still crosses the public adapter and JSON decoder.
function intercept(
  change: (index: number, result: Record<string, unknown>) => void,
) {
  const transport = globalThis.fetch;
  let count = 0;
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const reply = await (await transport(...args)).json();
    if (methods.at(-1) === 'simulateTransaction') change(++count, reply.result);
    return Response.json(reply);
  });
  return () => count;
}
it.each([27, 30])(
  'R5 freezes instructions independently of fee on %i',
  async (protocol) => {
    const input = anchored(mockRpc(moduleBytes, '', 1000, protocol), protocol);
    const { data } = scenario();
    const calls = intercept((n, r) => {
      if (n > 1) r.transactionData = data({ instructions: 101 });
    });
    const result = await simulateDeployment(
      input,
      moduleBytes,
      AbortSignal.timeout(3000),
    );
    expect(calls()).toBe(3);
    expect(result.preparation.recordingData).toBe(data());
    expect(result.transactionData).toBe(data({ instructions: 101 }));
    expect(result.hash).not.toBe(result.preparation.candidateHash);
    const tx = TransactionBuilder.fromXDR(result.unsignedXdr, Networks.TESTNET);
    expect(tx.fee).toBe('600');
    tx.sign(fixture);
    const record = { ...input, ...result };
    verifyDeployment(record, moduleBytes, tx.toXDR());
    for (const key of Object.keys(record.preparation)) {
      expect(() =>
        verifyDeployment(
          { ...record, preparation: { ...record.preparation, [key]: salt } },
          moduleBytes,
          tx.toXDR(),
        ),
      ).toThrow();
    }
    expect(() =>
      verifyDeployment(
        { ...record, version: 'sr006-prepared-2' },
        moduleBytes,
        tx.toXDR(),
      ),
    ).toThrow();
    expect(() =>
      verifyDeployment(
        { ...record, preparation: undefined },
        moduleBytes,
        tx.toXDR(),
      ),
    ).toThrow();
  },
);
it.each([
  [1, 'over'],
  [2, 'over'],
  [3, 'over'],
  [2, 'disk'],
  [2, 'write'],
  [2, 'fee'],
  [3, 'price'],
  [3, 'unstable'],
  [3, 'footprint'],
  [3, 'restore'],
  [2, 'auth'],
  [3, 'ledger'],
  [2, 'malformed'],
  [3, 'effects'],
  [2, 'result'],
  [3, 'events'],
  [2, 'cancel'],
  [2, 'stale'],
  [1, 'sequence'],
  [1, 'salt'],
  [1, 'amount'],
  [1, 'source'],
  [2, 'sponsor'],
  [2, 'balance'],
  [2, 'bytes'],
  [3, 'header'],
] as const)('R5 stops at pass %i for %s', async (stage, mutation) => {
  const { data } = scenario();
  const input = anchored(mockRpc());
  input.source = { ...input.source };
  const bytes = Buffer.from(moduleBytes);
  const controller = new AbortController();
  const calls = intercept((n, r) => {
    if (n !== stage) return;
    switch (mutation) {
      case 'over':
        r.transactionData = data({ instructions: 10000001 });
        break;
      case 'disk':
        r.transactionData = data({ diskReadBytes: 11 });
        break;
      case 'write':
        r.transactionData = data({ writeBytes: 4999 });
        break;
      case 'fee':
        r.minResourceFee = '501';
        r.transactionData = data({}, 501n);
        break;
      case 'price':
        r.minResourceFee = '499';
        r.transactionData = data({}, 499n);
        break;
      case 'unstable':
        r.transactionData = data({ instructions: 101 });
        break;
      case 'footprint':
        r.transactionData = scenario('create').data();
        break;
      case 'restore':
        r.restorePreamble = {};
        break;
      case 'auth':
        r.results = [
          { ...scenario().result, auth: [scenario('create').auth()] },
        ];
        break;
      case 'ledger':
        r.latestLedger = 101;
        break;
      case 'malformed':
        r.transactionData = 'bad';
        break;
      case 'effects':
        delete r.stateChanges;
        break;
      case 'result':
        r.results = [scenario('create').result];
        break;
      case 'events':
        r.events = ['bad'];
        break;
      case 'cancel':
        controller.abort();
        break;
      case 'stale':
        vi.spyOn(Date, 'now').mockReturnValue(1031000);
        break;
      case 'sequence':
        input.source.sequence = '1';
        break;
      case 'salt':
        input.intent.salt = 'ff'.repeat(32);
        break;
      case 'amount':
        input.intent.amount = '1';
        break;
      case 'source':
        input.intent.source = address;
        break;
      case 'sponsor':
        input.source.sponsorship = true;
        break;
      case 'balance':
        input.source.balanceStroops = '0';
        break;
      case 'bytes':
        bytes.fill(0);
        break;
      case 'header':
        input.observation.anchor.headerHash = salt;
        break;
    }
  });
  await expect(
    simulateDeployment(input, bytes, controller.signal),
  ).rejects.toThrow();
  expect(calls()).toBe(stage);
});
it('R5 rejects a different final header at the same height', async () => {
  const input = anchored({ ...mockRpc(), headerHash: salt });
  await expect(
    simulateDeployment(input, moduleBytes, AbortSignal.timeout(3000)),
  ).rejects.toThrow();
  expect(methods.at(-1)).toBe('getLedgerEntries');
});
if (process.env.SR_R5_RPC_REPLAY === '1') {
  it.each([
    [
      27,
      '17775761158',
      'b360ffbaf5cbf825580b946abf8bc415ade541c4c86e2581b5786931670a7ef7',
    ],
    [
      30,
      '17775452547',
      '5942aed140470abf8de1fb3d185c3ffa9783824e7f87f0e5121c47f32f4f2704',
    ],
  ] as const)(
    'R5 retained RPC upload protocol %i',
    async (protocol, id, digest) => {
      vi.restoreAllMocks();
      vi.spyOn(Date, 'now').mockReturnValue(1000000);
      const bytes = await readFile(
        '.tmp/SR-005-R1-8a16f78/extracted/payment.wasm',
      );
      const file = await readFile(
        '.tmp/SR-006D-R4AB-R2-6228a4a/publication/extracted/' +
          id +
          '/report.json',
      );
      expect(sha(file).toString('hex')).toBe(digest);
      const report = JSON.parse(file.toString());
      expect(report.schema).toBe('sr4-rpc-v1');
      const rows = report.rows.slice(1, 4);
      expect(rows.map((row: { stage: string }) => row.stage)).toEqual([
        'record',
        'candidate',
        'repeat',
      ]);
      const anchor = mockRpc(
        bytes,
        '',
        1000,
        protocol,
        false,
        undefined,
        undefined,
        100000000n,
      );
      const input = anchored(anchor, protocol);
      input.source = { ...input.source, balanceStroops: '100000000' };
      input.intent = {
        ...input.intent,
        wasmHash: sha(bytes).toString('hex'),
        maxResourceFee: '1000000',
        maxFeeStroops: '1000100',
      };
      const calls = intercept((n, r) => {
        const wire = rows[n - 1].wire;
        expect(wire.latestLedger).toBe(rows[0].wire.latestLedger);
        for (const key of Object.keys(r)) delete r[key];
        Object.assign(r, wire, { latestLedger: 100 });
      });
      const prepared = await simulateDeployment(
        input,
        bytes,
        AbortSignal.timeout(3000),
      );
      expect(calls()).toBe(3);
      expect(prepared.preparation.recordingData).toBe(
        rows[0].wire.transactionData,
      );
      expect(prepared.transactionData).toBe(rows[1].wire.transactionData);
      expect(prepared.transactionData).not.toBe(
        prepared.preparation.recordingData,
      );
    },
  );
}

it.each([1, 2, 3])(
  'R5 rejects duplicate creation roots at pass %i',
  async (stage) => {
    const { input, result } = scenario('create');
    const anchor = mockRpc(moduleBytes, 'active');
    const calls = intercept((n, r) => {
      if (n === stage)
        r.results = [{ ...result, auth: [...result.auth, ...result.auth] }];
    });
    await expect(
      simulateDeployment(
        {
          ...input,
          version: 'sr006-prepared-3',
          observation: { ...input.observation, anchor },
        },
        moduleBytes,
        AbortSignal.timeout(3000),
      ),
    ).rejects.toThrow();
    expect(calls()).toBe(stage);
  },
);
it('R5 shared deadline stops final enforcement without another request', async () => {
  const input = anchored(mockRpc());
  const transport = globalThis.fetch;
  let count = 0;
  vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
    const reply = await transport(...args);
    if (methods.at(-1) === 'simulateTransaction' && ++count === 3)
      return new Promise<Response>(() => {});
    return reply;
  });
  const budget = AbortSignal.timeout(350);
  await expect(
    simulateDeployment(input, moduleBytes, budget),
  ).rejects.toThrow();
  expect(budget.aborted).toBe(true);
  expect(count).toBe(3);
});
