import { afterEach, expect, it, vi } from 'vitest';
import {
  Account,
  Address,
  Networks,
  Operation,
  TransactionBuilder,
  xdr as x,
} from '@stellar/stellar-sdk';
import { TESTNET_RPC_URL } from './src/index.js';
import {
  checkMatrix,
  checkBudget,
  differences,
  checkRepeat,
  checkFailures,
  readHost,
  type Failure,
} from './host-evidence.js';
import {
  encode,
  evidence,
  fixture,
  methods,
  mockRpc,
  moduleBytes,
  scenario,
  sha,
  source,
  type HostInput,
} from './deployment-fixtures.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  methods.length = 0;
});

// Controlled XDR only. No host executable is involved in these tests.
function failure(outer: x.ScError, cause?: x.ScError): Failure {
  const diagnostics =
    cause || outer.type === 'sceAuth'
      ? [
          encode(
            new x.DiagnosticEvent({
              inSuccessfulContractCall: false,
              event: new x.ContractEvent({
                ext: x.ExtensionPoint.v0(),
                contractId: null,
                type: x.ContractEventType.diagnostic,
                body: x.ContractEventBody.v0(
                  new x.ContractEventV0({
                    topics: [
                      x.ScVal.scvSymbol('error'),
                      x.ScVal.scvError(outer),
                    ],
                    data: x.ScVal.scvVec([
                      x.ScVal.scvString('arbitrary wording'),
                      ...(outer.type === 'sceAuth'
                        ? [new Address(source).toScVal()]
                        : []),
                      ...(cause ? [x.ScVal.scvError(cause)] : []),
                    ]),
                  }),
                ),
              }),
            }),
          ),
        ]
      : [];
  return {
    error: encode(outer),
    diagnostics,
    modified: 0,
    events: 0,
    hasData: false,
    instructions: 100,
  };
}
const invalid = x.ScErrorCode.scecInvalidAction;
const ctx = x.ScError.sceContext(invalid);
const auth = x.ScError.sceAuth(invalid);
const cases = {
  malformed: failure(x.ScError.sceWasmVm(invalid)),
  exhausted: failure(x.ScError.sceBudget(x.ScErrorCode.scecExceededLimit)),
  zero: failure(ctx, x.ScError.sceContract(2)),
  missing: failure(auth),
  changedArguments: failure(auth),
  unsignedAddress: failure(
    auth,
    x.ScError.sceValue(x.ScErrorCode.scecUnexpectedType),
  ),
  truncated: failure(ctx, auth),
  duplicate: failure(x.ScError.sceStorage(x.ScErrorCode.scecExistingValue)),
};

it.each(Object.keys(cases))(
  'R1 rejects a substituted %s error category',
  (name) => {
    checkFailures(cases);
    expect(() =>
      checkFailures({ ...cases, [name]: failure(x.ScError.sceValue(invalid)) }),
    ).toThrow();
  },
);
it('R1 distinguishes wrapped causes, wrong codes, budget attribution and leaked effects', () => {
  for (const patch of [
    { zero: cases.truncated },
    { truncated: cases.zero },
    { zero: failure(ctx) },
    { zero: failure(ctx, x.ScError.sceContract(1)) },
    { unsignedAddress: cases.missing },
    { missing: cases.unsignedAddress },
    { changedArguments: { ...cases.changedArguments, diagnostics: [] } },
    { unsignedAddress: failure(auth, x.ScError.sceValue(invalid)) },
    { missing: failure(x.ScError.sceAuth(x.ScErrorCode.scecInvalidInput)) },
    { exhausted: { ...cases.exhausted, instructions: 1 } },
    { zero: { ...cases.zero, modified: 1 } },
    { zero: { ...cases.zero, events: 1 } },
    { zero: { ...cases.zero, hasData: true } },
    { zero: { ...cases.zero, diagnostics: ['bad'] } },
    {
      zero: {
        ...cases.zero,
        diagnostics: [
          ...cases.zero.diagnostics,
          ...cases.truncated.diagnostics,
        ],
      },
    },
  ])
    expect(() => checkFailures({ ...cases, ...patch })).toThrow();
});

it('R1 refuses old fixed-path evidence without a current run identifier', async () => {
  for (const id of [undefined, '../old', 'run-123456/..']) {
    vi.stubEnv('SR_HOST_RUN', id);
    await expect(readHost(27, 'upload')).rejects.toThrow('current host run');
  }
});

function controlled(
  operation: 'upload' | 'create',
  enforce: boolean,
  protocol: number,
) {
  const {
    fn,
    result,
    response,
    data,
    auth: makeAuth,
    child,
  } = scenario(operation);
  const input: HostInput = {
    source: encode(fixture.xdrPublicKey()),
    network: sha(Buffer.from(Networks.TESTNET)).toString('base64'),
    protocol,
    mode: enforce ? 'enforce' : 'record',
    auth: enforce ? result.auth : [],
  };
  const entries = input.auth.map((a) =>
    x.SorobanAuthorizationEntry.fromXdr(a, 'base64'),
  );
  const op = Operation.invokeHostFunction({ func: fn, auth: entries });
  const builder = new TransactionBuilder(
    new Account(source, evidence.sequence),
    {
      fee: '100',
      networkPassphrase: Networks.TESTNET,
      timebounds: { minTime: 1000, maxTime: 1060 },
    },
  ).addOperation(op);
  if (enforce)
    builder.setSorobanData(
      x.SorobanTransactionData.fromXdr(response.transactionData, 'base64'),
    );
  const tx = builder.build();
  const transaction = tx.toXDR();
  const envelope = x.TransactionEnvelope.fromXdr(transaction, 'base64');
  if (envelope.type !== 'envelopeTypeTx') throw Error();
  const body = envelope.v1.tx;
  const host = {
    input,
    fn: encode(fn),
    recordedData: response.transactionData,
    reply: response,
    codeData: 'unused',
    ...(enforce ? { prepared: transaction } : {}),
  };
  const setup = () =>
    mockRpc(
      moduleBytes,
      operation === 'create' ? 'active' : '',
      1000,
      protocol,
      enforce,
      host,
    );
  const send = (
    value = transaction,
    mode: unknown = enforce ? 'enforce' : undefined,
  ) =>
    fetch(TESTNET_RPC_URL, {
      redirect: 'error',
      method: 'POST',
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'simulateTransaction',
        params: { transaction: value, authMode: mode },
      }),
    });
  const alter = (patch: Partial<x.Transaction>) =>
    encode(
      x.TransactionEnvelope.envelopeTypeTx(
        new x.TransactionV1Envelope({
          tx: new x.Transaction({ ...body, ...patch }),
          signatures: [],
        }),
      ),
    );
  setup();
  return {
    send,
    body,
    tx,
    op,
    entries,
    fn,
    makeAuth,
    child,
    alter,
    data,
    host,
    transaction,
  };
}

it.each([27, 30])(
  'R1 binds recording and enforcement on protocol %i',
  async (protocol) => {
    for (const operation of ['upload', 'create'] as const)
      for (const enforce of [false, true]) {
        const { send, tx, op, body, alter, host } = controlled(
          operation,
          enforce,
          protocol,
        );
        expect(await (await send()).json()).toMatchObject({
          result: host.reply,
        });
        for (const patch of [
          {
            sourceAccount: x.MuxedAccount.keyTypeEd25519(Buffer.alloc(32, 77)),
          },
          {
            operations: [
              new x.Operation({ ...op, sourceAccount: body.sourceAccount }),
            ],
          },
          { operations: [op, op] },
          { operations: [] },
          {
            operations: [
              Operation.uploadContractWasm({ wasm: Buffer.from([1]) }),
            ],
          },
          { seqNum: body.seqNum + 1n },
          { fee: body.fee + 1 },
          { cond: x.Preconditions.precondNone() },
          { memo: x.Memo.memoText('unexpected') },
          {
            ext: enforce
              ? x.TransactionExt.v0()
              : x.TransactionExt.sorobanData(
                  x.SorobanTransactionData.fromXdr(host.recordedData, 'base64'),
                ),
          },
        ])
          await expect(send(alter(patch))).rejects.toThrow();
        await expect(
          send(undefined, enforce ? 'record' : 'enforce'),
        ).rejects.toThrow();
        tx.sign(fixture);
        await expect(send(tx.toXDR())).rejects.toThrow();
      }
  },
);

it.each([
  'missing',
  'extra',
  'substituted',
  'wrong child',
  'omitted child',
  'additional descendant',
  'record auth',
])('R1 refuses %s before serving a host reply', async (kind) => {
  const enforce = kind !== 'record auth';
  const { send, fn, entries, child, makeAuth, alter } = controlled(
    'create',
    enforce,
    30,
  );
  await send();
  const badChild = new x.SorobanAuthorizedInvocation({
    ...child,
    subInvocations: [child],
  });
  if (child.function.type !== 'sorobanAuthorizedFunctionTypeContractFn')
    throw Error();
  const renamed = new x.SorobanAuthorizedInvocation({
    ...child,
    function:
      x.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new x.InvokeContractArgs({
          ...child.function.value,
          functionName: 'other',
        }),
      ),
  });
  const raw =
    kind === 'wrong child'
      ? makeAuth([renamed])
      : kind === 'omitted child'
        ? makeAuth([])
        : kind === 'additional descendant'
          ? makeAuth([badChild])
          : makeAuth();
  const entry = x.SorobanAuthorizationEntry.fromXdr(raw, 'base64');
  const substituted = new x.SorobanAuthorizationEntry({
    ...entry,
    credentials: x.SorobanCredentials.sorobanCredentialsAddress(
      new x.SorobanAddressCredentials({
        address: x.ScAddress.scAddressTypeAccount(fixture.xdrPublicKey()),
        nonce: 1n,
        signatureExpirationLedger: 120,
        signature: x.ScVal.scvVoid(),
      }),
    ),
  });
  const auth =
    kind === 'missing'
      ? []
      : kind === 'extra'
        ? [...entries, entry]
        : kind === 'substituted'
          ? [substituted]
          : [entry];
  await expect(
    send(
      alter({ operations: [Operation.invokeHostFunction({ func: fn, auth })] }),
    ),
  ).rejects.toThrow();
});

it('R1 checks host inputs independently and keeps a changed enforcing estimate out of the request', async () => {
  const { host, send, alter, data } = controlled('create', true, 27);
  const original = host.input;
  for (const patch of [
    { network: 'other' },
    { protocol: 30 },
    { mode: 'record' as const },
    { source: 'other' },
    { auth: [] },
    { auth: ['other'] },
  ]) {
    host.input = { ...original, ...patch };
    await expect(send()).rejects.toThrow();
  }
  host.input = original;
  const changed = data({ instructions: 101 });
  host.reply.transactionData = changed;
  expect(await (await send()).json()).toMatchObject({
    result: { transactionData: changed },
  });
  const different = alter({
    ext: x.TransactionExt.sorobanData(
      x.SorobanTransactionData.fromXdr(changed, 'base64'),
    ),
  });
  await expect(send(different)).rejects.toThrow();
  host.prepared = different;
  await expect(send(different)).rejects.toThrow();
});

const cap = {
  ...cases.exhausted,
  cpuLimit: 4336,
  shadowLimit: 43360,
  memory: 0,
  instructions: 4444,
};
const control = { ...cap, cpuLimit: 1, shadowLimit: 10, instructions: 0 };
it('distinguishes the one-unit control from ordinary exhaustion', () => {
  checkBudget(cap, control);
  checkBudget(cap, { ...control, instructions: 4444 });
  for (const patch of [
    { instructions: 0 },
    { instructions: 4336 },
    { cpuLimit: 1 },
    { shadowLimit: 1 },
    { error: cases.missing.error },
    { modified: 1 },
    { events: 1 },
    { hasData: true },
  ]) {
    expect(() => checkBudget({ ...cap, ...patch }, control)).toThrow();
  }
  expect(() =>
    checkBudget(cap, { ...control, error: cases.missing.error }),
  ).toThrow();
});

const { data: estimate, code: codeKey } = scenario();
it.each([
  ['instructions', estimate({ instructions: 101 })],
  ['fee', estimate({}, 501n)],
  ['diskReadBytes', estimate({ diskReadBytes: 11 })],
  ['writeBytes', estimate({ writeBytes: 5001 })],
  [
    'footprint',
    estimate({
      footprint: new x.LedgerFootprint({ readOnly: [codeKey], readWrite: [] }),
    }),
  ],
] as const)(
  'classifies %s drift and rejects it on identical replay',
  (key, changed) => {
    const reading = {
      transactionData: estimate(),
      memory: 10,
      instructions: 100,
      auth: [],
    };
    expect(differences(estimate(), changed)).toEqual([key]);
    expect(() =>
      checkRepeat(reading, { ...reading, transactionData: changed }),
    ).toThrow();
  },
);
it('requires unchanged measured CPU, memory and authorization in enforcement repeats', () => {
  const reading = {
    transactionData: estimate(),
    memory: 10,
    instructions: 100,
    auth: ['one'],
  };
  checkRepeat(reading, { ...reading });
  for (const patch of [
    { instructions: 101 },
    { memory: 11 },
    { auth: ['two'] },
    { auth: [] },
  ]) {
    expect(() => checkRepeat(reading, { ...reading, ...patch })).toThrow();
  }
});
it('fails closed on archived entries, unknown extensions and trailing resource fields', () => {
  const bytes = Buffer.from(estimate(), 'base64');
  const v1 = Buffer.concat([
    Buffer.from('000000010000000100000000', 'hex'),
    bytes.subarray(4),
  ]);
  expect(x.SorobanTransactionData.fromXdr(v1).ext.type).toBe('resourceExt');
  for (const raw of [
    v1,
    Buffer.concat([Buffer.from('00000002', 'hex'), bytes.subarray(4)]),
    Buffer.concat([bytes, Buffer.alloc(4)]),
  ]) {
    expect(() => differences(estimate(), raw.toString('base64'))).toThrow();
  }
});

it('validates the controlled A–H matrix and separates measured from adjusted CPU', () => {
  const { fn, result, data } = scenario();
  const base = {
    ledger: 100,
    function: encode(fn),
    result: result.xdr,
    auth: result.auth,
    diagnostics: [],
    events: [],
    changes: [],
    restored: [],
    transactionData: data(),
    fee: '500',
    instructions: 100,
    memory: 10,
  };
  const input = { protocol: 27, source, network: 'controlled', auth: [] };
  const regular = {
    mode: 'enforce',
    ledger: 100,
    timestamp: 999,
    instructionPrice: 10,
    transactionData: data(),
    measuredInstructions: 100,
    measuredMemory: 10,
    estimatedInstructions: 100,
    estimatedFee: '500',
    auth: [],
    result: result.xdr,
    events: [],
    diagnostics: [],
    writes: [],
  };
  const adjusted = {
    ...regular,
    estimatedInstructions: 50100,
    transactionData: data({ instructions: 50100 }, 650n),
    estimatedFee: '650',
  };
  const later = { ...regular, ledger: 101, timestamp: 1004 };
  const price = {
    ...regular,
    instructionPrice: 20,
    estimatedFee: '501',
    transactionData: data({}, 501n),
  };
  const pair: Parameters<typeof checkMatrix>[0] = {
    record: { ...base, input: { ...input, mode: 'record' } },
    enforce: { ...base, input: { ...input, mode: 'enforce' } },
    sensitivity: {
      operation: encode(
        new x.InvokeHostFunctionOp({ hostFunction: fn, auth: [] }),
      ),
      defaultAdjustment: { ...adjusted, mode: 'record' },
      defaultEnforce: adjusted,
      nextLedger: { ...later, mode: 'record' },
      nextEnforce: later,
      doubleInstructionPrice: { ...price, mode: 'record' },
      doubleEnforce: price,
      repeatEnforce: regular,
      independentEnforce: regular,
    },
  };
  checkMatrix(pair);
  for (const patch of [
    { defaultEnforce: { ...adjusted, measuredInstructions: 50100 } },
    { independentEnforce: { ...regular, auth: ['substitution'] } },
    { nextEnforce: regular },
    { repeatEnforce: price },
    { unexpected: regular },
  ]) {
    expect(() =>
      checkMatrix({ ...pair, sensitivity: { ...pair.sensitivity, ...patch } }),
    ).toThrow();
  }
});
