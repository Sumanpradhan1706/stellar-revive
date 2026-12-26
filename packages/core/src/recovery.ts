import { isDeepStrictEqual as equal } from 'node:util';
import {
  requireCheckpoint,
  type Checkpoint,
  type PublicSample,
} from './checkpoint.js';
import { createPlan } from './planner.js';

function binding(s: PublicSample) {
  if (s.type === 'account') return s.address;
  if (s.type === 'contract') return s.result?.address ?? null;
  return null;
}
// Observation heights advance even when the value is unchanged. Preserve
// modification heights, live-through ledgers, sequence and exact amounts.
function comparable(sample: PublicSample) {
  return JSON.stringify(sample, (key, value: unknown) =>
    key === 'ledger' ||
    key === 'codeLedger' ||
    key === 'protocol' ||
    key === 'expectedHash'
      ? undefined
      : value,
  );
}
function snapshots(c: Checkpoint) {
  return createPlan(c.blueprint).steps.map((step, i) => {
    const sample = c.samples[i]!;
    const summary = c.resources[i]!;
    const artifact = sample.type === 'contract' ? sample.expectedHash : null;
    return { ...summary, config: step.config, artifact, sample };
  });
}
type Snapshot = ReturnType<typeof snapshots>[number];

function height(s: PublicSample) {
  if (s.type === 'asset' || !s.result) return null;
  if ('ledger' in s.result) return s.result.ledger;
  if ('instance' in s.result) return s.result.instance?.ledger ?? null;
  return null;
}
function previousTTLExpired(before: PublicSample, after: PublicSample) {
  const at = height(after);
  if (
    !at ||
    before.type !== 'contract' ||
    !before.result ||
    !('instance' in before.result)
  )
    return false;
  const entries = [
    before.result.instance,
    'code' in before.result ? before.result.code : null,
  ];
  return entries.some(
    (e) => e?.liveUntilLedgerSeq != null && e.liveUntilLedgerSeq < at,
  );
}

function conflicting(a: Snapshot, b: Snapshot) {
  const old = binding(a.sample),
    current = binding(b.sample);
  return (
    !!(old && current && old !== current) ||
    !!(a.identity && b.identity && !equal(a.identity, b.identity)) ||
    (a.type === 'asset' && !equal(a.config, b.config)) ||
    (a.type === 'contract' &&
      'deployer' in a.config &&
      'deployer' in b.config &&
      a.config.deployer !== b.config.deployer)
  );
}
function ledgerChange(a: Snapshot | undefined, b: Snapshot | undefined) {
  if (!b) return 'not-compared';
  if (a && conflicting(a, b)) return 'conflicting-identity';
  if (b.reason === 'unsupported-executable') return 'unsupported';
  if (b.state === 'unknown') return 'unknown';
  if (b.type === 'asset')
    return b.reason === 'identity-resolved' ? 'not-applicable' : 'blocked';
  if (b.state === 'not-inspected')
    return b.blockedBy.length ? 'blocked' : 'unavailable';
  if (a) {
    const older = height(a.sample),
      newer = height(b.sample);
    if (older && newer && newer < older) return 'unknown';
    // A missing local artifact can make a checkpoint incomplete even when
    // the ledger established that an instance existed at this height.
    if (
      older &&
      newer === older &&
      (comparable(a.sample) !== comparable(b.sample) ||
        ('protocol' in a.sample &&
          'protocol' in b.sample &&
          a.sample.protocol !== null &&
          b.sample.protocol !== null &&
          a.sample.protocol !== b.sample.protocol))
    )
      return 'unknown';
  }
  if (b.state === 'absent' || b.reason === 'no-active-code') return 'missing';
  if (!a || !a.complete || a.state === 'not-inspected') return 'unavailable';
  if (!equal(binding(a.sample), binding(b.sample))) return 'unavailable';
  return comparable(a.sample) === comparable(b.sample)
    ? 'unchanged'
    : 'changed';
}
function configuration(a: Snapshot | undefined, b: Snapshot | undefined) {
  if (!a) return 'newly-configured';
  if (!b) return 'removed';
  if (conflicting(a, b)) return 'conflicting-identity';
  if (
    !equal(a.config, b.config) ||
    !equal(a.dependencies, b.dependencies) ||
    !equal(binding(a.sample), binding(b.sample)) ||
    a.artifact !== b.artifact
  )
    return 'changed';
  return 'unchanged';
}
function classify(
  config: ReturnType<typeof configuration>,
  ledger: ReturnType<typeof ledgerChange>,
  current: Snapshot | undefined,
  blocked: boolean,
) {
  if (config === 'removed' || config === 'conflicting-identity') return config;
  if (ledger === 'unknown' || ledger === 'unsupported') return ledger;
  if (blocked) return 'blocked';
  if (config === 'newly-configured') return config;
  if (ledger === 'missing' || ledger === 'blocked' || ledger === 'unavailable')
    return ledger;
  if (current?.reason === 'artifact-unavailable') return 'unavailable';
  if (
    current?.reason === 'code-different' ||
    ledger === 'changed' ||
    config === 'changed'
  )
    return 'changed';
  return 'unchanged';
}
function describe(
  a: Snapshot | undefined,
  b: Snapshot | undefined,
  blockedBy: string[],
) {
  const config = configuration(a, b);
  const ledger = ledgerChange(a, b);
  const expired = !!(a && b && previousTTLExpired(a.sample, b.sample));
  const classification = classify(config, ledger, b, blockedBy.length > 0);
  const current = b ?? a!;
  const old = a?.sample,
    now = b?.sample;
  const fields =
    old?.type === 'account' &&
    now?.type === 'account' &&
    old.result?.state === 'present' &&
    now.result?.state === 'present'
      ? [
          old.result.balanceStroops !== now.result.balanceStroops
            ? 'balance'
            : null,
          old.sequence !== now.sequence ? 'sequence' : null,
        ].filter(Boolean)
      : [];
  function explain() {
    if (ledger === 'unknown' && b?.state !== 'unknown' && old && now)
      return height(old) === height(now)
        ? 'inconsistent-same-ledger'
        : 'ledger-regression';
    if (config === 'removed') return 'removed-from-blueprint';
    if (config === 'conflicting-identity') return 'identity-conflict';
    if (fields.length) return fields.join('-and-') + '-changed';
    return blockedBy.length ? 'unresolved-dependencies' : current.reason;
  }
  return {
    id: current.id,
    type: current.type,
    classification,
    configuration: config,
    ledger,
    reason: explain(),
    previousTTLExpired: expired,
    dependencies: current.dependencies,
    blockedBy,
    before: a ?? null,
    after: b ?? null,
  } as const;
}
type Change = ReturnType<typeof describe>;
function ready(row: Change) {
  const b = row.after;
  if (
    !b ||
    row.blockedBy.length ||
    row.configuration !== 'unchanged' ||
    row.ledger === 'unknown' ||
    row.ledger === 'unavailable'
  )
    return false;
  if (b.type === 'account') return b.state === 'present';
  return (
    b.reason === 'identity-resolved' || b.reason === 'trustline-authorized'
  );
}
export function compareCheckpoints(before: Checkpoint, after: Checkpoint) {
  requireCheckpoint(before);
  requireCheckpoint(after);
  if (
    before.project !== after.project ||
    before.network !== after.network ||
    before.network !== 'testnet'
  )
    throw new Error('Checkpoint project or network mismatch.');
  if (before.observedAt > after.observedAt)
    throw new Error('Checkpoint times are reversed.');
  const prior = new Map(snapshots(before).map((r) => [r.id, r]));
  const resolved = new Set<string>();
  const changes: Change[] = [];
  for (const current of snapshots(after)) {
    const old = prior.get(current.id);
    prior.delete(current.id);
    const change = describe(
      old,
      current,
      current.dependencies.filter((d) => !resolved.has(d)),
    );
    changes.push(change);
    if (ready(change)) resolved.add(current.id);
  }
  for (const old of prior.values()) changes.push(describe(old, undefined, []));
  const reference = (c: Checkpoint) => ({
    digest: c.digest,
    blueprintDigest: c.blueprintDigest,
    observedAt: c.observedAt,
    complete: c.complete,
  });
  return {
    version: 1,
    mode: 'read-only',
    project: after.project,
    network: after.network,
    before: reference(before),
    after: reference(after),
    atomic: false,
    reset: 'not-inferred',
    changes,
  } as const;
}

function advice(row: Change) {
  const b = row.after;
  if (!b)
    return [
      'manual-review',
      'Confirm configuration removal. Preserve existing ledger resources.',
    ] as const;
  if (row.configuration === 'conflicting-identity')
    return [
      b.type === 'asset' ? 'review-issuer' : 'manual-review',
      'Confirm the intended identities independently. Do not replace an identity.',
    ] as const;
  if (row.ledger === 'unsupported')
    return [
      'unsupported',
      'Review the unsupported executable separately.',
    ] as const;
  if (row.blockedBy.length)
    return [
      'blocked',
      'Resolve the listed prerequisites and inspect again.',
    ] as const;
  if (row.ledger === 'unknown' || row.ledger === 'blocked')
    return ['blocked', 'Obtain fresh, coherent Testnet observations.'] as const;
  if (
    b.reason === 'contract-unbound' ||
    b.reason === 'artifact-unavailable' ||
    b.reason === 'code-different' ||
    (b.type === 'contract' && !b.artifact)
  )
    return [
      'verify-artifact',
      'Verify the contract address and approved local WASM independently.',
    ] as const;
  if (row.configuration !== 'unchanged') {
    return [
      b.type === 'asset' ? 'review-issuer' : 'manual-review',
      'Review the configuration and public bindings before proceeding.',
    ] as const;
  }
  if (row.ledger === 'unavailable' || !row.before?.complete)
    return [
      'manual-review',
      'Establish a trustworthy comparison baseline.',
    ] as const;
  if (row.ledger === 'missing') {
    if (b.type === 'account')
      return [
        'review-account',
        'Review Testnet provisioning or separately approved account creation. Never restore a balance automatically.',
      ] as const;
    if (b.type === 'trustline')
      return [
        'review-trustline',
        'Verify holder, issuer, limit and authorization before considering a trustline.',
      ] as const;
    if (b.type === 'contract') {
      const old = row.before.sample;
      if (
        old.type !== 'contract' ||
        old.result?.kind !== 'wasm' ||
        old.result.code.hash !== b.artifact ||
        (b.sample.type === 'contract' &&
          b.sample.result?.kind === 'missing-code' &&
          b.sample.result.instance.hash !== b.artifact)
      )
        return [
          'verify-artifact',
          'Reconcile executable identity and archive history before any preparation.',
        ] as const;
      return b.reason === 'no-active-code'
        ? ([
            'review-wasm-upload',
            'Check archival status and approved bytes before considering unsigned upload preparation.',
          ] as const)
        : ([
            'review-contract-creation',
            'Check archival status, active code and deterministic address before considering unsigned creation preparation.',
          ] as const);
    }
  }
  if (b.type === 'trustline' && b.reason !== 'trustline-authorized')
    return [
      'manual-review',
      'Review trustline authorization with the issuer.',
    ] as const;
  if (row.ledger === 'changed')
    return [
      'manual-review',
      'Review changed public evidence. Do not recreate an existing resource.',
    ] as const;
  return [
    'no-action',
    b.type === 'contract'
      ? 'No code drift. Verify application state separately.'
      : 'No recovery proposed.',
  ] as const;
}

export function recoveryPlan(before: Checkpoint, after: Checkpoint) {
  const { changes, ...context } = compareCheckpoints(before, after);
  const actions = changes.map((row) => {
    const [action, decision] = advice(row);
    return {
      ...row,
      actionId: 'review:' + row.id,
      action,
      decision,
      preconditions:
        action === 'no-action'
          ? []
          : [
              'Verify checkpoint provenance and current identities.',
              'Reconcile any uncertain submissions and source reservations independently.',
              'Require fresh evidence and separate operator approval before any write.',
            ],
      blockingConditions: [
        ...row.blockedBy,
        ...(action === 'no-action'
          ? []
          : ['submission-history-unchecked', 'operator-review-required']),
      ],
    };
  });
  return {
    ...context,
    mode: 'advisory',
    executable: false,
    submissionHistory: 'unchecked',
    actions,
  } as const;
}
