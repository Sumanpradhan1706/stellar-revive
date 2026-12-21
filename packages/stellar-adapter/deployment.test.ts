import * as policy from '../deployment-policy.mjs';
import { request } from './src/accounts.js';
import { createHash } from 'node:crypto';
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
  TESTNET_RPC_URL,
} from './src/index.js';
import {
  deploymentPlan,
  deploymentSource,
  loadPlan,
  type DeploymentIntent,
} from '../core/src/index.js';
import { assembleDeployment } from './src/deployment.js';
import { runCli } from '../../apps/cli/src/cli.js';

const fixture = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 31));
const source = fixture.publicKey();
const salt = '09'.repeat(32);
const address = deploymentAddress(source, salt);
const sha = (data: Uint8Array) => createHash('sha256').update(data).digest();
const section = (name: string, bytes: Buffer) =>
  Buffer.concat([
    Buffer.from([0, name.length + 1 + bytes.length, name.length]),
    Buffer.from(name),
    bytes,
  ]);
const moduleBytes = Buffer.concat([
  Buffer.from('0061736d01000000', 'hex'),
  section('contractenvmetav0', Buffer.from('000000000000001b00000000', 'hex')),
  section('contractspecv0', Buffer.from([1])),
]);
const intent: DeploymentIntent = {
  version: 'sr006-1',
  project: 'stellar-payment-demo',
  network: 'testnet',
  contract: 'payment',
  deployer: 'admin',
  source,
  admin: source,
  amount: '9007199254740993',
  salt,
  expectedAddress: address,
  wasmHash: sha(moduleBytes).toString('hex'),
  maxFeeStroops: '600',
  maxResourceFee: '500',
  maxInstructions: '10000000',
  maxDiskReadBytes: '50000',
  maxWriteBytes: '50000',
  validitySeconds: '60',
};
const evidence = {
  address: source,
  sequence: '9007199254740993',
  baseFeeStroops: '100',
  ledger: 100,
  state: 'present',
  closeTime: 999,
  balanceStroops: '10000600',
  baseReserveStroops: '5000000',
  masterWeight: 1,
  low: 1,
  medium: 1,
  subentries: 0,
  extraSigners: 0,
  liabilities: '0',
  sponsorship: false,
};
const bindings = JSON.stringify({
  network: 'testnet',
  version: 1,
  project: intent.project,
  accounts: { admin: source },
});
const encode = (v: { toXdr(format: 'base64'): string }) => v.toXdr('base64');
const plan = await loadPlan('examples/payment-demo/revive.yaml');
let root: string, blueprint: string;
const methods: string[] = [];
beforeEach(async () => {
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

function scenario(
  operation: 'upload' | 'create' = 'upload',
  bytes = moduleBytes,
) {
  const create = operation === 'create';
  const hash = sha(bytes);
  const input = {
    intent: { ...intent, wasmHash: hash.toString('hex') },
    operation,
    source: evidence,
    minTime: 1000,
    maxTime: 1060,
    observation: {
      protocol: 27,
      ledger: 100,
      instance: 'missing' as const,
      code: create ? ('active' as const) : ('missing' as const),
    },
  };
  const code = x.LedgerKey.contractCode(
    new x.LedgerKeyContractCode({ hash: new x.Hash(hash) }),
  );
  const instance = x.LedgerKey.contractData(
    new x.LedgerKeyContractData({
      contract: new Address(address).toScAddress(),
      key: x.ScVal.scvLedgerKeyContractInstance(),
      durability: x.ContractDataDurability.persistent,
    }),
  );
  const footprint = new x.LedgerFootprint({
    readOnly: create ? [code] : [],
    readWrite: [create ? instance : code],
  });
  const args = [
    new Address(source).toScVal(),
    nativeToScVal(9007199254740993n, { type: 'i128' }),
  ];
  const op = Operation.createCustomContract({
    address: new Address(source),
    wasmHash: hash,
    salt: Buffer.from(salt, 'hex'),
    constructorArgs: args,
  });
  if (
    op.body.type !== 'invokeHostFunction' ||
    op.body.value.hostFunction.type !== 'hostFunctionTypeCreateContractV2'
  )
    throw Error();
  const rootFn =
    x.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
      op.body.value.hostFunction.value,
    );
  const child = new x.SorobanAuthorizedInvocation({
    function:
      x.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new x.InvokeContractArgs({
          contractAddress: new Address(address).toScAddress(),
          functionName: '__constructor',
          args,
        }),
      ),
    subInvocations: [],
  });
  const auth = (
    children = [child],
    credentials: x.SorobanCredentials = x.SorobanCredentials.sorobanCredentialsSourceAccount(),
  ) =>
    encode(
      new x.SorobanAuthorizationEntry({
        credentials,
        rootInvocation: new x.SorobanAuthorizedInvocation({
          function: rootFn,
          subInvocations: children,
        }),
      }),
    );
  const data = (patch: Partial<x.SorobanResources> = {}, resourceFee = 500n) =>
    encode(
      new x.SorobanTransactionData({
        ext: x.SorobanTransactionDataExt.v0(),
        resourceFee,
        resources: new x.SorobanResources({
          footprint,
          instructions: 100,
          diskReadBytes: 10,
          writeBytes: 5000,
          ...patch,
        }),
      }),
    );
  const result = {
    auth: create ? [auth()] : [],
    xdr: encode(
      create ? new Address(address).toScVal() : x.ScVal.scvBytes(hash),
    ),
  };
  const response = {
    latestLedger: 100,
    minResourceFee: '500',
    transactionData: data(),
    results: [result],
  };
  return { input, response, result, data, auth, child, code, instance };
}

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

function mockRpc(bytes = moduleBytes, change = '', time = 1000, protocol = 27) {
  const headerProtocol = change === 'header-conflict' ? 27 : protocol;
  const zero = new Uint8Array(32);
  const header = new x.LedgerHeader({
    ledgerVersion: headerProtocol,
    previousLedgerHash: zero,
    scpValue: new x.StellarValue({
      txSetHash: zero,
      closeTime: BigInt(time - 1),
      upgrades: [],
      ext:
        headerProtocol === 30
          ? x.StellarValueExt.stellarValueSignedMs(
              new x.StellarValueSignedMsValue({
                closeTimeMs:
                  BigInt(time - 1) * 1000n +
                  (change === 'wrong-ms' ? 1000n : 321n),
                lcValueSignature: new x.LedgerCloseValueSignature({
                  nodeId: fixture.xdrPublicKey(),
                  signature: new x.Signature(new Uint8Array(64)),
                }),
              }),
            )
          : x.StellarValueExt.stellarValueBasic(),
    }),
    txSetResultHash: zero,
    bucketListHash: zero,
    ledgerSeq: 100,
    totalCoins: 0n,
    feePool: 0n,
    inflationSeq: 0,
    idPool: 0n,
    baseFee: 100,
    baseReserve: 5000000,
    maxTxSetSize: 100,
    skipList: [zero, zero, zero, zero],
    ext: x.LedgerHeaderExt.v0(),
  });
  const v2 = new x.AccountEntryExtensionV2({
    numSponsored: ['sponsored', 'counter-conflict'].includes(change) ? 2 : 0,
    numSponsoring: change === 'sponsoring' ? 1 : 0,
    signerSponsoringIDs:
      change === 'signer'
        ? [fixture.xdrPublicKey()]
        : change === 'signer-null'
          ? [null]
          : [],
    ext: ['v3', 'future-v3'].includes(change)
      ? x.AccountEntryExtensionV2Ext.v3(
          new x.AccountEntryExtensionV3({
            ext: x.ExtensionPoint.v0(),
            seqLedger: change === 'future-v3' ? 101 : 98,
            seqTime: BigInt(time - 2),
          }),
        )
      : x.AccountEntryExtensionV2Ext.v0(),
  });
  const v1 = new x.AccountEntryExtensionV1({
    liabilities: new x.Liabilities({ buying: 0n, selling: 0n }),
    ext:
      change === 'v1'
        ? x.AccountEntryExtensionV1Ext.v0()
        : x.AccountEntryExtensionV1Ext.v2(v2),
  });
  const account = new x.AccountEntry({
    accountId: fixture.xdrPublicKey(),
    balance: 10000600n,
    seqNum: 9007199254740993n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 1, 1, 1),
    signers: [],
    ext: change === 'v0' ? x.AccountEntryExt.v0() : x.AccountEntryExt.v1(v1),
  });
  const active = ['active', 'wrong', 'ttl', 'occupied'].includes(change);
  const { response, code, instance } = scenario(
    active ? 'create' : 'upload',
    bytes,
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, options: RequestInit) => {
      const { method, id, params } = JSON.parse(String(options.body));
      methods.push(method);
      expect(url).toBe(TESTNET_RPC_URL);
      expect(options.redirect).toBe('error');
      let result: unknown;
      if (method === 'getNetwork')
        result = {
          passphrase: change === 'network' ? 'other' : Networks.TESTNET,
          protocolVersion:
            change === 'unknown-representation'
              ? [protocol]
              : change === 'code-conflict' && methods.length > 1
                ? 27
                : protocol,
        };
      else if (method === 'getLatestLedger')
        result = {
          sequence: 100,
          protocolVersion: headerProtocol,
          closeTime: String(time - 1),
          headerXdr: encode(header),
          id: sha(header.toXdr()).toString('hex'),
        };
      else if (method === 'getLedgerEntries') {
        const entries: unknown[] = [];
        if (params.keys.length === 1)
          entries.push({
            key: params.keys[0],
            lastModifiedLedgerSeq: 98,
            ...(change === 'outer-sponsor'
              ? {
                  extXdr: encode(
                    x.LedgerEntryExt.v1(
                      new x.LedgerEntryExtensionV1({
                        sponsoringId: fixture.xdrPublicKey(),
                        ext: x.LedgerEntryExtensionV1Ext.v0(),
                      }),
                    ),
                  ),
                }
              : change === 'counter-conflict'
                ? { extXdr: encode(x.LedgerEntryExt.v0()) }
                : change === 'invalid-ext'
                  ? { extXdr: 'bad' }
                  : {}),
            xdr:
              change === 'bad-account'
                ? ''
                : change === 'malformed-v2'
                  ? encode(x.LedgerEntryData.account(account)).slice(0, -8)
                  : encode(x.LedgerEntryData.account(account)),
          });
        else if (active) {
          const data = new x.ContractCodeEntry({
            ext: x.ContractCodeEntryExt.v0(),
            hash: new x.Hash(sha(bytes)),
            code: change === 'wrong' ? zero : bytes,
          });
          entries.push({
            key: encode(code),
            lastModifiedLedgerSeq: 99,
            liveUntilLedgerSeq: change === 'ttl' ? 100 : 101,
            xdr: encode(x.LedgerEntryData.contractCode(data)),
          });
          if (change === 'occupied') {
            const val = x.ScVal.scvContractInstance(
              new x.ScContractInstance({
                executable: x.ContractExecutable.contractExecutableWasm(
                  new x.Hash(sha(bytes)),
                ),
                storage: null,
              }),
            );
            entries.push({
              key: encode(instance),
              lastModifiedLedgerSeq: 99,
              liveUntilLedgerSeq: 120,
              xdr: encode(
                x.LedgerEntryData.contractData(
                  new x.ContractDataEntry({
                    ...instance.value,
                    ext: x.ExtensionPoint.v0(),
                    val,
                  }),
                ),
              ),
            });
          }
        }
        result = { latestLedger: 100, entries };
      } else if (method === 'simulateTransaction') {
        expect(Object.keys(params)).toEqual(['transaction']);
        expect(
          TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET)
            .signatures,
        ).toHaveLength(0);
        if (change === 'stall') return new Promise<Response>(() => {});
        result =
          change === 'restore'
            ? { ...response, restorePreamble: {} }
            : response;
      } else throw Error('Unexpected RPC');
      return Response.json({ jsonrpc: '2.0', id, result });
    }),
  );
}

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
it('bounds a stalled simulation even when the transport ignores cancellation', async () => {
  mockRpc(moduleBytes, 'stall');
  await expect(
    simulateDeployment(scenario().input, moduleBytes, AbortSignal.timeout(100)),
  ).rejects.toThrow();
  expect(methods).toEqual(['getNetwork', 'simulateTransaction']);
});
it.each(['restore', 'network', ''])(
  'validates simulation over a read-only transport %s',
  async (change) => {
    mockRpc(moduleBytes, change);
    const result = simulateDeployment(
      scenario().input,
      moduleBytes,
      AbortSignal.timeout(2000),
    );
    if (change) await expect(result).rejects.toThrow();
    else expect((await result).hash).toHaveLength(64);
    expect(methods).toEqual(
      change === 'network'
        ? ['getNetwork']
        : ['getNetwork', 'simulateTransaction'],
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

async function cli(name: string, ...extra: string[]) {
  let out = '',
    err = '';
  const status = await runCli(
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
  return { status, out, err };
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
    mockRpc(moduleBytes, '', 1000, protocol);
    const { observation } = await observeDeployment(
      intent,
      AbortSignal.timeout(2000),
    );
    expect(observation.protocol).toBe(protocol);
    const { input } = scenario();
    const assembled = await simulateDeployment(
      { ...input, observation: { ...input.observation, protocol } },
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
  mockRpc(moduleBytes, '', 1000, 30);
  await expect(
    simulateDeployment(
      scenario().input,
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
if (process.env.SR_VERIFY_DEPLOYMENT === '1') {
  it.each([
    ['upload', 27],
    ['create', 27],
    ['upload', 30],
    ['create', 30],
  ] as const)(
    'verified SR-005 payment WASM through the controlled %s CLI protocol %i',
    async (operation, protocol) => {
      vi.restoreAllMocks();
      const bytes = await readFile(
        '.tmp/SR-005-R1-8a16f78/extracted/payment.wasm',
      );
      const wasmHash = sha(bytes).toString('hex');
      expect(wasmHash).toBe(
        'a36e8f4899c1259cf994e77bc9cd814db2a6718b487b195f8f477f39a78a625b',
      );
      await writeFile(join(root, 'contracts/payment.wasm'), bytes);
      await writeFile(
        join(root, 'intent.json'),
        JSON.stringify({ ...intent, wasmHash }),
      );
      await writeFile(join(root, 'bindings.json'), bindings);
      const first = await cli('plan');
      expect(first.status).toBe(0);
      expect(first).toEqual(await cli('plan'));
      expect(fetch).not.toHaveBeenCalled();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(1000000);
      mockRpc(bytes, operation === 'create' ? 'active' : '', 1000, protocol);
      const cwd = process.cwd();
      const prepared = '.stellar-transactions/test.prepared.json',
        signed = '.stellar-transactions/test.signed.xdr';
      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init', '-q', root]);
      await writeFile(join(root, '.gitignore'), '.stellar-transactions/\n');
      try {
        process.chdir(root);
        expect((await cli('inspect')).status).toBe(0);
        const prepare = () =>
          cli('prepare', '--operation', operation, '--out', prepared);
        const result = await prepare();
        expect(result.status).toBe(0);
        expect(result.out).not.toContain('unsignedXdr');
        const { digest, hash } = JSON.parse(result.out);
        const original = await readFile(prepared, 'utf8');
        expect(JSON.parse(original)).toMatchObject({
          version: 'sr006-prepared-2',
          observation: { protocol },
        });
        expect((await prepare()).status).toBe(1);
        expect(await readFile(prepared, 'utf8')).toBe(original);
        const tx = TransactionBuilder.fromXDR(
          JSON.parse(original).unsignedXdr,
          Networks.TESTNET,
        );
        tx.sign(fixture);
        await writeFile(signed, tx.toXDR());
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
      } finally {
        process.chdir(cwd);
      }
    },
  );
}
