import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createRequire } from 'node:module';
import { URL } from 'node:url';
import {
  x,
  fixture,
  hash,
  enc,
  decode,
  payment,
  entries,
  validate,
  stable,
} from '../soroban-rpc-interop/policy.mjs';
import { checkSnapshot } from '../soroban-rpc-interop/runtime.mjs';
export const sdk = createRequire(
  new URL('../../packages/stellar-adapter/package.json', import.meta.url),
)('@stellar/stellar-sdk');
const { Address, StrKey, Account, Operation, TransactionBuilder } = sdk;
export const hex = (h) => Buffer.from(h.toBytes()).toString('hex');
export const commitment = (v) => hash(v.toXdr());
export function privateIdentity(f, observed) {
  assert.equal(observed, f.passphrase);
  const fresh = fixture(observed, payment(f.wasm));
  for (const k of ['source', 'network', 'address'])
    assert.equal(f[k], fresh[k]);
  for (const k of ['upload', 'create', 'code', 'instance', 'auth', 'account'])
    assert.equal(enc(f[k]), enc(fresh[k]));
  assert.deepEqual(f.keys, fresh.keys);
  assert.deepEqual(f.args.map(enc), fresh.args.map(enc));
  assert(Buffer.alloc(32, 4).equals(f.salt));
  return fresh;
}
export function instance(f, data) {
  assert.equal(data.type, 'contractData');
  const d = data.contractData;
  assert.equal(
    enc(
      x.LedgerKey.contractData(
        new x.LedgerKeyContractData({
          contract: d.contract,
          key: d.key,
          durability: d.durability,
        }),
      ),
    ),
    enc(f.instance),
  );
  assert.equal(d.ext.type, 'v0');
  assert.equal(d.val.type, 'scvContractInstance');
  const { storage, executable } = d.val.instance;
  assert.equal(executable.type, 'contractExecutableWasm');
  assert.equal(hex(executable.wasmHash), hash(f.wasm));
  assert.equal(storage.length, 3);
  const fields = [
    ['Admin', f.args[0]],
    ['Amount', f.args[1]],
    ['Count', x.ScVal.scvU64(0n)],
  ];
  for (const [key, value] of fields) {
    const k = enc(x.ScVal.scvVec([x.ScVal.scvSymbol(key)]));
    assert.equal(
      enc(storage.find((pair) => enc(pair.key) === k).val),
      enc(value),
    );
  }
}
export function code(f, data) {
  assert.equal(data.type, 'contractCode');
  assert.equal(hex(data.contractCode.hash), hash(f.wasm));
  assert(f.wasm.equals(data.contractCode.code));
}
export function state(f, s, reply, count, genesis) {
  assert.equal(reply.latestLedger, s.ledger);
  assert.deepEqual(Object.keys(reply).sort(), ['entries', 'latestLedger']);
  const list = reply.entries;
  assert.deepEqual(
    list.map((row) => row.key),
    [f.keys[0], ...f.keys.slice(1, 1 + count), ...f.keys.slice(3)],
  );
  const [account] = list;
  assert.deepEqual(Object.keys(account).sort(), [
    'extXdr',
    'key',
    'lastModifiedLedgerSeq',
    'xdr',
  ]);
  const config = list.slice(1 + count);
  if (!count) entries(f, s.ledger, reply);
  else assert.deepEqual(config, genesis.config);
  const source = decode('LedgerEntryData', account.xdr).account;
  assert.equal(source.seqNum, BigInt(count));
  assert.equal(enc(source.accountId), enc(f.account.value.accountId));
  assert(source.balance >= 11100000n);
  assert.equal(decode('LedgerEntryExt', account.extXdr).type, 'v0');
  const live = list.slice(1, 1 + count);
  for (const [i, row] of live.entries()) {
    assert.deepEqual(Object.keys(row).sort(), [
      'extXdr',
      'key',
      'lastModifiedLedgerSeq',
      'liveUntilLedgerSeq',
      'xdr',
    ]);
    assert(
      Number.isSafeInteger(row.liveUntilLedgerSeq) &&
        row.liveUntilLedgerSeq > s.ledger &&
        row.liveUntilLedgerSeq <= 4294967295,
    );
    assert(
      Number.isSafeInteger(row.lastModifiedLedgerSeq) &&
        row.lastModifiedLedgerSeq > 0 &&
        row.lastModifiedLedgerSeq <= s.ledger,
    );
    assert.equal(decode('LedgerEntryExt', row.extXdr).type, 'v0');
    const data = decode('LedgerEntryData', row.xdr);
    if (i === 0) code(f, data);
    else instance(f, data);
  }
  return { s, source, account, config, live };
}
export function snapshot(f, p, s, prior) {
  assert([27, 30].includes(p));
  assert.deepEqual(checkSnapshot(f, p, s), s);
  if (prior) {
    assert.equal(prior.validator.token, s.validator.token);
    assert(
      s.ledger > prior.ledger &&
        s.time >= prior.time &&
        s.checkedAt >= prior.checkedAt,
    );
  }
}
export function limits(f, kind, wire) {
  const data = decode('SorobanTransactionData', wire.transactionData);
  const r = data.resources;
  assert.equal(data.ext.type, 'v0');
  assert.equal(String(data.resourceFee), wire.minResourceFee);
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
  assert.deepEqual(
    r.footprint.readOnly.map(enc),
    kind === 'upload' ? [] : [enc(f.code)],
  );
  assert.deepEqual(r.footprint.readWrite.map(enc), [
    enc(kind === 'upload' ? f.code : f.instance),
  ]);
  return data;
}
export function expectedReturn(f, kind) {
  return kind === 'upload'
    ? x.ScVal.scvBytes(Buffer.from(hash(f.wasm), 'hex'))
    : new Address(f.address).toScVal();
}
export function simulation(f, kind, ledger, wire, record) {
  assert.equal(wire.latestLedger, ledger);
  const data = limits(f, kind, wire);
  if (kind === 'upload') validate(f, ledger, wire);
  else {
    assert.equal(kind, 'create');
    assert(
      Object.keys(wire).every((k) =>
        [
          'latestLedger',
          'transactionData',
          'minResourceFee',
          'events',
          'stateChanges',
          'results',
        ].includes(k),
      ),
    );
    assert.equal(wire.results.length, 1);
    const row = wire.results[0];
    assert(Object.keys(row).every((k) => ['auth', 'xdr'].includes(k)));
    assert.equal(row.xdr, enc(expectedReturn(f, kind)));
    const auth = row.auth === undefined ? [] : row.auth;
    // Enforcing RPC may omit the output tree. Input still requires the exact tree.
    assert(Array.isArray(auth));
    if (record || auth.length) assert.deepEqual(auth, [enc(f.auth)]);
    assert.equal(wire.stateChanges.length, 1);
    const change = wire.stateChanges[0];
    assert.equal(change.key, enc(f.instance));
    assert.equal(change.type, 'created');
    assert.equal(change.before, null);
    assert.deepEqual(Object.keys(change).sort(), [
      'after',
      'before',
      'key',
      'type',
    ]);
    const after = decode('LedgerEntry', change.after);
    assert.equal(after.ext.type, 'v0');
    assert.equal(after.lastModifiedLedgerSeq, 0);
    instance(f, after.data);
    const events = wire.events === undefined ? [] : wire.events;
    assert(Array.isArray(events) && events.length <= 64);
    for (const e of events) {
      const d = decode('DiagnosticEvent', e);
      assert(
        d.inSuccessfulContractCall &&
          [x.ContractEventType.diagnostic, x.ContractEventType.system].includes(
            d.event.type,
          ),
      );
    }
  }
  const { instructions, diskReadBytes, writeBytes, footprint } = data.resources;
  return {
    instructions,
    diskReadBytes,
    writeBytes,
    readOnly: footprint.readOnly.map(enc),
    readWrite: footprint.readWrite.map(enc),
    resourceFee: String(data.resourceFee),
    resourceXdr: wire.transactionData,
    auth: (wire.results[0].auth ?? []).map((v) => hash(v)),
    effects: hash(JSON.stringify(wire.stateChanges)),
    result: hash(wire.results[0].xdr),
    diagnostics: wire.events?.length ?? 0,
  };
}
export function build(f, kind, pre, estimate) {
  assert(['upload', 'create'].includes(kind));
  const create = kind === 'create';
  assert.equal(pre.live.length, Number(create));
  assert.equal(pre.source.seqNum, create ? 1n : 0n);
  const time = pre.s.time;
  assert(Number.isSafeInteger(time) && time > 0 && time + 180 <= 4294967295);
  const data = estimate && limits(f, kind, estimate);
  const auth = data && create ? [f.auth] : [];
  const op = create
    ? Operation.createCustomContract({
        address: new Address(f.source),
        salt: f.salt,
        wasmHash: Buffer.from(hash(f.wasm), 'hex'),
        constructorArgs: f.args,
        auth,
      })
    : Operation.uploadContractWasm({ wasm: f.wasm });
  const builder = new TransactionBuilder(
    new Account(f.source, String(pre.source.seqNum)),
    {
      fee: '100',
      networkPassphrase: f.passphrase,
      timebounds: { minTime: time, maxTime: time + 180 },
    },
  );
  builder.addOperation(op);
  if (data) builder.setSorobanData(data);
  const tx = builder.build(),
    unsigned = decode('TransactionEnvelope', tx.toXDR());
  const body = new x.Transaction({
    sourceAccount: x.MuxedAccount.keyTypeEd25519(
      StrKey.decodeEd25519PublicKey(f.source),
    ),
    seqNum: pre.source.seqNum + 1n,
    fee: Number(100n + (data?.resourceFee ?? 0n)),
    cond: x.Preconditions.precondTime(
      new x.TimeBounds({ minTime: BigInt(time), maxTime: BigInt(time + 180) }),
    ),
    memo: x.Memo.memoNone(),
    operations: [
      new x.Operation({
        sourceAccount: null,
        body: x.OperationBody.invokeHostFunction(
          new x.InvokeHostFunctionOp({ hostFunction: f[kind], auth }),
        ),
      }),
    ],
    ext: data ? x.TransactionExt.sorobanData(data) : x.TransactionExt.v0(),
  });
  assert.equal(unsigned.type, 'envelopeTypeTx');
  assert.equal(unsigned.v1.signatures.length, 0);
  assert.equal(enc(unsigned.v1.tx), enc(body));
  const id = hash(
    Buffer.concat([
      Buffer.from(f.network, 'hex'),
      Buffer.from([0, 0, 0, 2]),
      body.toXdr(),
    ]),
  );
  assert.equal(Buffer.from(tx.hash()).toString('hex'), id);
  assert(pre.source.balance >= 10000000n + BigInt(body.fee));
  return { id, body, unsigned: enc(unsigned), kind };
}
export function prepare(f, kind, pre, simulate, progress) {
  const log = (progress.simulations = []);
  function inspect(stage, draft) {
    progress.phase = stage;
    const record = stage === 'record';
    const wire = simulate({
      transaction: draft.unsigned,
      authMode: record ? 'record' : 'enforce',
    });
    const value = simulation(f, kind, pre.s.ledger, wire, record);
    log.push({
      stage,
      transaction: draft.id,
      mode: record ? 'record' : 'enforce',
      inputAuthorization:
        draft.body.operations[0].body.invokeHostFunctionOp.auth.map(commitment),
      unsignedBody: commitment(draft.body),
      requestFee: String(draft.body.fee),
      ...value,
    });
    return wire;
  }
  const record = inspect('record', build(f, kind, pre));
  const candidate = inspect('enforce', build(f, kind, pre, record));
  assert.equal(log[0].result, log[1].result);
  assert.equal(log[0].effects, log[1].effects);
  progress.comparison = {
    exact: log[0].resourceXdr === log[1].resourceXdr,
    instructionDelta: log[1].instructions - log[0].instructions,
    feeDelta: String(BigInt(log[1].resourceFee) - BigInt(log[0].resourceFee)),
  };
  const final = build(f, kind, pre, candidate);
  const rebuilt = build(privateIdentity(f, f.passphrase), kind, pre, candidate);
  assert.equal(rebuilt.unsigned, final.unsigned);
  assert.equal(rebuilt.id, final.id);
  stable(candidate, inspect('reconstruct', rebuilt));
  stable(candidate, inspect('repeat', final));
  return { final, candidate };
}
export function authorize(f, pre, kind, prepared, now) {
  privateIdentity(f, f.passphrase);
  const tx = build(f, kind, pre, prepared.candidate);
  assert.equal(tx.id, prepared.final.id);
  assert.equal(tx.unsigned, prepared.final.unsigned);
  assert.equal(enc(tx.body), enc(prepared.final.body));
  assert(now >= pre.s.time && now < pre.s.time + 150);
  simulation(f, kind, pre.s.ledger, prepared.candidate, false);
  return tx;
}
