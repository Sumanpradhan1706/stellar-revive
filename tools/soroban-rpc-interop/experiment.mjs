import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import {
  decode,
  x,
  payment,
  enc,
  entries,
  fixture,
  hash,
  stable,
  unsigned,
  validate,
} from './policy.mjs';

import { infrastructure, pins, checkSnapshot, parse } from './runtime.mjs';
import { Failure } from './diagnostics.mjs';
export const stages = [
  'default',
  'record',
  'candidate',
  'repeat',
  'rebuild',
  'leeway',
  'surplus',
  'sequence',
  'missingCode',
  'next',
];
export function request(stage, tx) {
  assert(stages.includes(stage));
  const params = { transaction: tx.wire };
  if (stage !== 'default')
    params.authMode = ['record', 'missingCode'].includes(stage)
      ? 'record'
      : 'enforce';
  if (stage === 'leeway') params.resourceConfig = { instructionLeeway: 200000 };
  return params;
}
export function excludeIdentity(text, f) {
  assert(!text.includes(f.passphrase) && !text.includes(f.network));
  assert(!text.includes(Buffer.from(f.network, 'hex').toString('base64')));
}
export function sanitize(raw) {
  const r = globalThis.structuredClone(raw);
  if ('error' in r) {
    assert(typeof r.error === 'string');
    r.error = { digest: hash(r.error) };
  }
  const text = JSON.stringify(r);
  assert(Buffer.byteLength(text) <= 131072);
  assert(
    !/\bS[A-Z2-7]{55}\b|PRIVATE KEY|Bearer |gh[pousr]_|github_pat_|SR4-[a-f0-9]{64}|"(?:secret|token|envelopeXdr|transaction|signatures|password|seed|authorization|credentials|privateKey|access_token)"\s*:|\\u[0-9a-f]{4}/i.test(
      text,
    ),
  );
  return r;
}
export function missingDiagnostic(f) {
  return enc(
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
              x.ScVal.scvError(
                x.ScError.sceStorage(x.ScErrorCode.scecMissingValue),
              ),
            ],
            data: x.ScVal.scvVec([
              x.ScVal.scvString('Wasm does not exist'),
              x.ScVal.scvBytes(Buffer.from(hash(f.wasm), 'hex')),
            ]),
          }),
        ),
      }),
    }),
  );
}
const missing = 'HostError: Error(Storage, MissingValue)';
export function classify(f, stage, result, protocol) {
  if (!result || typeof result !== 'object' || Array.isArray(result))
    throw new Failure('malformed');
  if (!('error' in result)) {
    if (stage === 'missingCode') throw new Failure('inconclusive');
    if (!result.transactionData || !Array.isArray(result.results))
      throw new Failure('malformed');
    return sanitize(result);
  }
  const { error, events } = result;
  if (
    typeof error !== 'string' ||
    !error ||
    Object.keys(result).some(
      (k) => !['latestLedger', 'events', 'error'].includes(k),
    )
  )
    throw new Failure('malformed');
  if (
    [
      'Could not unmarshal transaction',
      'Transaction contains more than one operation',
    ].includes(error)
  )
    throw new Failure('rpcValidation');
  if (error.split('\n')[0] !== missing)
    throw new Failure(
      /^HostError: Error\(/.test(error) ? 'inconclusive' : 'simulatorFailure',
    );
  if (
    protocol === 27 &&
    error
      .split('\n')
      .slice(1)
      .some(
        (line) =>
          line.includes('HostError:') ||
          [...line.matchAll(/Error\([^)]+\)/g)].some(
            (m) => m[0] !== 'Error(Storage, MissingValue)',
          ),
      )
  )
    throw new Failure('unsupported');
  if (protocol === 30 && error !== missing) throw new Failure('unsupported');
  if (stage !== 'missingCode' || !events?.length)
    throw new Failure('inconclusive');
  if (
    !Array.isArray(events) ||
    events.length !== 1 ||
    events[0] !== missingDiagnostic(f)
  )
    throw new Failure('unsupported');
  decode('DiagnosticEvent', events[0]);
  return {
    latestLedger: result.latestLedger,
    error: { category: 'Error(Storage, MissingValue)', digest: hash(error) },
    events,
  };
}
const phases = {
  default: 'recording',
  record: 'recording',
  candidate: 'candidate',
  repeat: 'repeat',
  rebuild: 'rebuild',
  leeway: 'leeway',
  surplus: 'controls',
  sequence: 'controls',
  missingCode: 'controls',
  next: 'subsequent',
};
function probe(f, env, out, snapshot, stage, tx) {
  env.at?.(phases[stage], stage);
  const params = request(stage, tx);
  const { wire, ...summary } = tx;
  const op = decode('TransactionEnvelope', wire).v1.tx.operations[0].body
    .invokeHostFunctionOp;
  const row = {
    stage,
    kind: stage === 'missingCode' ? 'CreateContractV2' : 'UploadContractWasm',
    inputAuth: op.auth.map(enc),
    functionHash: hash(op.hostFunction.toXdr()),
    ledger: snapshot.ledger,
    mode: params.authMode ?? 'default',
    config: params.resourceConfig ?? null,
    ...summary,
  };
  out.rows.push(row);
  let result;
  try {
    result = env.rpc('simulateTransaction', params, stage);
  } catch (e) {
    throw e instanceof Failure ? e : new Failure('transport');
  }
  assert.equal(wire, tx.wire);
  assert.equal(wire, params.transaction);
  const safe = classify(f, stage, result, out.binding?.protocol);
  env.witness?.responses.push(globalThis.structuredClone(result));
  excludeIdentity(JSON.stringify(safe), f);
  assert(
    Object.keys(safe).every((k) =>
      [
        'latestLedger',
        'events',
        'transactionData',
        'minResourceFee',
        'stateChanges',
        'results',
        'restorePreamble',
        'error',
      ].includes(k),
    ),
  );
  row.wire = safe;
  row.responseHash = env.commitments?.at(-1) ?? hash(JSON.stringify(result));
  row.sanitizedDigest = hash(JSON.stringify(safe));
  assert.equal(result.latestLedger, snapshot.ledger);
  assert(snapshot.time + 180 > Math.floor(Date.now() / 1000));
  return safe;
}
export function series(f, env, out, snapshot) {
  const base = unsigned(f, snapshot.time);
  function observe(stage, tx) {
    const r = probe(f, env, out, snapshot, stage, tx);
    out.rows.at(-1).decoded = validate(f, snapshot.ledger, r);
    env.done?.();
    return r;
  }
  const implicit = observe('default', base),
    record = observe('record', base);
  stable(implicit, record);
  const candidate = observe(
    'candidate',
    unsigned(f, snapshot.time, 'upload', record),
  );
  out.recordMatchesEnforcement =
    record.transactionData === candidate.transactionData;
  assert.deepEqual(record.results, candidate.results);
  assert.deepEqual(record.events, candidate.events);
  assert.deepEqual(record.stateChanges, candidate.stateChanges);
  const final = unsigned(f, snapshot.time, 'upload', candidate);
  stable(candidate, observe('repeat', final));
  const rebuilt = fixture(f.passphrase, Buffer.from(f.wasm));
  const other = unsigned(rebuilt, snapshot.time, 'upload', candidate);
  assert.deepEqual(other, final);
  stable(candidate, observe('rebuild', other));
  out.sameLedger = 'stable';
  const changed = observe('leeway', other);
  assert.deepEqual(candidate.results, changed.results);
  assert.deepEqual(candidate.stateChanges, changed.stateChanges);
  assert.deepEqual(candidate.events, changed.events);
  assert(
    out.rows.at(-1).decoded.instructions > out.rows.at(-2).decoded.instructions,
  );
  return { final, candidate };
}
function controlResult(f, stage, r, ledger) {
  if (stage === 'missingCode') {
    assert.equal(r.error.category, 'Error(Storage, MissingValue)');
    assert.deepEqual(r.events, [missingDiagnostic(f)]);
    return {
      policy: 'reject',
      simulator: 'hostApplication',
      cause: 'missingPaymentCode',
    };
  }
  assert(!('error' in r));
  const auth = r.results[0].auth === undefined ? [] : r.results[0].auth;
  assert(Array.isArray(auth));
  if (stage === 'surplus')
    assert(auth.length === 0 || (auth.length === 1 && auth[0] === enc(f.auth)));
  else assert.equal(auth.length, 0);
  for (const v of auth) decode('SorobanAuthorizationEntry', v);
  const effects = globalThis.structuredClone(r);
  if (auth.length) effects.results[0].auth = [];
  return {
    policy: 'reject',
    simulator: 'returned estimate',
    resources: validate(f, ledger, effects),
  };
}
function controls(f, env, out, snapshot, candidate) {
  const tests = [
    ['surplus', unsigned(f, snapshot.time, 'upload', candidate, [f.auth])],
    ['sequence', unsigned(f, snapshot.time, 'upload', candidate, [], 1n)],
    ['missingCode', unsigned(f, snapshot.time, 'create')],
  ];
  for (const [stage, tx] of tests) {
    const r = probe(f, env, out, snapshot, stage, tx),
      row = out.rows.at(-1);
    Object.assign(row, controlResult(f, stage, r, snapshot.ledger));
    env.done?.();
  }
}
export async function experiment(f, env, out) {
  const take = async (after) => {
    if (after) env.at?.('subsequent');
    const snapshot = await env.snapshot(after);
    excludeIdentity(JSON.stringify(snapshot), f);
    out.snapshots.push(snapshot);
    env.at?.('source', 'source-configuration');
    snapshot.entries = entries(
      f,
      snapshot.ledger,
      env.rpc('getLedgerEntries', { keys: f.keys }),
      env.at,
    );
    env.done?.();
    env.witness?.snapshots.push(globalThis.structuredClone(snapshot));
    return snapshot;
  };
  const first = await take(0);
  out.infrastructure = 'established';
  out.identity = 'verified';
  const { final, candidate } = series(f, env, out, first);
  controls(f, env, out, first, candidate);
  const second = await take(first.ledger);
  assert(
    second.ledger > first.ledger &&
      second.time >= first.time &&
      second.id !== first.id,
  );
  assert.deepEqual(second.entries, first.entries);
  const next = probe(
    f,
    env,
    out,
    second,
    'next',
    unsigned(f, first.time, 'upload', candidate),
  );
  assert.equal(final.bodyHash, out.rows.at(-1).bodyHash);
  out.rows.at(-1).decoded = validate(f, second.ledger, next);
  out.nextLedger = {
    sameResources: candidate.transactionData === next.transactionData,
    feeDelta: String(
      BigInt(next.minResourceFee) - BigInt(candidate.minResourceFee),
    ),
    instructionDelta:
      out.rows.at(-1).decoded.instructions - out.rows[2].decoded.instructions,
  };
  out.simulation = 'completed';
  stable(candidate, next);
  out.optionB = 'stable unsigned upload';
  env.done?.();
}

export function initial(binding, f, controlled = false) {
  const { sha, run, attempt, repository, protocol, nonce } = binding;
  assert.equal(repository, 'Sumanpradhan1706/stellar-revive');
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.match(nonce, /^[a-f0-9]{32}$/);
  for (const n of [run, attempt]) assert.match(n, /^[1-9]\d{0,19}$/);
  assert([27, 30].includes(protocol));
  if (!controlled) payment(f.wasm);
  return {
    schema: controlled ? 'sr4-controlled-v1' : 'sr4-rpc-v1',
    binding: { sha, run, attempt, repository, protocol, nonce },
    pins: globalThis.structuredClone(pins[protocol]),
    node: 'v24.15.0',
    wasm: hash(f.wasm),
    networkFingerprint: hash(f.network),
    source: hash(f.source),
    address: f.address,
    production: 'unverified',
    application: 'unverified',
    accepted: false,
    creation: 'blocked',
    rows: [],
    snapshots: [],
    cleanup: 'unverified',
  };
}
export function readback(bytes, ctx, phase = 'final') {
  const r = parse(bytes, 2097152);
  assert(bytes.equals(Buffer.from(JSON.stringify(r) + '\n')));
  verify(r, ctx, phase);
  return r;
}
// The witness is held by the caller, never deserialized from the report.
export function verify(
  report,
  { binding, f, witness, controlled = false },
  phase = 'final',
) {
  const expected = initial(binding, f, controlled),
    p = binding.protocol;
  expected.runtime = infrastructure(pins[p]);
  assert.deepEqual(witness.runtime, expected.runtime);
  assert.equal(witness.isolation, 'checked');
  assert(['final', 'beforeCleanup'].includes(phase));
  assert.equal(witness.cleanup, phase === 'final' ? 'complete' : 'unverified');
  assert.equal(witness.responses.length, stages.length);
  assert.equal(witness.commitments.length, stages.length);
  assert.equal(witness.snapshots.length, 2);
  assert.deepEqual(report.snapshots, witness.snapshots);
  for (const s of report.snapshots) {
    const snapshot = checkSnapshot(f, p, s);
    snapshot.entries = entries(f, s.ledger, {
      latestLedger: s.ledger,
      entries: s.entries,
    });
    expected.snapshots.push(snapshot);
  }
  const [a, b] = expected.snapshots;
  assert(
    b.ledger > a.ledger &&
      b.time >= a.time &&
      b.checkedAt >= a.checkedAt &&
      b.id !== a.id &&
      b.time < a.time + 180,
  );
  assert.equal(a.validator.token, b.validator.token);
  assert.deepEqual(a.entries, b.entries);
  if (b.ledger === a.ledger + 1)
    assert.equal(
      Buffer.from(
        decode('LedgerHeader', b.headerXdr).previousLedgerHash.toBytes(),
      ).toString('hex'),
      a.id,
    );
  const rebuilt = fixture(f.passphrase, Buffer.from(f.wasm));
  assert.equal(rebuilt.address, f.address);
  const wires = [];
  for (const [i, stage] of stages.entries()) {
    const ledger = i === 9 ? b.ledger : a.ledger;
    const wire = classify(rebuilt, stage, witness.responses[i], p);
    assert.deepEqual(report.rows[i].wire, wire);
    assert.equal(wire.latestLedger, ledger);
    const mode = ['record', 'missingCode'].includes(stage)
      ? 'record'
      : i === 0
        ? 'default'
        : 'enforce';
    const creation = stage === 'missingCode',
      auth = stage === 'surplus' ? [rebuilt.auth] : [];
    const estimate =
      i === 2 ? wires[1] : i > 2 && !creation ? wires[2] : undefined;
    const { wire: envelope, ...tx } = unsigned(
      rebuilt,
      a.time,
      creation ? 'create' : 'upload',
      estimate,
      auth,
      stage === 'sequence' ? 1n : 0n,
    );
    assert.equal(
      decode('TransactionEnvelope', envelope).v1.tx.operations.length,
      1,
    );
    const responseHash = witness.commitments[i];
    assert.match(responseHash, /^[0-9a-f]{64}$/);
    const row = {
      stage,
      kind: creation ? 'CreateContractV2' : 'UploadContractWasm',
      inputAuth: auth.map(enc),
      functionHash: hash((creation ? rebuilt.create : rebuilt.upload).toXdr()),
      ledger,
      mode,
      config: i === 5 ? { instructionLeeway: 200000 } : null,
      ...tx,
      wire,
      responseHash,
      sanitizedDigest: hash(JSON.stringify(wire)),
    };
    if (i >= 6 && i <= 8)
      Object.assign(row, controlResult(rebuilt, stage, wire, ledger));
    else row.decoded = validate(rebuilt, ledger, wire);
    expected.rows.push(row);
    wires.push(wire);
  }
  stable(wires[0], wires[1]);
  for (const i of [3, 4, 9]) stable(wires[2], wires[i]);
  for (const i of [1, 5])
    for (const k of ['results', 'events', 'stateChanges'])
      assert.deepEqual(wires[2][k], wires[i][k]);
  assert(
    expected.rows[5].decoded.instructions >
      expected.rows[2].decoded.instructions,
  );
  Object.assign(expected, {
    isolation: 'checked',
    cleanup: witness.cleanup,
    infrastructure: 'established',
    identity: 'verified',
    recordMatchesEnforcement:
      wires[1].transactionData === wires[2].transactionData,
    sameLedger: 'stable',
    nextLedger: { sameResources: true, feeDelta: '0', instructionDelta: 0 },
    simulation: 'completed',
    optionB: 'stable unsigned upload',
  });
  excludeIdentity(JSON.stringify(report), f);
  assert.deepEqual(report, expected);
}
export async function isolated(env, report, work) {
  let failure;
  try {
    report.runtime = env.start();
    if (env.witness)
      env.witness.runtime = globalThis.structuredClone(report.runtime);
    report.isolation = 'checked';
    if (env.witness) env.witness.isolation = 'checked';
    await work();
  } catch (e) {
    failure = e;
    env.capture?.(e);
  } finally {
    try {
      env.cleanup();
      report.cleanup = 'complete';
      if (env.witness) env.witness.cleanup = 'complete';
    } catch {
      report.cleanup = 'failed';
      if (!failure) {
        env.at?.('cleanup');
        failure = new Failure('cleanupFailed');
      }
    }
  }
  if (failure) throw failure;
}
