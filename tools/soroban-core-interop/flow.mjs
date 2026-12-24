import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import { hash, decode, enc } from '../soroban-rpc-interop/policy.mjs';
import { pins } from '../soroban-rpc-interop/runtime.mjs';
import { Failure } from '../soroban-rpc-interop/diagnostics.mjs';
import {
  prepare,
  authorize,
  privateIdentity,
  snapshot,
  state,
  commitment,
} from './prepare.mjs';
import { confirm } from './confirm.mjs';

export function binding(env, p) {
  assert([27, 30].includes(p));
  assert.equal(env.GITHUB_REPOSITORY, 'Sumanpradhan1706/stellar-revive');
  assert.equal(env.GITHUB_ACTOR, 'Sumanpradhan1706');
  assert.equal(env.GITHUB_TRIGGERING_ACTOR, env.GITHUB_ACTOR);
  assert.equal(
    env.GITHUB_REF,
    'refs/heads/feat/sr-006d-soroban-host-interoperability',
  );
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RUNNER_OS, 'Linux');
  assert.equal(env.RUNNER_ARCH, 'X64');
  assert.match(env.GITHUB_SHA, /^[0-9a-f]{40}$/);
  assert.match(env.GITHUB_RUN_ID, /^[1-9][0-9]{0,19}$/);
  assert.equal(env.REVIEWED_SHA, env.GITHUB_SHA);
  assert.equal(env.AUTHORIZE, 'APPLY-TWO-PRIVATE-TRANSACTIONS');
  return {
    repository: env.GITHUB_REPOSITORY,
    run: env.GITHUB_RUN_ID,
    attempt: 1,
    sha: env.GITHUB_SHA,
    protocol: p,
  };
}
export function endpoint(method) {
  assert(
    [
      'getLedgerEntries',
      'getNetwork',
      'getTransaction',
      'getLedgers',
      'simulateTransaction',
    ].includes(method),
  );
  return 'http://127.0.0.1:8003/';
}
export function oneShot() {
  let cursor = 0;
  return (kind) => {
    assert(cursor < 2 && kind === ['upload', 'create'][cursor]);
    cursor++;
  };
}
export function admission(reply) {
  assert.deepEqual(reply, { status: 'PENDING' });
}
const uint = (n, min = 0, max = 4294967295) =>
  assert(Number.isSafeInteger(n) && n >= min && n <= max);
function timestamp(value) {
  assert.match(value, /^(0|[1-9][0-9]{0,9})$/);
  uint(Number(value));
  return Number(value);
}
function checkRange(r, id, base, previous) {
  const fields = [
    'status',
    'txHash',
    'latestLedger',
    'oldestLedger',
    'latestLedgerCloseTime',
    'oldestLedgerCloseTime',
    'feeBump',
    'applicationOrder',
    'ledger',
    'createdAt',
    'events',
  ];
  const absent = r.status === 'NOT_FOUND';
  if (!absent)
    fields.push(
      'envelopeXdr',
      'resultXdr',
      'resultMetaXdr',
      'diagnosticEventsXdr',
    );
  assert(Object.keys(r).every((k) => fields.includes(k)));
  assert.match(id, /^[0-9a-f]{64}$/);
  assert.equal(r.txHash, id);
  uint(r.latestLedger, base, Math.min(base + 64, 4294967295));
  uint(r.oldestLedger, 1, Math.min(r.latestLedger, base + 1));
  const latest = timestamp(r.latestLedgerCloseTime),
    oldest = timestamp(r.oldestLedgerCloseTime);
  assert(latest > 0 && oldest <= latest);
  if (r.latestLedger === r.oldestLedger) assert.equal(latest, oldest);
  if (previous) {
    for (const key of ['oldestLedger', 'latestLedger']) {
      const time = key + 'CloseTime';
      assert(
        r[key] >= previous[key] && Number(r[time]) >= Number(previous[time]),
      );
      if (r[key] === previous[key]) assert.equal(r[time], previous[time]);
    }
  }
  if (absent) {
    for (const [key, zero] of Object.entries({
      ledger: 0,
      createdAt: '0',
      applicationOrder: 0,
      feeBump: false,
      events: {},
    }))
      if (Object.hasOwn(r, key)) assert.deepEqual(r[key], zero);
  } else {
    assert(['SUCCESS', 'FAILED'].includes(r.status));
    uint(r.ledger, base + 1, r.latestLedger);
    const time = timestamp(r.createdAt);
    assert(time > 0 && time >= oldest && time <= latest);
    if (r.ledger === r.latestLedger) assert.equal(time, latest);
    if (r.ledger === r.oldestLedger) assert.equal(time, oldest);
    assert.equal(r.applicationOrder, 1);
    assert.equal(r.feeBump, false);
  }
  return {
    latestLedger: r.latestLedger,
    oldestLedger: r.oldestLedger,
    latestLedgerCloseTime: r.latestLedgerCloseTime,
    oldestLedgerCloseTime: r.oldestLedgerCloseTime,
  };
}
function receiptMeta(r) {
  const meta = decode('TransactionMeta', r.resultMetaXdr);
  assert.equal(meta.type, 'v4');
  const v = meta.v4;
  assert.equal(v.events.length, 0);
  assert.equal(v.operations.length, r.status === 'SUCCESS' ? 1 : 0);
  assert(v.operations.every((op) => op.events.length === 0));
  assert(v.diagnosticEvents.length <= 64);
  if (Object.hasOwn(r, 'events')) {
    const groups = v.operations.map((op) => op.events.map(enc));
    const events = r.events;
    assert.deepEqual(
      events,
      Object.hasOwn(events, 'contractEventsXdr') && groups.length
        ? { contractEventsXdr: groups }
        : {},
    );
  }
  if (Object.hasOwn(r, 'diagnosticEventsXdr'))
    assert.deepEqual(r.diagnosticEventsXdr, v.diagnosticEvents.map(enc));
  if (r.status === 'SUCCESS') assert(v.sorobanMeta?.returnValue);
  return meta;
}
export async function receipt(
  read,
  tx,
  wire,
  base,
  progress,
  signal,
  now = () => performance.now(),
  pause = sleep,
) {
  const end = now() + 45000;
  let previous;
  for (let i = 1; i <= 90 && now() < end; i++) {
    signal.throwIfAborted();
    progress.reads = i;
    const r = read({ hash: tx.id }, Math.ceil(end - now()));
    signal.throwIfAborted();
    assert(now() < end);
    previous = checkRange(r, tx.id, base, previous);
    if (tx.body) {
      const bounds = tx.body.cond.timeBounds,
        start = Number(bounds.minTime);
      assert(Number(r.latestLedgerCloseTime) >= start);
      if (r.latestLedger === base)
        assert.equal(Number(r.latestLedgerCloseTime), start);
      if (r.oldestLedger <= base)
        assert(Number(r.oldestLedgerCloseTime) <= start);
      if (r.oldestLedger === base)
        assert.equal(Number(r.oldestLedgerCloseTime), start);
      if (r.status !== 'NOT_FOUND')
        assert(
          Number(r.createdAt) >= start && BigInt(r.createdAt) <= bounds.maxTime,
        );
    }
    if (r.status === 'NOT_FOUND') {
      await pause(Math.min(500, end - now()), undefined, { signal });
      continue;
    }
    assert.equal(r.envelopeXdr, wire);
    const meta = receiptMeta(r);
    const result = decode('TransactionResult', r.resultXdr);
    assert.equal(
      result.result.type,
      r.status === 'SUCCESS' ? 'txSuccess' : 'txFailed',
    );
    assert.equal(result.result.results.length, 1);
    const inner = result.result.results[0];
    assert.equal(inner.type, 'opInner');
    assert.equal(inner.tr.type, 'invokeHostFunction');
    assert.equal(
      inner.tr.invokeHostFunctionResult.type === 'invokeHostFunctionSuccess',
      r.status === 'SUCCESS',
    );
    assert(
      result.feeCharged >= 100n && result.feeCharged <= BigInt(tx.body.fee),
    );
    if (r.status === 'FAILED') assert(!meta.v4.sorobanMeta?.returnValue);
    progress.receipt = {
      ledger: r.ledger,
      result: commitment(result),
      status: r.status,
    };

    if (r.status === 'FAILED') {
      progress.receipt.operation = inner.tr.invokeHostFunctionResult.type;
      progress.receipt.metadata = commitment(meta);
      progress.phase = 'application';
      throw new Failure('hostApplication');
    }
    return r;
  }
  throw new Failure('timeout');
}
export { verifyReport } from './evidence.mjs';
export async function guarded(report, work, cleanup) {
  try {
    await work();
  } catch (e) {
    const reason =
      report.phase === 'admission' &&
      report.operations.at(-1)?.attempted &&
      !report.operations.at(-1)?.ack
        ? 'ambiguousAcknowledgment'
        : e instanceof Failure
          ? new Failure(e.message).message
          : e instanceof assert.AssertionError
            ? 'invalidEvidence'
            : 'unknownFailure';
    const current = report.operations.at(-1);
    const stage =
      report.phase === 'confirmation' && current?.phase === 'application'
        ? 'application'
        : report.phase;
    report.failure = { phase: stage, reason };
    if (e instanceof Failure && Number.isInteger(e.rpcCode))
      report.failure.rpcCode = e.rpcCode;
  } finally {
    try {
      cleanup();
      report.cleanup = 'complete';
    } catch {
      report.cleanup = 'failed';
      report.failure ??= { phase: 'cleanup', reason: 'cleanupFailed' };
    }
  }
  report.complete =
    !report.failure &&
    report.cleanup === 'complete' &&
    report.operations.length === 2 &&
    report.operations.every((o) => o.phase === 'verified');
}
export async function experiment(f, p, env, report, signal, witness = {}) {
  witness.f = f;
  witness.states = [];
  witness.proofs = [];
  report.adminFingerprint = hash(f.source);
  const consume = oneShot();
  let genesis;
  function phase(name) {
    report.phase = name;
  }
  function identity() {
    const net = env.read('getNetwork', {});
    assert(net.protocolVersion === p && !net.friendbotUrl);
    privateIdentity(f, net.passphrase);
  }
  async function observe(count, prior) {
    phase('snapshot');
    const s = await env.snapshot(prior?.s.ledger ?? 0);
    snapshot(f, p, s, prior?.s);
    phase('network');
    identity();
    phase('source');
    const observed = state(
      f,
      s,
      env.read('getLedgerEntries', { keys: f.keys }),
      count,
      genesis,
    );
    witness.states.push(observed);
    report.snapshots.push({
      entries: observed.live.map((row) => hash(JSON.stringify(row))),
      ledger: s.ledger,
      time: s.time,
      id: s.id,
      protocol: p,
      codeLive: observed.live[0]?.liveUntilLedgerSeq ?? null,
      instanceLive: observed.live[1]?.liveUntilLedgerSeq ?? null,
      source: commitment(observed.source),
      config: hash(JSON.stringify(observed.config)),
      movement: s.validator.movement,
    });
    return observed;
  }
  phase('isolation');
  report.runtime = env.start();
  report.image = pins[p].image;
  report.networkFingerprint = hash(f.network);
  genesis = await observe(0);
  let pre = genesis;
  for (const [index, kind] of ['upload', 'create'].entries()) {
    const progress = { kind, phase: 'preparation' };
    report.operations.push(progress);
    phase('simulation');
    const prepared = prepare(
      f,
      kind,
      pre,
      (params) => env.read('simulateTransaction', params),
      progress,
    );
    phase('eligibility');
    identity();
    assert.deepEqual(
      state(
        f,
        pre.s,
        env.read('getLedgerEntries', { keys: f.keys }),
        index,
        genesis,
      ),
      pre,
    );
    const tx = authorize(f, pre, kind, prepared, Math.floor(Date.now() / 1000));
    progress.hash = tx.id;
    progress.body = commitment(tx.body);
    progress.submission = {
      sequence: String(tx.body.seqNum),
      fee: String(tx.body.fee),
      minTime: String(tx.body.cond.timeBounds.minTime),
      maxTime: String(tx.body.cond.timeBounds.maxTime),
      authCount: tx.body.operations[0].body.invokeHostFunctionOp.auth.length,
    };
    signal.throwIfAborted();
    consume(kind);
    phase('signature');
    const signed = env.seal(tx);
    phase('resume');
    env.resume(pre.s.validator.token);
    phase('admission');
    // Consume the slot before the only submission. A lost reply terminates this run.
    const ack = env.apply(signed, () => {
      progress.attempted = true;
    });
    if (
      ['PENDING', 'ERROR', 'DUPLICATE', 'TRY_AGAIN_LATER'].includes(ack?.status)
    )
      progress.ack = ack.status;
    if (ack?.status === 'ERROR') {
      const rejection = decode('TransactionResult', ack.error);
      assert(
        !['txSuccess', 'txFeeBumpInnerSuccess'].includes(rejection.result.type),
      );
      progress.rejection = {
        code: rejection.result.type,
        result: commitment(rejection),
      };
    }
    admission(ack);
    phase('confirmation');
    const r = await receipt(
      (params, ms) => env.read('getTransaction', params, ms),
      tx,
      signed,
      pre.s.ledger,
      progress,
      signal,
    );
    phase('postState');
    const post = await observe(index + 1, pre);
    phase('history');
    const count = post.s.ledger - pre.s.ledger;
    assert(count > 0 && count <= 64);
    const page = env.read('getLedgers', {
      startLedger: pre.s.ledger + 1,
      pagination: { limit: count },
    });
    assert.equal(page.latestLedger, post.s.ledger);
    assert.equal(page.ledgers.length, count);
    phase('proof');
    confirm(f, tx, pre, post, r, page.ledgers, signed, progress);
    witness.proofs.push(hash(JSON.stringify(progress)));
    pre = post;
  }
  phase('evidence');
}
