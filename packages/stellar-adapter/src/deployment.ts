import { isDeepStrictEqual } from 'node:util';
import {
  checkPaymentIntent,
  deploymentProtocol,
} from '../../deployment-policy.mjs';
import { createHash } from 'node:crypto';
import {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import {
  validatedHeader,
  ledgerBatch,
  observeCreation,
  request,
  validClassicAddress,
} from './accounts.js';

type OperationKind = 'create' | 'upload';
interface Intent {
  version: 'sr006-1';
  contract: 'payment';
  network: 'testnet';
  source: string;
  admin: string;
  amount: string;
  expectedAddress: string;
  salt: string;
  wasmHash: string;
  maxFeeStroops: string;
  maxResourceFee: string;
  maxInstructions: string;
  maxDiskReadBytes: string;
  maxWriteBytes: string;
  validitySeconds: string;
}
interface Input {
  version?: string;
  preparation?:
    | {
        algorithm: 'record-enforce-freeze-1';
        draftHash: string;
        recordingData: string;
        candidateHash: string;
        effects: string;
        verification: string;
      }
    | undefined;
  intent: Intent;
  operation: OperationKind;
  source: { sequence: string; baseFeeStroops: string; ledger: number };
  minTime: number;
  maxTime: number;
  observation: {
    anchor?:
      | { headerHash: string; previousHash: string; accountHash: string }
      | undefined;
    protocol: number;
    ledger: number;
    code: 'active' | 'missing';
    instance: 'missing';
  };
}
function check(value: unknown): asserts value {
  if (!value) throw new Error('Deployment policy rejected evidence.');
}
function object(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}
const sha = (v: string | Uint8Array) => createHash('sha256').update(v).digest();
const encode = (x: { toXdr(format: 'base64'): string }) => x.toXdr('base64');
const hex = (s: string) => {
  check(/^[a-f0-9]{64}$/.test(s));
  return Buffer.from(s, 'hex');
};

function preimage(source: string, salt: string) {
  return xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: new Address(source).toScAddress(),
      salt: hex(salt),
    }),
  );
}
export function deploymentAddress(source: string, salt: string) {
  check(validClassicAddress(source));
  const network = sha(Networks.TESTNET);
  const payload = xdr.HashIdPreimage.envelopeTypeContractId(
    new xdr.HashIdPreimageContractId({
      networkId: new xdr.Hash(network),
      contractIdPreimage: preimage(source, salt),
    }),
  );
  // Independent XDR layout for ENVELOPE_TYPE_CONTRACT_ID and an Ed25519 account.
  const raw = Buffer.concat([
    Buffer.from([0, 0, 0, 8]),
    network,
    Buffer.alloc(12),
    StrKey.decodeEd25519PublicKey(source),
    hex(salt),
  ]);
  check(raw.equals(payload.toXdr()));
  return StrKey.encodeContract(sha(raw));
}
function keys(i: Intent) {
  return {
    code: xdr.LedgerKey.contractCode(
      new xdr.LedgerKeyContractCode({ hash: new xdr.Hash(hex(i.wasmHash)) }),
    ),
    instance: xdr.LedgerKey.contractData(
      new xdr.LedgerKeyContractData({
        contract: new Address(i.expectedAddress).toScAddress(),
        key: xdr.ScVal.scvLedgerKeyContractInstance(),
        durability: xdr.ContractDataDurability.persistent,
      }),
    ),
  };
}
export async function observeDeployment(i: Intent, signal: AbortSignal) {
  checkPaymentIntent(i);
  check(deploymentAddress(i.source, i.salt) === i.expectedAddress);
  const k = keys(i);
  const {
    source,
    headerHash,
    previousHash,
    accountHash,
    deploymentProtocol: observed,
  } = await observeCreation(i.source, undefined, signal, undefined, true);
  const batch = await ledgerBatch(
    [encode(k.instance), encode(k.code)],
    signal,
    true,
  );
  const protocol = deploymentProtocol(observed);
  check(batch.protocol === protocol && batch.ledger === source.ledger);
  const code = batch.decoded.get(encode(k.code));
  if (code) {
    check(
      code.data.type === 'contractCode' &&
        code.liveUntilLedgerSeq !== null &&
        code.liveUntilLedgerSeq > source.ledger,
    );
    const wasm = code.data.value;
    check(
      hex(i.wasmHash).equals(wasm.hash.toBytes()) &&
        sha(wasm.code).equals(hex(i.wasmHash)) &&
        WebAssembly.validate(Uint8Array.from(wasm.code)),
    );
  }
  const row = batch.decoded.get(encode(k.instance));
  if (row) {
    check(row.data.type === 'contractData');
    const d = row.data.value;
    check(
      encode(d.contract) === encode(k.instance.value.contract) &&
        d.key.type === 'scvLedgerKeyContractInstance' &&
        d.durability === xdr.ContractDataDurability.persistent &&
        d.val.type === 'scvContractInstance',
    );
  }
  check(accountHash);
  return {
    source,
    anchor: { headerHash, previousHash, accountHash },
    observation: {
      protocol,
      ledger: source.ledger,
      code: code ? 'active' : 'missing',
      instance: row ? 'occupied' : 'missing',
    },
  } as const;
}

function expected(i: Intent, kind: OperationKind, wasm?: Uint8Array) {
  checkPaymentIntent(i);
  check(deploymentAddress(i.source, i.salt) === i.expectedAddress);

  if (wasm !== undefined)
    check(
      sha(wasm).equals(hex(i.wasmHash)) &&
        WebAssembly.validate(Uint8Array.from(wasm)),
    );
  const k = keys(i);
  if (kind === 'upload') {
    check(wasm);
    return {
      op: Operation.uploadContractWasm({ wasm }),
      func: xdr.HostFunction.hostFunctionTypeUploadContractWasm(wasm),
      auth: [],
      result: xdr.ScVal.scvBytes(hex(i.wasmHash)),
      reads: [],
      write: k.code,
    };
  }
  check(kind === 'create');
  const args = [
    new Address(i.admin).toScVal(),
    nativeToScVal(BigInt(i.amount), { type: 'i128' }),
  ];
  const op = Operation.createCustomContract({
    address: new Address(i.source),
    salt: hex(i.salt),
    wasmHash: hex(i.wasmHash),
    constructorArgs: args,
  });
  const create = new xdr.CreateContractArgsV2({
    contractIdPreimage: preimage(i.source, i.salt),
    executable: xdr.ContractExecutable.contractExecutableWasm(
      new xdr.Hash(hex(i.wasmHash)),
    ),
    constructorArgs: args,
  });
  const child = new xdr.SorobanAuthorizedInvocation({
    function:
      xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
        new xdr.InvokeContractArgs({
          contractAddress: new Address(i.expectedAddress).toScAddress(),
          functionName: '__constructor',
          args,
        }),
      ),
    subInvocations: [],
  });
  const auth = [
    new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function:
          xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
            create,
          ),
        subInvocations: [child],
      }),
    }),
  ];
  return {
    op,
    func: xdr.HostFunction.hostFunctionTypeCreateContractV2(create),
    auth,
    result: new Address(i.expectedAddress).toScVal(),
    reads: [k.code],
    write: k.instance,
  };
}

export function draft(input: Input, wasm: Uint8Array) {
  const { intent: i, source, operation, minTime, maxTime, observation } = input;
  deploymentProtocol(observation.protocol);
  check(
    observation.ledger === source.ledger &&
      observation.instance === 'missing' &&
      observation.code === (operation === 'create' ? 'active' : 'missing'),
  );
  check(
    maxTime === minTime + Number(i.validitySeconds) &&
      minTime > 0 &&
      maxTime <= 4294967295,
  );
  check(wasm instanceof Uint8Array);
  const policy = expected(i, operation, wasm);
  const tx = new TransactionBuilder(new Account(i.source, source.sequence), {
    fee: source.baseFeeStroops,
    networkPassphrase: Networks.TESTNET,
    timebounds: { minTime, maxTime },
  })
    .addOperation(policy.op)
    .build();
  const draftEnvelope = envelope(tx.toXDR());
  check(
    !draftEnvelope.signatures.length &&
      encode(draftEnvelope.tx) === encode(body(input, policy)),
  );
  return { policy, tx };
}

function resources(
  input: Input,
  policy: ReturnType<typeof expected>,
  text: string,
) {
  const data = xdr.SorobanTransactionData.fromXdr(text, 'base64');
  check(
    encode(data) === text &&
      (data.ext.type === 'v0' ||
        data.ext.resourceExt.archivedSorobanEntries.length === 0),
  );
  const { resourceFee, resources: r } = data;
  const i = input.intent;
  check(
    resourceFee > 0n &&
      resourceFee <= BigInt(i.maxResourceFee) &&
      resourceFee + BigInt(input.source.baseFeeStroops) <=
        BigInt(i.maxFeeStroops),
  );
  check(
    r.instructions > 0 &&
      r.instructions <= Number(i.maxInstructions) &&
      r.diskReadBytes <= Number(i.maxDiskReadBytes) &&
      r.writeBytes > 0 &&
      r.writeBytes <= Number(i.maxWriteBytes),
  );
  check(
    encode(r.footprint) ===
      encode(
        new xdr.LedgerFootprint({
          readOnly: policy.reads,
          readWrite: [policy.write],
        }),
      ),
  );
  return data;
}

// Reconstruct the exact v1 body independently of the SDK assembly routine.
function body(
  input: Input,
  policy: ReturnType<typeof expected>,
  data?: xdr.SorobanTransactionData,
) {
  const { intent: i, source, minTime, maxTime } = input;
  const op = new xdr.Operation({
    sourceAccount: null,
    body: xdr.OperationBody.invokeHostFunction(
      new xdr.InvokeHostFunctionOp({
        hostFunction: policy.func,
        auth: data ? policy.auth : [],
      }),
    ),
  });
  return new xdr.Transaction({
    sourceAccount: xdr.MuxedAccount.keyTypeEd25519(
      StrKey.decodeEd25519PublicKey(i.source),
    ),
    seqNum: BigInt(source.sequence) + 1n,
    fee: Number(BigInt(source.baseFeeStroops) + (data?.resourceFee ?? 0n)),
    memo: xdr.Memo.memoNone(),
    cond: xdr.Preconditions.precondTime(
      new xdr.TimeBounds({
        minTime: BigInt(minTime),
        maxTime: BigInt(maxTime),
      }),
    ),
    operations: [op],
    ext: data ? xdr.TransactionExt.sorobanData(data) : xdr.TransactionExt.v0(),
  });
}

function envelope(text: string) {
  check(text.length <= 512 * 1024);
  const e = xdr.TransactionEnvelope.fromXdr(text, 'base64');
  check(encode(e) === text && e.type === 'envelopeTypeTx');
  return e.v1;
}
function hashOf(tx: xdr.Transaction) {
  return sha(
    Buffer.concat([
      sha(Networks.TESTNET),
      Buffer.from([0, 0, 0, 2]),
      tx.toXdr(),
    ]),
  );
}

export function assembleDeployment(
  input: Input,
  wasm: Uint8Array,
  response: unknown,
) {
  const { tx, policy } = draft(input, wasm);
  return assemble(
    input,
    tx,
    policy,
    simulation(input, policy, wasm, response, false),
  );
}
function assemble(
  input: Input,
  tx: ReturnType<typeof draft>['tx'],
  policy: ReturnType<typeof expected>,
  {
    latestLedger,
    transactionData,
    minResourceFee,
    auth,
    data,
  }: ReturnType<typeof simulation>,
) {
  const assembled = rpc
    .assembleTransaction(tx, {
      id: 'deployment',
      latestLedger,
      transactionData,
      minResourceFee,
      results: [{ auth, xdr: encode(policy.result) }],
    })
    .build();
  const unsignedXdr = assembled.toXDR();
  const actual = envelope(unsignedXdr);
  const target = body(input, policy, data);
  check(
    actual.signatures.length === 0 &&
      encode(actual.tx) === encode(target) &&
      hashOf(target).equals(assembled.hash()),
  );
  return { transactionData, unsignedXdr, hash: hashOf(target).toString('hex') };
}

function initialized(input: Input, instance: xdr.ScContractInstance) {
  const storage = instance.storage;
  const fields = [
    ['Admin', new Address(input.intent.admin).toScVal()],
    ['Amount', nativeToScVal(BigInt(input.intent.amount), { type: 'i128' })],
    ['Count', xdr.ScVal.scvU64(0n)],
  ] as const;
  if (!storage || storage.length !== fields.length) return false;
  for (const [name, value] of fields) {
    const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name)]);
    if (
      !storage.some(
        (pair) =>
          encode(pair.key) === encode(key) &&
          encode(pair.val) === encode(value),
      )
    )
      return false;
  }

  return true;
}
function simulation(
  input: Input,
  policy: ReturnType<typeof expected>,
  wasm: Uint8Array,
  response: unknown,
  enforce: boolean,
) {
  check(
    object(response) &&
      Object.keys(response).every((k) =>
        [
          'latestLedger',
          'transactionData',
          'minResourceFee',
          'results',
          'events',
          'stateChanges',
        ].includes(k),
      ),
  );
  const {
    latestLedger,
    transactionData,
    minResourceFee,
    results,
    events,
    stateChanges,
  } = response;
  check(
    latestLedger === input.source.ledger && typeof transactionData === 'string',
  );
  const data = resources(input, policy, transactionData);
  check(minResourceFee === String(data.resourceFee));
  check(Array.isArray(results) && results.length === 1);
  const row: unknown = results[0];
  check(
    object(row) &&
      Object.keys(row).every((k) => k === 'auth' || k === 'xdr') &&
      row.xdr === encode(policy.result),
  );
  const auth = policy.auth.map(encode);
  check(
    (enforce &&
      (row.auth === undefined ||
        (Array.isArray(row.auth) && row.auth.length === 0))) ||
      JSON.stringify(row.auth === undefined ? [] : row.auth) ===
        JSON.stringify(auth),
  );
  if (events !== undefined) {
    check(Array.isArray(events) && events.length <= 64);
    for (const event of events) {
      check(typeof event === 'string');
      const d = xdr.DiagnosticEvent.fromXdr(event, 'base64');
      // Neither reviewed operation publishes application events.
      check(
        encode(d) === event &&
          d.inSuccessfulContractCall &&
          (d.event.type === xdr.ContractEventType.diagnostic ||
            d.event.type === xdr.ContractEventType.system),
      );
    }
  }
  let effects: string | undefined;
  if (stateChanges !== undefined) {
    check(Array.isArray(stateChanges) && stateChanges.length === 1);
    const change: unknown = stateChanges[0];
    check(
      object(change) &&
        change.type === 'created' &&
        change.key === encode(policy.write) &&
        Object.keys(change).every((k) =>
          ['type', 'key', 'before', 'after'].includes(k),
        ) &&
        (change.before === undefined || change.before === null) &&
        typeof change.after === 'string',
    );
    const after = xdr.LedgerEntry.fromXdr(change.after, 'base64');
    check(encode(after) === change.after);
    verifyEffect(input, after.data, wasm);
    if (input.version === 'sr006-prepared-3') {
      check(
        after.ext.type === 'v0' &&
          after.lastModifiedLedgerSeq === 0 &&
          data.ext.type === 'v0',
      );
      check(JSON.stringify(row.auth ?? []) === JSON.stringify(auth));
      effects = sha(
        JSON.stringify([
          row.xdr,
          auth,
          events ?? [],
          change.type,
          change.key,
          change.after,
        ]),
      ).toString('hex');
    }
  }
  check(input.version !== 'sr006-prepared-3' || effects);
  return {
    latestLedger,
    transactionData,
    minResourceFee,
    auth,
    row,
    data,
    effects,
  };
}
function verifyEffect(
  input: Input,
  entry: xdr.LedgerEntryData,
  wasm?: Uint8Array,
) {
  if (input.operation === 'upload') {
    check(
      entry.type === 'contractCode' &&
        hex(input.intent.wasmHash).equals(entry.value.hash.toBytes()) &&
        sha(entry.value.code).equals(hex(input.intent.wasmHash)) &&
        (!wasm || Buffer.from(wasm).equals(entry.value.code)),
    );
  } else {
    check(
      entry.type === 'contractData' &&
        entry.value.val.type === 'scvContractInstance' &&
        encode(entry.value.contract) ===
          encode(new Address(input.intent.expectedAddress).toScAddress()) &&
        entry.value.key.type === 'scvLedgerKeyContractInstance' &&
        entry.value.durability === xdr.ContractDataDurability.persistent,
    );
    // The reviewed constructor writes only these three instance keys.
    check(initialized(input, entry.value.val.instance));
    const executable = entry.value.val.instance.executable;
    check(
      executable.type === 'contractExecutableWasm' &&
        hex(input.intent.wasmHash).equals(executable.wasmHash.toBytes()),
    );
  }
}
// Only a newly created resource and its own TTL are supported.
export function verifyChanges(
  p: Prepared,
  ledger: number,
  changes: xdr.LedgerEntryChange[],
) {
  const k = keys(p.intent);
  const write = p.operation === 'upload' ? k.code : k.instance;
  let resource = false,
    lifetime = false;
  for (const change of changes) {
    check(
      change.type === 'ledgerEntryCreated' &&
        change.created.lastModifiedLedgerSeq === ledger &&
        change.created.ext.type === 'v0',
    );
    const data = change.created.data;
    if (data.type === 'ttl') {
      check(
        !lifetime &&
          sha(write.toXdr()).equals(data.value.keyHash.toBytes()) &&
          data.value.liveUntilLedgerSeq > ledger,
      );
      lifetime = true;
    } else {
      check(!resource);
      verifyEffect(p, data);
      resource = true;
    }
  }
  check(resource && lifetime);
}
// Both footprints are checked against the operation, including key order and permissions.
function compatible(
  record: xdr.SorobanTransactionData,
  final: xdr.SorobanTransactionData,
) {
  check(
    record.ext.type === 'v0' &&
      final.ext.type === 'v0' &&
      record.resources.diskReadBytes === final.resources.diskReadBytes &&
      record.resources.writeBytes === final.resources.writeBytes,
  );
}

function proof(
  input: Input,
  draftHash: string,
  recordingData: string,
  candidateHash: string,
  effects: string,
  finalHash: string,
) {
  const anchor = input.observation.anchor;
  check(
    anchor &&
      [
        anchor.headerHash,
        anchor.previousHash,
        anchor.accountHash,
        effects,
      ].every((v) => /^[0-9a-f]{64}$/.test(v)),
  );
  const algorithm = 'record-enforce-freeze-1' as const;
  const verification = sha(
    JSON.stringify([
      algorithm,
      input.observation.protocol,
      input.source.ledger,
      anchor.headerHash,
      anchor.previousHash,
      anchor.accountHash,
      draftHash,
      recordingData,
      candidateHash,
      effects,
      finalHash,
    ]),
  ).toString('hex');
  return {
    algorithm,
    draftHash,
    recordingData,
    candidateHash,
    effects,
    verification,
  };
}

function verifyProof(p: Prepared, policy: ReturnType<typeof expected>) {
  if (p.version !== 'sr006-prepared-3') {
    check(
      (p.version === undefined || p.version === 'sr006-prepared-2') &&
        !p.preparation,
    );
    return;
  }
  const evidence = p.preparation;
  check(evidence);
  const recorded = resources(p, policy, evidence.recordingData);
  compatible(recorded, resources(p, policy, p.transactionData));
  check(
    isDeepStrictEqual(
      evidence,
      proof(
        p,
        hashOf(body(p, policy)).toString('hex'),
        evidence.recordingData,
        hashOf(body(p, policy, recorded)).toString('hex'),
        evidence.effects,
        p.hash,
      ),
    ),
  );
}

export async function simulateDeployment(
  original: Input & {
    source: {
      closeTime: number;
      balanceStroops: string;
      baseReserveStroops: string;
      address: string;
      masterWeight: number;
      low: number;
      medium: number;
      subentries: number;
      extraSigners: number;
      liabilities: string;
      sponsorship: boolean;
      state: string;
    };
  },
  bytes: Uint8Array,
  parent: AbortSignal,
) {
  const signal = AbortSignal.any([parent, AbortSignal.timeout(32000)]);
  const snapshot = structuredClone(original);
  check(
    snapshot.version === 'sr006-prepared-3' &&
      !snapshot.preparation &&
      snapshot.observation.anchor,
  );
  check(
    bytes instanceof Uint8Array &&
      (snapshot.operation === 'upload' || snapshot.operation === 'create'),
  );
  const input = { ...snapshot, version: 'sr006-prepared-3' };
  const wasm = Uint8Array.from(bytes);
  const { source: s, intent: i } = input;
  check(
    [
      i.maxFeeStroops,
      i.maxInstructions,
      i.maxWriteBytes,
      i.maxDiskReadBytes,
      i.maxResourceFee,
      i.validitySeconds,
      s.baseFeeStroops,
      s.baseReserveStroops,
    ].every(
      (v) =>
        typeof v === 'string' &&
        /^[1-9][0-9]{0,9}$/.test(v) &&
        BigInt(v) <= 4294967295n,
    ),
  );
  check(
    Number(i.validitySeconds) >= 30 &&
      Number(i.validitySeconds) <= 300 &&
      Number.isSafeInteger(input.minTime) &&
      Number.isSafeInteger(s.closeTime) &&
      Number.isSafeInteger(s.ledger) &&
      s.ledger > 0 &&
      /^(0|[1-9][0-9]{0,18})$/.test(s.sequence),
  );
  const { tx, policy } = draft(input, wasm);
  check(
    s.address === i.source &&
      s.state === 'present' &&
      s.masterWeight >= Math.max(1, s.low, s.medium) &&
      s.extraSigners === 0 &&
      s.subentries === 0 &&
      s.liabilities === '0' &&
      s.sponsorship === false &&
      BigInt(s.sequence) < 9223372036854775807n &&
      BigInt(s.baseFeeStroops) > 0n &&
      BigInt(s.baseFeeStroops) < BigInt(i.maxFeeStroops) &&
      BigInt(s.baseReserveStroops) > 0n &&
      BigInt(s.balanceStroops) >=
        2n * BigInt(s.baseReserveStroops) + BigInt(i.maxFeeStroops),
  );
  function fresh() {
    signal.throwIfAborted();
    const now = Math.floor(Date.now() / 1000);
    check(
      now >= input.minTime &&
        now < input.maxTime &&
        s.closeTime <= input.minTime &&
        now - s.closeTime <= 30 &&
        isDeepStrictEqual(snapshot, structuredClone(original)) &&
        Buffer.from(bytes).equals(wasm),
    );
  }
  fresh();
  const identity = await request('getNetwork', undefined, signal);
  check(
    identity.passphrase === Networks.TESTNET &&
      (identity.protocolVersion === input.observation.protocol ||
        identity.protocolVersion === String(input.observation.protocol)),
  );
  async function estimate(transaction: string, enforce: boolean) {
    fresh();
    const reply = await request(
      'simulateTransaction',
      transaction,
      signal,
      enforce ? 'enforce' : undefined,
    );
    fresh();
    const verified = simulation(input, policy, wasm, reply, enforce);
    const { effects, data } = verified;
    check(effects);
    // Always assemble from the bare draft. Never add a resource fee to a previous total.
    const independent = draft(input, wasm);
    return {
      assembled: assemble(input, independent.tx, independent.policy, verified),
      effects,
      data,
    };
  }
  const record = await estimate(tx.toXDR(), false);
  const candidate = await estimate(record.assembled.unsignedXdr, true);
  compatible(record.data, candidate.data);
  check(candidate.effects === record.effects);
  const final = await estimate(candidate.assembled.unsignedXdr, true);
  check(
    final.effects === candidate.effects &&
      isDeepStrictEqual(final.assembled, candidate.assembled),
  );
  const last = await observeDeployment(i, signal);
  fresh();
  const { anchor, ...observed } = input.observation;
  check(
    isDeepStrictEqual(structuredClone(last.source), s) &&
      isDeepStrictEqual(
        structuredClone(last.observation),
        structuredClone(observed),
      ) &&
      isDeepStrictEqual(structuredClone(last.anchor), anchor),
  );

  const preparation = proof(
    input,
    Buffer.from(tx.hash()).toString('hex'),
    record.assembled.transactionData,
    record.assembled.hash,
    final.effects,
    final.assembled.hash,
  );
  const prepared = { ...final.assembled, preparation };
  validateDeployment({ ...input, ...prepared });
  fresh();
  return prepared;
}
export type Prepared = Input & {
  transactionData: string;
  unsignedXdr: string;
  hash: string;
};
export function validateDeployment(p: Prepared) {
  deploymentProtocol(p.observation.protocol);
  const original = envelope(p.unsignedXdr);
  const op = original.tx.operations[0]?.body;
  check(op?.type === 'invokeHostFunction');
  const f = op.value.hostFunction;
  const policy = expected(
    p.intent,
    p.operation,
    f.type === 'hostFunctionTypeUploadContractWasm' ? f.wasm : undefined,
  );
  verifyProof(p, policy);
  const target = body(p, policy, resources(p, policy, p.transactionData));
  check(
    !original.signatures.length &&
      encode(original.tx) === encode(target) &&
      hashOf(target).toString('hex') === p.hash,
  );
  return policy.result;
}
export async function deploymentNetwork(p: Prepared, signal: AbortSignal) {
  const identity = await request('getNetwork', undefined, signal);
  const protocol = deploymentProtocol(p.observation.protocol);
  check(
    identity.passphrase === Networks.TESTNET &&
      (identity.protocolVersion === protocol ||
        identity.protocolVersion === String(protocol)),
  );
}
export async function recheckDeployment(
  p: Prepared,
  wasm: Uint8Array,
  signed: string,
  signal: AbortSignal,
) {
  verifyDeployment(p, wasm, signed);
  const fresh = await observeDeployment(p.intent, signal);
  check(
    fresh.observation.protocol === p.observation.protocol &&
      fresh.observation.instance === 'missing' &&
      fresh.observation.code === p.observation.code,
  );
  await deploymentNetwork(p, signal);
  const reply = await request(
    'simulateTransaction',
    p.unsignedXdr,
    signal,
    'enforce',
  );
  const checked = simulation(
    { ...p, source: fresh.source },
    expected(p.intent, p.operation, wasm),
    wasm,
    reply,
    true,
  );
  check(
    checked.transactionData === p.transactionData &&
      checked.effects === p.preparation?.effects,
  );
  signal.throwIfAborted();
  return fresh;
}
export async function deploymentEffects(
  p: Prepared,
  ledger: number,
  signal: AbortSignal,
) {
  validateDeployment(p);
  const k = keys(p.intent);
  const batch = await ledgerBatch(
    [encode(k.code), encode(k.instance)],
    signal,
    true,
  );
  check(batch.protocol === p.observation.protocol && batch.ledger >= ledger);
  const header = validatedHeader(
    await request('getLatestLedger', undefined, signal),
    batch.protocol,
    true,
  );
  const age = Math.floor(Date.now() / 1000) - Number(header.scpValue.closeTime);
  check(header.ledgerSeq === batch.ledger && age >= 0 && age <= 30);
  const code = batch.decoded.get(encode(k.code)),
    row = batch.decoded.get(encode(k.instance));
  const hash = hex(p.intent.wasmHash);
  const currentCode = !code
    ? 'absent'
    : code.data.type !== 'contractCode' ||
        !hash.equals(code.data.value.hash.toBytes()) ||
        !sha(code.data.value.code).equals(hash)
      ? 'mismatch'
      : !code.liveUntilLedgerSeq || code.liveUntilLedgerSeq <= batch.ledger
        ? 'lifetime-unverified'
        : 'verified';
  let currentInstance = 'absent',
    initialization = 'unverified';
  if (row) {
    currentInstance = 'mismatch';
    if (row.data.type === 'contractData') {
      const d = row.data.value;
      if (
        encode(d.contract) === encode(k.instance.value.contract) &&
        d.key.type === 'scvLedgerKeyContractInstance' &&
        d.durability === xdr.ContractDataDurability.persistent &&
        d.val.type === 'scvContractInstance'
      ) {
        const instance = d.val.instance,
          e = instance.executable;
        if (
          e.type === 'contractExecutableWasm' &&
          hash.equals(e.wasmHash.toBytes())
        ) {
          currentInstance =
            row.liveUntilLedgerSeq && row.liveUntilLedgerSeq > batch.ledger
              ? 'verified'
              : 'lifetime-unverified';
          if (
            p.operation === 'create' &&
            currentInstance === 'verified' &&
            currentCode === 'verified'
          )
            initialization = initialized(p, instance)
              ? 'matches-constructor'
              : 'different-or-changed';
        }
      }
    }
  }
  return {
    ledger: batch.ledger,
    currentCode,
    currentInstance,
    initialization,
    codeLiveUntil: code?.liveUntilLedgerSeq ?? null,
    instanceLiveUntil: row?.liveUntilLedgerSeq ?? null,
  };
}
export function verifyDeployment(
  input: Input & { transactionData: string; unsignedXdr: string; hash: string },
  wasm: Uint8Array,
  signed: string,
) {
  const { policy } = draft(input, wasm);
  verifyProof(input, policy);
  const target = body(
    input,
    policy,
    resources(input, policy, input.transactionData),
  );
  const original = envelope(input.unsignedXdr),
    actual = envelope(signed);
  check(
    !original.signatures.length &&
      actual.signatures.length === 1 &&
      encode(original.tx) === encode(target) &&
      encode(actual.tx) === encode(target),
  );
  const key = Keypair.fromPublicKey(input.intent.source);
  const sig = actual.signatures[0];
  const digest = hashOf(target);
  check(
    digest.toString('hex') === input.hash &&
      sig &&
      sig.signature.toBytes().length === 64 &&
      Buffer.from(sig.hint.toBytes()).equals(key.signatureHint()) &&
      key.verify(digest, sig.signature),
  );
}
