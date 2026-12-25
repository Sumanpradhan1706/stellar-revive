import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { performance } from 'node:perf_hooks';

const words = (s) => new Set(s.split(' '));
const stages = words(
  'dependencies acquisition image binaries creation isolation environment credentials genesis validator upgrade captive history rpc network synchronization source configuration recording candidate repeat rebuild leeway controls subsequent verification publication cleanup',
);
const phases = words(
  'setup initial-readiness post-resume-readiness pre-suspension-validator frozen-validator captive-sync frozen-health frozen-latest network-identity version-identity source-configuration default record candidate repeat rebuild leeway surplus sequence missingCode next verification publication cleanup',
);
const reasons = words(
  'invalidEvidence invalidConfiguration timeout cancelled transport unavailable exit malformed unsupported inconclusive rpcValidation hostApplication simulatorFailure identityMismatch suspension resume boundaryMismatch cleanupFailed invalidEnvelope idMismatch invalidParameters methodUnavailable malformedError startupUnavailable ingestionUnavailable ledgerUnavailable staleLedger internalError unsupportedServerError httpFailure unknownFailure readinessExhausted ledgerRegression',
);
const methods = words(
  'getHealth getNetwork getVersionInfo getLatestLedger getLedgerEntries simulateTransaction',
);
const allowed = new Map([
  ['getHealth', words('initial-readiness post-resume-readiness frozen-health')],
  ['getLatestLedger', words('frozen-latest')],
  ['getNetwork', words('network-identity')],
  ['getVersionInfo', words('version-identity')],
  ['getLedgerEntries', words('source-configuration')],
  [
    'simulateTransaction',
    words(
      'default record candidate repeat rebuild leeway surplus sequence missingCode next',
    ),
  ],
]);
const flags = words(
  'validatorReady suspended resumed frozenRead captiveSynced healthy latestReached boundaryVerified',
);
const bounded = (n, max = 2147483647, min = 0) =>
  Number.isSafeInteger(n) && n >= min && n <= max;
export const clock = () => Math.floor(performance.now());
export class Failure extends Error {
  constructor(reason, exitCode, rpcCode) {
    super(reasons.has(reason) ? reason : 'unknownFailure');
    if (bounded(exitCode, 255)) this.exitCode = exitCode;
    if (bounded(rpcCode, 2147483647, -2147483648)) this.rpcCode = rpcCode;
  }
}
function reasonOf(e) {
  if (e instanceof Failure && reasons.has(e.message)) return e.message;
  return e instanceof assert.AssertionError
    ? 'invalidEvidence'
    : 'unknownFailure';
}
export function tracker(protocol, now = clock) {
  assert([27, 30].includes(protocol));
  const start = now(),
    history = [],
    milestones = {},
    elapsed = () => Math.min(3600000, Math.max(0, Math.floor(now() - start)));
  const transientCounts = {};
  let stage = 'dependencies',
    phase = 'setup',
    attempt = 1,
    request = {},
    lastStage = null,
    lastMethod = null,
    ledger = null,
    deadline = null,
    transients = 0,
    primary;
  const context = () => ({
    stage,
    phase,
    attempt,
    ...request,
    elapsedMs: elapsed(),
    remainingMs: deadline === null ? null : Math.max(0, deadline - now()),
  });
  function event(outcome) {
    assert(
      reasons.has(outcome) ||
        ['success', 'waiting', 'response'].includes(outcome) ||
        flags.has(outcome),
    );
    history.push({ ...context(), outcome, ledger });
    while (
      history.length > 24 ||
      Buffer.byteLength(JSON.stringify(history)) > 6144
    )
      history.shift();
  }
  function at(s, p) {
    assert(stages.has(s));
    stage = s;
    if (p !== undefined) {
      assert(phases.has(p));
      phase = p;
      request = {};
    } else if (['verification', 'publication', 'cleanup'].includes(s)) {
      phase = s;
      request = {};
      deadline = null;
      attempt = 1;
    }
  }
  function describe(e) {
    if (primary) return globalThis.structuredClone(primary);
    const reason = reasonOf(e);
    if (
      e instanceof Failure &&
      bounded(e.rpcCode, 2147483647, -2147483648) &&
      request.method
    )
      request.rpcCode = e.rpcCode;
    event(reason);
    return {
      protocol,
      ...context(),
      reason,
      lastStage,
      lastMethod,
      ledger,
      milestones: { ...milestones },
      transients,
      transientCounts: { ...transientCounts },
      history: globalThis.structuredClone(history),
      ...(e instanceof Failure && bounded(e.exitCode, 255)
        ? { exitCode: e.exitCode }
        : {}),
    };
  }
  return {
    at,
    describe,
    capture(e) {
      primary ??= describe(e);
    },
    poll(n, end) {
      assert(bounded(n, 515, 1) && bounded(end, Number.MAX_SAFE_INTEGER));
      attempt = n;
      deadline = end;
    },
    finish() {
      deadline = null;
      attempt = 1;
      request = {};
    },
    begin(method, ordinal, p) {
      assert(
        methods.has(method) &&
          bounded(ordinal, 10000, 1) &&
          allowed.get(method).has(p),
      );
      phase = p;
      request = { method, ordinal };
      if (method === 'getLatestLedger') milestones.latestReached = true;
    },
    http(status) {
      assert(bounded(status, 599, 100));
      request.httpStatus = status;
    },
    transient(e) {
      assert(
        e instanceof Failure &&
          [
            'startupUnavailable',
            'ingestionUnavailable',
            'unavailable',
          ].includes(e.message),
      );
      if (e.message === 'unavailable')
        assert(
          e.exitCode === 7 &&
            [
              'initial-readiness',
              'pre-suspension-validator',
              'captive-sync',
            ].includes(phase),
        );
      else {
        assert(
          e.rpcCode === -32603 &&
            request.method === 'getHealth' &&
            phase === 'initial-readiness' &&
            !milestones.healthy,
        );
        request.rpcCode = e.rpcCode;
      }
      transients++;
      transientCounts[e.message] = (transientCounts[e.message] ?? 0) + 1;
      event(e.message);
    },
    mark(flag, n) {
      assert(flags.has(flag));
      milestones[flag] = true;
      if (n !== undefined) {
        assert(bounded(n, 4294967295, 1));
        ledger = n;
      }
      event(flag);
    },
    done() {
      lastStage = stage;
      if (request.method) lastMethod = request.method;
      event('success');
    },
    response() {
      assert(request.method);
      event('response');
    },
    waiting() {
      event('waiting');
    },
  };
}
function bindingFields(b) {
  const { sha, run, attempt, repository, protocol, nonce } = b;
  assert.equal(repository, 'Sumanpradhan1706/stellar-revive');
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.match(nonce, /^[a-f0-9]{32}$/);
  for (const n of [run, attempt]) assert.match(n, /^[1-9]\d{0,19}$/);
  assert([27, 30].includes(protocol));
  return { sha, run, attempt, repository, protocol, nonce };
}
export function failureReport(binding, trace, error, report) {
  const failure = trace.describe(error);
  const result = {
    schema: 'sr4-failure-v2',
    binding: bindingFields(binding),
    failure,
    cleanup: ['complete', 'failed'].includes(report?.cleanup)
      ? report.cleanup
      : 'unverified',
    completedResponses:
      report?.rows?.filter((row) => row.decoded || row.simulator).length ?? 0,
    accepted: false,
  };
  assert(
    failure.protocol === binding.protocol &&
      bounded(result.completedResponses, 10) &&
      Buffer.byteLength(JSON.stringify(result)) <= 8192,
  );
  return result;
}
// Project only safe historical fields. R1 did not record method, phase or code.
export function failureSummary(r) {
  assert(
    r.accepted === false &&
      ['sr4-failure-v1', 'sr4-failure-v2'].includes(r.schema),
  );
  const { protocol } = bindingFields(r.binding),
    f = r.failure;
  assert(
    f.protocol === protocol &&
      stages.has(f.stage) &&
      reasons.has(f.reason) &&
      bounded(f.elapsedMs, 3600000) &&
      bounded(r.completedResponses, 10),
  );
  assert(['complete', 'failed', 'unverified'].includes(r.cleanup));
  const current = r.schema === 'sr4-failure-v2';
  if (current)
    assert(
      phases.has(f.phase) &&
        (f.method === undefined || methods.has(f.method)) &&
        (f.rpcCode === undefined ||
          bounded(f.rpcCode, 2147483647, -2147483648)),
    );
  return {
    protocol,
    stage: f.stage,
    reason: f.reason,
    phase: current ? f.phase : null,
    method: current ? (f.method ?? null) : null,
    rpcCode: current ? (f.rpcCode ?? null) : null,
    cleanup: r.cleanup,
    accepted: false,
  };
}
