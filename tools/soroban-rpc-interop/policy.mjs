import assert from 'node:assert/strict';
import { URL } from 'node:url';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const sdk = createRequire(
  new URL('../../packages/stellar-adapter/package.json', import.meta.url),
)('@stellar/stellar-sdk');
const {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  xdr: x,
} = sdk;
export { x };
export const digest =
  'a36e8f4899c1259cf994e77bc9cd814db2a6718b487b195f8f477f39a78a625b';
export const hash = (b) => createHash('sha256').update(b).digest('hex');
export const enc = (v) => v.toXdr('base64');
export function decode(type, s) {
  assert(typeof s === 'string' && s.length > 0 && s.length <= 131072);
  const value = x[type].fromXdr(s, 'base64');
  assert.equal(enc(value), s);
  return value;
}
export function payment(bytes) {
  assert.equal(bytes.length, 4336);
  assert.equal(hash(bytes), digest);
  return bytes;
}
export function fixture(passphrase, wasm) {
  assert(
    !Object.values(Networks).includes(passphrase) &&
      /^SR4-[a-f0-9]{64}$/.test(passphrase),
  );
  const network = hash(passphrase),
    id = Buffer.from(network, 'hex');
  // Core derives the disposable genesis root from the private network ID.
  const source = Keypair.fromRawEd25519Seed(id).publicKey();
  const account = x.LedgerKey.account(
    new x.LedgerKeyAccount({
      accountId: Keypair.fromPublicKey(source).xdrPublicKey(),
    }),
  );
  const moduleHash = Buffer.from(hash(wasm), 'hex');
  const code = x.LedgerKey.contractCode(
    new x.LedgerKeyContractCode({ hash: new x.Hash(moduleHash) }),
  );
  const salt = Buffer.alloc(32, 4);
  const preimage = x.ContractIdPreimage.contractIdPreimageFromAddress(
    new x.ContractIdPreimageFromAddress({
      address: new Address(source).toScAddress(),
      salt,
    }),
  );
  const payload = x.HashIdPreimage.envelopeTypeContractId(
    new x.HashIdPreimageContractId({
      networkId: new x.Hash(id),
      contractIdPreimage: preimage,
    }),
  );
  const raw = Buffer.concat([
    Buffer.from([0, 0, 0, 8]),
    id,
    Buffer.alloc(12),
    StrKey.decodeEd25519PublicKey(source),
    salt,
  ]);
  assert(raw.equals(payload.toXdr()));
  const address = StrKey.encodeContract(Buffer.from(hash(raw), 'hex'));
  const instance = x.LedgerKey.contractData(
    new x.LedgerKeyContractData({
      contract: new Address(address).toScAddress(),
      key: x.ScVal.scvLedgerKeyContractInstance(),
      durability: x.ContractDataDurability.persistent,
    }),
  );
  const args = [
    new Address(source).toScVal(),
    nativeToScVal(9007199254740993n, { type: 'i128' }),
  ];
  const create = new x.CreateContractArgsV2({
    contractIdPreimage: preimage,
    executable: x.ContractExecutable.contractExecutableWasm(
      new x.Hash(moduleHash),
    ),
    constructorArgs: args,
  });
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
  const auth = new x.SorobanAuthorizationEntry({
    credentials: x.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: new x.SorobanAuthorizedInvocation({
      function:
        x.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeCreateContractV2HostFn(
          create,
        ),
      subInvocations: [child],
    }),
  });
  const config = [0, 1, 2, 3, 4, 5, 10].map((n) =>
    x.LedgerKey.configSetting(
      new x.LedgerKeyConfigSetting({
        configSettingId: x.ConfigSettingId.fromValue(n),
      }),
    ),
  );
  return {
    passphrase,
    network,
    source,
    wasm,
    account,
    code,
    instance,
    address,
    salt,
    args,
    auth,
    config,
    keys: [account, code, instance, ...config].map(enc),
    upload: x.HostFunction.hostFunctionTypeUploadContractWasm(wasm),
    create: x.HostFunction.hostFunctionTypeCreateContractV2(create),
  };
}
export function checkAuth(f, kind, entries) {
  assert.deepEqual(
    entries === undefined ? [] : entries,
    kind === 'upload' ? [] : [enc(f.auth)],
  );
}
export function sourcePolicy(f, account) {
  assert.equal(enc(account.accountId), enc(f.account.value.accountId));
  assert(
    account.inflationDest === null &&
      account.homeDomain.toStringStrict() === '',
  );
  assert.equal(account.seqNum, 0n);
  assert.equal(account.balance, 1000000000000000000n);
  assert(account.balance >= 2n * 5000000n + 1100000n);
  assert.equal(account.numSubEntries, 0);
  assert.equal(account.signers.length, 0);
  assert.equal(account.flags, 0);
  assert.equal(account.ext.type, 'v0');
  assert.deepEqual([...account.thresholds.toBytes()], [1, 0, 0, 0]);
}
export function entries(f, ledger, reply, at) {
  assert.equal(reply.latestLedger, ledger);
  assert.deepEqual(
    reply.entries.map((e) => e.key),
    [f.keys[0], ...f.keys.slice(3)],
  );
  assert.deepEqual(Object.keys(reply).sort(), ['entries', 'latestLedger']);
  return reply.entries.map((row, i) => {
    assert.deepEqual(Object.keys(row).sort(), [
      'extXdr',
      'key',
      'lastModifiedLedgerSeq',
      'xdr',
    ]);
    const data = decode('LedgerEntryData', row.xdr);
    assert(
      Number.isInteger(row.lastModifiedLedgerSeq) &&
        row.lastModifiedLedgerSeq > 0 &&
        row.lastModifiedLedgerSeq <= ledger,
    );
    assert.equal(decode('LedgerEntryExt', row.extXdr).type, 'v0');
    if (!i) {
      assert.equal(data.type, 'account');
      sourcePolicy(f, data.account);
    } else {
      at?.('configuration');
      assert.equal(data.type, 'configSetting');
      assert.equal(
        data.configSetting.type,
        f.config[i - 1].value.configSettingId.name,
      );
      const v = data.configSetting.value;
      if (i === 1) assert.equal(v, 128000);
      if (i === 2)
        assert(
          v.txMaxInstructions >= 50000000n &&
            v.feeRatePerInstructionsIncrement === 100n,
        );
      if (i === 3)
        assert(v.txMaxWriteBytes >= 65536 && v.feeWriteLedgerEntry === 20000n);
      if (i === 4) assert.equal(v.feeHistorical1Kb, 100n);
      if (i === 5) assert.equal(v.feeContractEvents1Kb, 200n);
      if (i === 6) assert.equal(v.feeTxSize1Kb, 2000n);
      if (i === 7)
        assert(v.minPersistentTtl > 0 && v.minPersistentTtl <= v.maxEntryTtl);
    }
    return {
      key: row.key,
      xdr: row.xdr,
      extXdr: row.extXdr,
      lastModifiedLedgerSeq: row.lastModifiedLedgerSeq,
    };
  });
}
export function resources(f, wire, fee) {
  const data = decode('SorobanTransactionData', wire),
    r = data.resources;
  assert.equal(data.ext.type, 'v0');
  assert.equal(String(data.resourceFee), fee);
  assert(
    data.resourceFee > 0n &&
      data.resourceFee <= 1000000n &&
      100n + data.resourceFee <= 1100000n,
  );
  assert(
    r.instructions > 0 &&
      r.instructions <= 50000000 &&
      r.diskReadBytes <= 65536 &&
      r.writeBytes > 0 &&
      r.writeBytes <= 65536,
  );
  assert.deepEqual(r.footprint.readOnly, []);
  assert.deepEqual(r.footprint.readWrite.map(enc), [enc(f.code)]);
  return data;
}
// Construct with SDK primitives and independently rebuild every v1 body field.
export function unsigned(
  f,
  time,
  kind = 'upload',
  estimate,
  auth = [],
  sequence = 0n,
) {
  assert(Number.isSafeInteger(time) && time > 0 && time + 180 <= 4294967295);
  const data =
    estimate && resources(f, estimate.transactionData, estimate.minResourceFee);
  assert(!data || kind === 'upload');
  const op =
    kind === 'upload'
      ? Operation.uploadContractWasm({ wasm: f.wasm })
      : Operation.createCustomContract({
          address: new Address(f.source),
          salt: f.salt,
          wasmHash: Buffer.from(hash(f.wasm), 'hex'),
          constructorArgs: f.args,
        });
  const invoke = new x.InvokeHostFunctionOp({ hostFunction: f[kind], auth });
  const expected = new x.Operation({
    sourceAccount: null,
    body: x.OperationBody.invokeHostFunction(invoke),
  });
  assert.equal(enc(op.body.invokeHostFunctionOp.hostFunction), enc(f[kind]));
  const fee = 100n + (data?.resourceFee ?? 0n);
  const builder = new TransactionBuilder(
    new Account(f.source, String(sequence)),
    {
      fee: '100',
      timebounds: { minTime: time, maxTime: time + 180 },
      networkPassphrase: f.passphrase,
    },
  );
  builder.addOperation(auth.length ? expected : op);
  if (data) builder.setSorobanData(data);
  const tx = builder.build(),
    wire = tx.toXDR(),
    e = decode('TransactionEnvelope', wire);
  const body = new x.Transaction({
    sourceAccount: x.MuxedAccount.keyTypeEd25519(
      StrKey.decodeEd25519PublicKey(f.source),
    ),
    seqNum: sequence + 1n,
    fee: Number(fee),
    memo: x.Memo.memoNone(),
    cond: x.Preconditions.precondTime(
      new x.TimeBounds({ minTime: BigInt(time), maxTime: BigInt(time + 180) }),
    ),
    operations: [expected],
    ext: data ? x.TransactionExt.sorobanData(data) : x.TransactionExt.v0(),
  });
  assert.equal(e.type, 'envelopeTypeTx');
  assert.equal(e.v1.signatures.length, 0);
  assert.equal(enc(e.v1.tx), enc(body));
  const bodyHash = hash(
    Buffer.concat([
      Buffer.from(f.network, 'hex'),
      Buffer.from([0, 0, 0, 2]),
      body.toXdr(),
    ]),
  );
  assert.equal(Buffer.from(tx.hash()).toString('hex'), bodyHash);
  return {
    wire,
    bodyHash,
    unsignedBodyDigest: hash(body.toXdr()),
    operation: hash(expected.toXdr()),
    total: String(fee),
    sequence: String(sequence + 1n),
    extension: body.ext.type,
  };
}
export function validate(f, ledger, r) {
  assert.equal(r.latestLedger, ledger);
  assert(
    Object.keys(r).every((k) =>
      [
        'latestLedger',
        'transactionData',
        'minResourceFee',
        'results',
        'stateChanges',
        'events',
      ].includes(k),
    ),
  );
  const data = resources(f, r.transactionData, r.minResourceFee);
  assert(Array.isArray(r.results) && Array.isArray(r.stateChanges));
  assert.equal(r.results.length, 1);
  const row = r.results[0];
  assert(Object.keys(row).every((k) => ['xdr', 'auth'].includes(k)));
  checkAuth(f, 'upload', row.auth);
  assert.equal(
    row.xdr,
    enc(x.ScVal.scvBytes(Buffer.from(hash(f.wasm), 'hex'))),
  );
  assert.equal(r.stateChanges.length, 1);
  const c = r.stateChanges[0];
  assert.deepEqual(Object.keys(c).sort(), ['after', 'before', 'key', 'type']);
  assert.equal(c.type, 'created');
  assert.equal(c.before, null);
  assert.equal(c.key, enc(f.code));
  const after = decode('LedgerEntry', c.after);
  assert.equal(after.data.type, 'contractCode');
  assert.equal(after.ext.type, 'v0');
  assert.equal(after.lastModifiedLedgerSeq, 0);
  const code = after.data.contractCode;
  assert.equal(hash(code.code), hash(f.wasm));
  assert.equal(Buffer.from(code.hash.toBytes()).toString('hex'), hash(f.wasm));
  const events = r.events === undefined ? [] : r.events;
  // No opaque diagnostics are exportable for a successful upload.
  assert.deepEqual(events, []);
  const z = data.resources;
  return {
    instructions: z.instructions,
    diskReadBytes: z.diskReadBytes,
    writeBytes: z.writeBytes,
    resourceFee: r.minResourceFee,
    baseFee: '100',
    total: String(100n + data.resourceFee),
    extension: data.ext.type,
    readOnly: z.footprint.readOnly.map(enc),
    readWrite: z.footprint.readWrite.map(enc),
    auth: row.auth === undefined ? 'omitted' : 'empty',
    contractEvents: 0,
  };
}
export function stable(first, next) {
  assert.equal(first.transactionData, next.transactionData);
  assert.equal(first.minResourceFee, next.minResourceFee);
  assert.deepEqual(first.results, next.results);
  assert.deepEqual(first.events, next.events);
  assert.deepEqual(first.stateChanges, next.stateChanges);
}
