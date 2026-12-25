import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  hash,
  decode,
  enc,
  digest,
  x,
} from '../soroban-rpc-interop/policy.mjs';
import { pins, infrastructure } from '../soroban-rpc-interop/runtime.mjs';
import { Failure } from '../soroban-rpc-interop/diagnostics.mjs';
import {
  build,
  limits,
  commitment,
  privateIdentity,
  expectedReturn,
} from './prepare.mjs';
const keys = (o, s) =>
  assert.deepEqual(Object.keys(o).sort(), s.split(' ').sort());
function uint(n, max = 4294967295, min = 0) {
  assert(Number.isSafeInteger(n) && n >= min && n <= max);
  return n;
}
function decimal(s) {
  assert.match(s, /^(0|[1-9][0-9]{0,18})$/);
  return BigInt(s);
}
function hex(s) {
  assert.match(s, /^[0-9a-f]{64}$/);
}
function identity(r, expected) {
  const { context, nonce } = expected;
  keys(context, 'repository run attempt sha protocol');
  assert.equal(context.repository, 'Sumanpradhan1706/stellar-revive');
  assert.match(context.run, /^[1-9][0-9]{0,19}$/);
  assert.equal(context.attempt, 1);
  assert.match(context.sha, /^[0-9a-f]{40}$/);
  assert([27, 30].includes(context.protocol));
  assert.match(nonce, /^[0-9a-f]{32}$/);
  assert.equal(r.nonce, nonce);
  assert.deepEqual(r.context, context);
}
function fees(o, pre, post, i) {
  const a = o.fees;
  keys(
    a,
    'balanceBefore balanceAfter sequenceBefore sequenceAfter inclusion declaredResource submitted feeCharged balanceDelta refund resourceCharged parts',
  );
  const total = decimal(a.submitted),
    charged = decimal(a.feeCharged),
    inc = decimal(a.inclusion),
    resource = decimal(a.declaredResource),
    spent = decimal(a.resourceCharged),
    refund = decimal(a.refund);
  assert(
    inc === 100n && resource > 0n && resource <= 1000000n && total <= 1100000n,
  );
  assert(
    total === resource + inc &&
      total === charged + refund &&
      charged === spent + inc,
  );
  assert.equal(a.submitted, o.submission.fee);
  assert.equal(a.balanceDelta, String(-charged));
  assert.equal(decimal(a.balanceBefore), pre.source.balance);
  assert.equal(decimal(a.balanceAfter), post.source.balance);
  assert.equal(pre.source.balance - post.source.balance, charged);
  assert.equal(a.sequenceBefore, String(i));
  assert.equal(a.sequenceAfter, String(i + 1));
  assert.equal(pre.source.seqNum, BigInt(i));
  assert.equal(post.source.seqNum, BigInt(i + 1));
  if (a.parts !== null) {
    keys(a.parts, 'nonRefundable refundableCharged rent');
    const n = decimal(a.parts.nonRefundable),
      r = decimal(a.parts.refundableCharged);
    assert(
      n + r === spent &&
        decimal(a.parts.rent) <= r &&
        resource - n === r + refund,
    );
  }
}
function resources(f, o, pre, i) {
  const [r, c, b, t] = o.simulations;
  assert.deepEqual(
    o.simulations.map((q) => q.stage),
    ['record', 'enforce', 'reconstruct', 'repeat'],
  );
  const estimate = (q) => ({
    transactionData: q.resourceXdr,
    minResourceFee: q.resourceFee,
  });
  for (const q of o.simulations) {
    keys(
      q,
      'stage transaction mode inputAuthorization unsignedBody requestFee instructions diskReadBytes writeBytes readOnly readWrite resourceFee resourceXdr auth effects result diagnostics',
    );
    const d = limits(f, o.kind, estimate(q));
    for (const k of ['instructions', 'diskReadBytes', 'writeBytes'])
      assert.equal(q[k], d.resources[k]);
    for (const k of ['readOnly', 'readWrite'])
      assert.deepEqual(q[k], d.resources.footprint[k].map(enc));
    assert.equal(q.mode, q === r ? 'record' : 'enforce');
    const tx = build(
      f,
      o.kind,
      pre,
      q === r ? undefined : estimate(q === c ? r : c),
    );
    assert.equal(q.transaction, tx.id);
    assert.equal(q.unsignedBody, commitment(tx.body));
    assert.equal(q.requestFee, String(tx.body.fee));
    assert.deepEqual(
      q.inputAuthorization,
      i && q !== r ? [commitment(f.auth)] : [],
    );
    assert(Array.isArray(q.auth));
    if (q === r || q.auth.length)
      assert.deepEqual(q.auth, i ? [hash(enc(f.auth))] : []);
    assert.equal(q.result, hash(o.outcome.returnValue));
    hex(q.effects);
    assert.equal(q.effects, r.effects);
    uint(q.diagnostics, 64);
  }
  for (const q of [b, t]) {
    for (const key of ['auth', 'resourceXdr', 'diagnostics'])
      assert.deepEqual(q[key], c[key]);
    assert.equal(q.transaction, o.hash);
    assert.equal(q.unsignedBody, o.body);
  }
  assert.deepEqual(o.comparison, {
    exact: r.resourceXdr === c.resourceXdr,
    instructionDelta: c.instructions - r.instructions,
    feeDelta: String(decimal(c.resourceFee) - decimal(r.resourceFee)),
  });
  assert.equal(c.resourceFee, o.fees.declaredResource);
}
export function verifyReport(r, expected) {
  assert(Buffer.byteLength(JSON.stringify(r)) <= 65536);
  identity(r, expected);
  keys(
    r,
    'schema context nonce wasm phase operations snapshots cleanup complete runtime image networkFingerprint adminFingerprint',
  );
  assert.equal(r.schema, 'sr4c-application-v2');
  const { protocol: p } = expected.context;
  const { states, proofs } = expected;
  const f = privateIdentity(expected.f, expected.f.passphrase);
  assert.equal(r.networkFingerprint, hash(f.network));
  assert.equal(r.adminFingerprint, hash(f.source));
  assert.equal(r.wasm, digest);
  assert.equal(r.image, pins[p].image);
  assert.deepEqual(r.runtime, infrastructure(pins[p]));
  assert.equal(r.cleanup, 'complete');
  assert.equal(r.complete, true);
  assert.equal(r.phase, 'evidence');
  assert.equal(states.length, 3);
  assert.equal(r.snapshots.length, 3);
  assert.equal(new Set(r.snapshots.map((s) => s.id)).size, 3);
  for (const [i, v] of r.snapshots.entries()) {
    const { s, source, live, config } = states[i];
    assert.deepEqual(config, states[0].config);
    assert.deepEqual(v, {
      ledger: s.ledger,
      time: s.time,
      id: s.id,
      protocol: p,
      codeLive: live[0]?.liveUntilLedgerSeq ?? null,
      instanceLive: live[1]?.liveUntilLedgerSeq ?? null,
      source: commitment(source),
      config: hash(JSON.stringify(config)),
      movement: s.validator.movement,
      entries: live.map((row) => hash(JSON.stringify(row))),
    });
    assert.equal(s.protocol, p);
    assert.equal(live.length, i);
    hex(v.id);
    uint(v.ledger, 4294967295, 1);
    uint(v.time, 4294967295, 1);
    if (i)
      assert(
        v.ledger > r.snapshots[i - 1].ledger &&
          v.time >= r.snapshots[i - 1].time,
      );
  }
  assert.deepEqual(states[1].live[0], states[2].live[0]);
  assert.deepEqual(
    r.operations.map((o) => o.kind),
    ['upload', 'create'],
  );
  assert.notEqual(r.operations[0].hash, r.operations[1].hash);
  for (const [i, o] of r.operations.entries()) {
    const pre = states[i],
      post = states[i + 1],
      a = pre.s,
      z = post.s,
      h = o.inclusion,
      y = o.outcome;
    keys(
      o,
      'kind phase simulations comparison hash body submission attempted ack reads receipt inclusion outcome fees write' +
        (i ? ' constructorState' : ''),
    );
    hex(o.hash);
    hex(o.body);
    assert.equal(o.phase, 'verified');
    assert.equal(o.attempted, true);
    assert.equal(o.ack, 'PENDING');
    uint(o.reads, 90, 1);
    assert.deepEqual(o.submission, {
      sequence: String(i + 1),
      fee: o.fees.submitted,
      minTime: String(a.time),
      maxTime: String(a.time + 180),
      authCount: i,
    });
    keys(h, 'ledger closeTime id closeMeta txSet results hashes');
    uint(h.ledger, z.ledger, a.ledger + 1);
    const close = decimal(h.closeTime);
    assert(
      close >= BigInt(a.time) &&
        close <= BigInt(Math.min(z.time, a.time + 180)),
    );
    if (h.ledger === z.ledger) assert.equal(close, BigInt(z.time));
    assert.equal(h.hashes.length, z.ledger - a.ledger);
    assert(
      h.hashes.length <= 64 &&
        new Set(h.hashes).size === h.hashes.length &&
        !h.hashes.includes(a.id),
    );
    h.hashes.forEach(hex);
    assert.equal(h.hashes.at(-1), z.id);
    assert.equal(h.hashes[h.ledger - a.ledger - 1], h.id);
    for (const d of [h.closeMeta, h.txSet, h.results, y.result, y.metadata])
      hex(d);
    assert.deepEqual(o.receipt, {
      ledger: h.ledger,
      result: y.result,
      status: 'SUCCESS',
    });
    keys(
      y,
      'transaction operation returnValue successHash result metadata operationEvents transactionEvents diagnostics',
    );
    assert.equal(y.transaction, 'txSuccess');
    assert.equal(y.operation, 'invokeHostFunctionSuccess');
    assert.equal(y.transactionEvents, 0);
    assert.equal(y.operationEvents, 0);
    uint(y.diagnostics, 64);
    const value = expectedReturn(f, o.kind);
    assert.equal(y.returnValue, enc(value));
    assert.equal(
      y.successHash,
      commitment(
        new x.InvokeHostFunctionSuccessPreImage({
          returnValue: value,
          events: [],
        }),
      ),
    );
    fees(o, pre, post, i);
    resources(f, o, pre, i);
    const row = post.live[i],
      until = uint(row.liveUntilLedgerSeq, 4294967295, z.ledger + 1);
    assert.equal(row.lastModifiedLedgerSeq, h.ledger);
    assert.deepEqual(o.write, {
      keyHash: commitment(i ? f.instance : f.code),
      modified: h.ledger,
      entry: commitment(decode('LedgerEntryData', row.xdr)),
      liveUntil: until,
      remainingInclusive: until - z.ledger + 1,
    });
    if (i)
      assert.deepEqual(o.constructorState, {
        address: f.address,
        adminFingerprint: hash(f.source),
        amount: '9007199254740993',
        count: '0',
        executable: digest,
      });
    // Bind otherwise opaque receipt, history, metadata and event commitments to runtime checks.
    assert.equal(hash(JSON.stringify(o)), proofs[i]);
  }
}

const stages =
  'dependencies image isolation snapshot network source simulation eligibility signature resume admission confirmation application postState history proof cleanup evidence'.split(
    ' ',
  );
const steps =
  'preparation record enforce reconstruct repeat inclusion application accounting postState verified'.split(
    ' ',
  );
const statuses = ['PENDING', 'ERROR', 'DUPLICATE', 'TRY_AGAIN_LATER'];
const methods = [
  'getNetwork',
  'getHealth',
  'getVersionInfo',
  'getLatestLedger',
  'getLedgerEntries',
  'simulateTransaction',
];
const safe = (choices, value) => (choices.includes(value) ? value : null);
export function failureSummary(r, expected) {
  const op = r.operations.at(-1);
  const infra = r.infrastructureFailure;
  const summary = {
    schema: 'sr4c-failure-v1',
    context: expected.context,
    nonce: expected.nonce,
    complete: false,
    cleanup: r.cleanup,
    phase: r.failure.phase,
    reason: r.failure.reason,
    rpcCode: r.failure.rpcCode ?? null,
    infrastructure: infra
      ? {
          stage: infra.stage,
          method: safe(methods, infra.method),
          attempt: infra.attempt ?? null,
        }
      : null,
    operations: r.operations.slice(0, 2).map((v) => ({
      kind: v.kind,
      step: safe(steps, v.phase),
      attempted: v.attempted === true,
      ack: safe(statuses, v.ack),
      reads: v.reads ?? 0,
      status: safe(['SUCCESS', 'FAILED'], v.receipt?.status),
      ledger: v.receipt?.ledger ?? null,
    })),
    ambiguous:
      r.failure.reason === 'ambiguousAcknowledgment' && op?.attempted === true,
  };
  verifyFailure(summary, expected);
  return summary;
}
export function verifyFailure(v, expected) {
  identity(v, expected);
  keys(
    v,
    'schema context nonce complete cleanup phase reason rpcCode infrastructure operations ambiguous',
  );
  assert(Buffer.byteLength(JSON.stringify(v)) <= 2048);
  assert.equal(v.schema, 'sr4c-failure-v1');
  assert.equal(v.complete, false);
  assert(['complete', 'failed'].includes(v.cleanup));
  assert(stages.includes(v.phase));
  if (v.phase === 'cleanup') assert.equal(v.cleanup, 'failed');
  if (v.reason !== 'ambiguousAcknowledgment')
    assert.equal(v.reason, new Failure(v.reason).message);
  assert.equal(v.ambiguous, v.reason === 'ambiguousAcknowledgment');
  if (v.rpcCode !== null) uint(v.rpcCode, 2147483647, -2147483648);
  if (v.infrastructure !== null) {
    const d = v.infrastructure;
    keys(d, 'stage method attempt');
    assert(
      'dependencies acquisition image binaries creation isolation environment credentials genesis validator upgrade captive history rpc network synchronization source configuration'
        .split(' ')
        .includes(d.stage),
    );
    assert.equal(d.method, safe(methods, d.method));
    if (d.attempt !== null) uint(d.attempt, 515, 1);
  }
  assert(Array.isArray(v.operations) && v.operations.length <= 2);
  for (const [i, o] of v.operations.entries()) {
    keys(o, 'kind step attempted ack reads status ledger');
    assert.equal(o.kind, ['upload', 'create'][i]);
    assert.equal(o.step, safe(steps, o.step));
    assert.equal(typeof o.attempted, 'boolean');
    assert.equal(o.ack, safe(statuses, o.ack));
    uint(o.reads, 90);
    if (o.ack !== null) assert(o.attempted);
    if (o.reads) assert.equal(o.ack, 'PENDING');
    if (o.status !== null) {
      assert(o.reads && ['SUCCESS', 'FAILED'].includes(o.status));
      uint(o.ledger, 4294967295, 1);
    } else assert.equal(o.ledger, null);
    if (i) assert.equal(v.operations[0].step, 'verified');
  }
  if (v.ambiguous)
    assert(
      v.phase === 'admission' &&
        v.operations.at(-1)?.attempted &&
        v.operations.at(-1).ack === null,
    );
}
