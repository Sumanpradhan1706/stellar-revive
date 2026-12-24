import { createHash } from 'node:crypto';
import { expect, vi } from 'vitest';
import {
  Address,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  xdr as x,
} from '@stellar/stellar-sdk';
import type { DeploymentIntent } from '../core/src/index.js';
import { deploymentAddress, TESTNET_RPC_URL } from './src/index.js';
export const methods: string[] = [];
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
  const fn = create
    ? op.body.value.hostFunction
    : x.HostFunction.hostFunctionTypeUploadContractWasm(bytes);
  return { input, response, result, data, auth, child, code, instance, fn };
}

export interface HostInput {
  source: string;
  network: string;
  protocol: number;
  mode: 'record' | 'enforce';
  auth: string[];
}

interface HostResponse {
  onValidated?: () => void;
  input: HostInput;
  fn: string;
  reply: { results: { auth: string[] }[]; transactionData: string };
  codeData: string;
  recordedData: string;
  prepared?: string;
}

// Host calls have no transaction envelope. Bind the synthetic account/header,
// the actual host arguments and the complete CLI request independently.
function checkHostRequest(
  params: unknown,
  host: HostResponse,
  bytes: typeof moduleBytes,
  create: boolean,
  protocol: number,
  enforce: boolean,
) {
  const { fn, result } = scenario(create ? 'create' : 'upload', bytes);
  expect([27, 30]).toContain(protocol);
  expect(host.fn).toBe(encode(fn));
  expect(host.input).toStrictEqual({
    source: encode(fixture.xdrPublicKey()),
    network: sha(Buffer.from(Networks.TESTNET)).toString('base64'),
    protocol,
    mode: enforce ? 'enforce' : 'record',
    auth: enforce ? result.auth : [],
  });
  expect(host.reply.results.map((r) => r.auth)).toEqual([result.auth]);
  if (!enforce) expect(host.recordedData).toBe(host.reply.transactionData);
  // The enforcing estimate can differ. Only the original prepared data
  // belongs in the request. Return the new estimate unchanged to policy.
  let original: x.SorobanTransactionData | undefined;
  if (enforce) {
    if (!host.prepared) throw Error('Missing prepared transaction');
    const envelope = x.TransactionEnvelope.fromXdr(host.prepared, 'base64');
    if (
      envelope.type !== 'envelopeTypeTx' ||
      envelope.v1.tx.ext.type !== 'sorobanData'
    )
      throw Error('Invalid preparation');
    original = envelope.v1.tx.ext.value;
    expect(encode(original)).toBe(host.recordedData);
  }
  const transaction = encode(
    x.TransactionEnvelope.envelopeTypeTx(
      new x.TransactionV1Envelope({
        signatures: [],
        tx: new x.Transaction({
          sourceAccount: x.MuxedAccount.keyTypeEd25519(
            StrKey.decodeEd25519PublicKey(source),
          ),
          seqNum: BigInt(evidence.sequence) + 1n,
          fee: Number(
            BigInt(evidence.baseFeeStroops) + (original?.resourceFee ?? 0n),
          ),
          memo: x.Memo.memoNone(),
          cond: x.Preconditions.precondTime(
            new x.TimeBounds({ minTime: 1000n, maxTime: 1060n }),
          ),
          operations: [
            new x.Operation({
              sourceAccount: null,
              body: x.OperationBody.invokeHostFunction(
                new x.InvokeHostFunctionOp({
                  hostFunction: fn,
                  auth: host.input.auth.map((a) =>
                    x.SorobanAuthorizationEntry.fromXdr(a, 'base64'),
                  ),
                }),
              ),
            }),
          ],
          ext: original
            ? x.TransactionExt.sorobanData(original)
            : x.TransactionExt.v0(),
        }),
      }),
    ),
  );
  if (enforce) expect(host.prepared).toBe(transaction);
  expect(params).toStrictEqual(
    enforce ? { transaction, authMode: 'enforce' } : { transaction },
  );
}

function mockRpc(
  bytes = moduleBytes,
  change = '',
  time = 1000,
  protocol = 27,
  enforce = false,
  host?: HostResponse,
  passes?: [HostResponse, HostResponse],
  balance?: bigint,
) {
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
    balance: balance ?? (host ? 100000000n : 10000600n),
    seqNum: 9007199254740993n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: '',
    thresholds: Uint8Array.of(1, 1, 1, 1),
    signers: [],
    ext:
      host || change === 'v0'
        ? x.AccountEntryExt.v0()
        : x.AccountEntryExt.v1(v1),
  });
  const active = ['active', 'wrong', 'ttl', 'occupied'].includes(change);
  const { response, code, instance } = scenario(
    active ? 'create' : 'upload',
    bytes,
  );
  let simulations = 0;
  const hash = new x.Hash(sha(bytes));
  const storage = ['Admin', 'Amount', 'Count'].map(
    (name, i) =>
      new x.ScMapEntry({
        key: x.ScVal.scvVec([x.ScVal.scvSymbol(name)]),
        val: [
          new Address(source).toScVal(),
          nativeToScVal(BigInt(intent.amount), { type: 'i128' }),
          x.ScVal.scvU64(0n),
        ][i]!,
      }),
  );
  const data = active
    ? x.LedgerEntryData.contractData(
        new x.ContractDataEntry({
          ...instance.value,
          ext: x.ExtensionPoint.v0(),
          val: x.ScVal.scvContractInstance(
            new x.ScContractInstance({
              executable: x.ContractExecutable.contractExecutableWasm(hash),
              storage,
            }),
          ),
        }),
      )
    : x.LedgerEntryData.contractCode(
        new x.ContractCodeEntry({
          ext: x.ContractCodeEntryExt.v0(),
          hash,
          code: bytes,
        }),
      );
  const stateChanges = [
    {
      key: encode(active ? instance : code),
      type: 'created',
      before: null,
      after: encode(
        new x.LedgerEntry({
          data,
          lastModifiedLedgerSeq: 0,
          ext: x.LedgerEntryExt.v0(),
        }),
      ),
    },
  ];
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
            liveUntilLedgerSeq: host ? 100099 : change === 'ttl' ? 100 : 101,
            xdr: host
              ? host.codeData
              : encode(x.LedgerEntryData.contractCode(data)),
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
        const n = simulations++;
        const enforcing = enforce || n > 0;
        const sample = enforce || !n ? host : passes?.[n - 1];
        if (host) {
          if (!sample) throw Error('Unexpected host simulation');
          expect(change).toBe(active ? 'active' : '');
          expect(time).toBe(1000);
          checkHostRequest(
            params,
            passes && n ? { ...sample, prepared: params.transaction } : sample,
            bytes,
            active,
            protocol,
            enforcing,
          );
        }
        if (enforcing) expect(params.authMode).toBe('enforce');
        else expect(Object.keys(params)).toEqual(['transaction']);
        expect(
          TransactionBuilder.fromXDR(params.transaction, Networks.TESTNET)
            .signatures,
        ).toHaveLength(0);
        sample?.onValidated?.();
        if (change === 'stall') return new Promise<Response>(() => {});
        result =
          change === 'restore'
            ? { ...response, restorePreamble: {} }
            : sample
              ? sample.reply
              : { ...response, stateChanges };
      } else throw Error('Unexpected RPC');
      return Response.json({ jsonrpc: '2.0', id, result });
    }),
  );
  return {
    headerHash: sha(header.toXdr()).toString('hex'),
    previousHash: '00'.repeat(32),
    accountHash: createHash('sha256')
      .update(account.toXdr())
      .update('98')
      .digest('hex'),
  };
}

export {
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
};
