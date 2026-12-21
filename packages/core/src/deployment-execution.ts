import { randomUUID } from 'node:crypto';
import {
  artifactDigest,
  plainFields,
  type SourceEvidence,
} from './transactions.js';
import {
  blockRecord,
  checksum,
  clockSeconds,
  terminal,
  transition,
  type Journal,
  type TransactionAttempt,
  type Snapshot,
} from './attempts.js';
import {
  deploymentAnchor,
  reviewedDeployment,
  deploymentSource,
  deploymentText,
  type DeploymentIntent,
  type PreparedDeployment as Prepared,
} from './deployment.js';
import { bounded } from './lifecycle.js';

type Selection = {
  network: 'testnet';
  operation: Prepared['operation'];
  hash: string;
  digest: string;
};
type Approval = Selection & { confirm: true };
interface Files {
  intent: DeploymentIntent;
  bytes: Uint8Array;
  text: string;
  signed: string;
}
interface Checks {
  journal: Journal;
  load: () => Promise<Files>;
  verifyDeployment: (p: Prepared, bytes: Uint8Array, signed: string) => void;
  recheckDeployment: (
    p: Prepared,
    bytes: Uint8Array,
    signed: string,
    signal: AbortSignal,
  ) => Promise<{
    source: unknown;
    anchor: NonNullable<Prepared['observation']['anchor']>;
    observation: {
      protocol: number;
      ledger: number;
      code: string;
      instance: string;
    };
  }>;
}
type Dispatch = (
  p: Prepared,
  bytes: Uint8Array,
  signed: string,
  approval: Approval,
  record: TransactionAttempt,
  signal: AbortSignal,
  verifyClaim: () => Promise<void>,
) => Promise<string>;
interface History {
  journal: Journal;
  deploymentHistory: (
    p: Prepared,
    signedDigest: string,
    ledger: number,
    signal: AbortSignal,
  ) => Promise<{
    status: string;
    latest: number;
    closeTime: number;
    oldest: number;
    oldestCloseTime: number;
    ledger?: number;
    includedAt?: number;
  }>;
  deploymentEffects: (
    p: Prepared,
    ledger: number,
    signal: AbortSignal,
  ) => Promise<{
    ledger: number;
    currentCode: string;
    currentInstance: string;
    initialization: string;
  }>;
}
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Deployment validation failed.');
}
function current(p: Prepared) {
  const now = clockSeconds();
  check(now >= p.minTime && now < p.maxTime);
  return now;
}
function follows(ledger: number, time: number, prior: number, close: number) {
  return ledger === prior ? time === close : ledger > prior && time > close;
}
function report(state: string, exit: number, hash: string) {
  return { state, exit, hash };
}
function reserve(
  p: Prepared,
  digest: string,
  signed: string,
  e: SourceEvidence,
  prior?: Snapshot,
): TransactionAttempt {
  const now = current(p);
  return {
    version: 4,
    id: randomUUID(),
    intent: {
      operation: 'SorobanDeployment',
      sourceAddress: p.intent.source,
      validForSeconds: Number(p.intent.validitySeconds),
      prepared: p,
    },
    hash: p.hash,
    digest,
    signedDigest: artifactDigest(signed),
    sequence: String(BigInt(e.sequence) + 1n),
    minTime: p.minTime,
    maxTime: p.maxTime,
    observedLedger: e.ledger,
    closeTime: e.closeTime,
    createdAt: now,
    updatedAt: now,
    previous: prior ? checksum(prior.record) : null,
    state: 'reserved',
    ledger: null,
    includedAt: null,
  };
}
type Anchor = NonNullable<Prepared['observation']['anchor']>;
function consistent(
  before: SourceEvidence,
  prior: Anchor | undefined,
  after: SourceEvidence,
  anchor: Anchor,
) {
  check(
    follows(after.ledger, after.closeTime, before.ledger, before.closeTime),
  );
  if (after.ledger === before.ledger) {
    // Both sources have passed the same strict schema in canonical key order.
    check(JSON.stringify(after) === JSON.stringify(before));
    if (prior)
      check(
        anchor.headerHash === prior.headerHash &&
          anchor.previousHash === prior.previousHash &&
          anchor.accountHash === prior.accountHash,
      );
  } else if (prior) {
    check(anchor.headerHash !== prior.headerHash);
    // A gap proves no ancestry. Compare predecessor only for adjacent heights.
    if (after.ledger === before.ledger + 1)
      check(anchor.previousHash === prior.headerHash);
  }
}
export function submitDeployment(
  selection: Selection,
  approval: Approval | undefined,
  services: Checks,
) {
  return coordinateDeployment(selection, approval, services);
}
// Internal composition point for controlled tests only. No production dispatch port.
export async function coordinateDeployment(
  selection: Selection,
  approval: Approval | undefined,
  s: Checks,
  dispatch?: Dispatch,
) {
  const fields = ['network', 'operation', 'digest', 'hash'];
  check(plainFields(selection, fields));
  const { network, operation, digest, hash } = selection;
  check(
    network === 'testnet' &&
      (operation === 'upload' || operation === 'create') &&
      typeof digest === 'string' &&
      typeof hash === 'string' &&
      /^[a-f0-9]{64}$/.test(hash) &&
      /^[a-f0-9]{64}$/.test(digest),
  );
  if (approval !== undefined) {
    check(
      plainFields(approval, [...fields, 'confirm']) &&
        approval.confirm === true &&
        approval.network === network &&
        approval.operation === operation &&
        approval.digest === digest &&
        approval.hash === hash,
    );
    approval = Object.freeze({ ...approval });
  }
  async function files() {
    const { intent, text, signed, bytes } = await s.load();
    const p = reviewedDeployment(text, digest, hash, intent);
    check(
      p.operation === operation &&
        deploymentText(p) === text &&
        typeof signed === 'string' &&
        signed.length <= 16384,
    );
    s.verifyDeployment(p, bytes, signed);
    current(p);
    return { p, bytes, signed };
  }
  const initial = await files();
  const { p, signed } = initial;
  const prior = await s.journal.latest(p.intent.source);
  if (prior && !terminal(prior.record.state))
    return report('source-reserved', 2, hash);
  if (
    prior &&
    (BigInt(prior.record.sequence) > BigInt(p.source.sequence) ||
      prior.record.hash === hash ||
      prior.record.updatedAt > current(p))
  )
    return report('sequence-consumed', 2, hash);
  async function inspect(input: typeof initial) {
    check(input.signed === signed);
    const {
      source,
      observation: o,
      anchor: rawAnchor,
    } = await bounded(
      (signal) => s.recheckDeployment(input.p, input.bytes, signed, signal),
      32000,
    );
    const anchor = deploymentAnchor.parse(rawAnchor);
    const e = deploymentSource(p.intent, source, current(p));
    check(
      o.protocol === p.observation.protocol &&
        o.code === p.observation.code &&
        o.instance === 'missing' &&
        o.ledger === e.ledger,
    );
    check(
      follows(e.ledger, e.closeTime, p.source.ledger, p.source.closeTime) &&
        (!prior ||
          follows(
            e.ledger,
            e.closeTime,
            prior.record.ledger!,
            prior.record.includedAt!,
          )),
    );
    for (const key of [
      'sequence',
      'baseFeeStroops',
      'baseReserveStroops',
      'masterWeight',
      'low',
      'medium',
    ] as const)
      check(e[key] === p.source[key]);
    consistent(p.source, p.observation.anchor, e, anchor);
    return { source: e, anchor };
  }
  const { source: first, anchor: firstAnchor } = await inspect(initial);
  if (!approval || !dispatch)
    return {
      ...report(
        approval ? 'execution-disabled' : 'preview',
        approval ? 2 : 0,
        hash,
      ),
      operation,
      ledger: first.ledger,
      execution: false,
    };
  const candidate = reserve(p, digest, signed, first, prior);
  const expectedClaim = checksum(candidate);
  let claim: Snapshot;
  try {
    claim = await s.journal.append(prior, candidate);
    check(checksum(claim.record) === expectedClaim);
  } catch {
    return report('check-journal', 3, hash);
  }
  let uncertain: Snapshot;
  try {
    const { source: fresh, anchor } = await inspect(await files());
    consistent(first, firstAnchor, fresh, anchor);
    await s.journal.verify(claim);
    check(checksum(claim.record) === expectedClaim);
    const next = transition(
      claim.record,
      'submission-uncertain',
      null,
      fresh,
      current(p),
    );
    const expected = checksum(next);
    uncertain = await s.journal.append(claim, next);
    check(checksum(uncertain.record) === expected);
  } catch {
    try {
      await s.journal.append(
        claim,
        blockRecord(claim.record, {
          stage: 'final-inspection',
          reason: 'internal-validation',
        }),
      );
    } catch {
      return report('check-journal', 3, hash);
    }
    return report('blocked', 2, hash);
  }
  let acknowledgement = 'unknown';
  try {
    const last = await files();
    check(last.signed === signed);
    await s.journal.verify(uncertain);
    const now = current(p);
    check(
      now >= uncertain.record.updatedAt &&
        now - uncertain.record.closeTime <= 30,
    );
    const permit = approval;
    const status = await bounded(
      (signal) =>
        dispatch(
          last.p,
          last.bytes,
          signed,
          permit,
          uncertain.record,
          signal,
          async () => {
            await s.journal.verify(uncertain);
            signal.throwIfAborted();
            check(current(p) >= uncertain.record.updatedAt);
          },
        ),
      10000,
    );
    if (['PENDING', 'DUPLICATE', 'ERROR', 'TRY_AGAIN_LATER'].includes(status))
      acknowledgement = status;
  } catch {
    /* No safe basis to repeat the request. */
  }
  const state = ['PENDING', 'DUPLICATE'].includes(acknowledgement)
    ? 'pending-confirmation'
    : 'unresolved';
  try {
    await s.journal.append(uncertain, transition(uncertain.record, state));
  } catch {
    return report('check-journal', 3, hash);
  }
  return { ...report(state, 3, hash), acknowledgement };
}

export async function reconcileDeployment(hash: string, s: History) {
  check(typeof hash === 'string' && /^[a-f0-9]{64}$/.test(hash));
  const snap = await s.journal.find(hash);
  check(snap && snap.record.hash === hash);
  const a = snap.record;
  if (a.version !== 4 || a.state === 'reserved' || a.state === 'blocked')
    return report('historical-block', 2, hash);
  const p = a.intent.prepared;
  let result: TransactionAttempt = a;
  if (!terminal(a.state)) {
    try {
      await s.journal.verify(snap);
      const r = await bounded(
        (signal) =>
          s.deploymentHistory(p, a.signedDigest, a.observedLedger, signal),
        16000,
      );
      check(
        r.closeTime <= clockSeconds() &&
          follows(r.latest, r.closeTime, a.observedLedger, a.closeTime),
      );
      if (r.oldest >= a.observedLedger)
        check(
          follows(r.oldest, r.oldestCloseTime, a.observedLedger, a.closeTime),
        );
      else check(r.oldestCloseTime < a.closeTime);
      if (r.status === 'NOT_FOUND')
        return report(
          a.state === 'pending-confirmation'
            ? 'pending-confirmation'
            : 'unresolved',
          3,
          hash,
        );
      check(
        (r.status === 'SUCCESS' || r.status === 'FAILED') &&
          r.ledger &&
          r.includedAt &&
          r.ledger > a.observedLedger &&
          r.includedAt > a.closeTime &&
          r.includedAt >= p.minTime &&
          r.includedAt <= p.maxTime &&
          follows(r.latest, r.closeTime, r.ledger, r.includedAt) &&
          follows(r.ledger, r.includedAt, r.oldest, r.oldestCloseTime),
      );
      result = transition(
        a,
        r.status === 'SUCCESS' ? 'confirmed-success' : 'confirmed-failure',
        r.ledger,
        undefined,
        clockSeconds(),
        r.includedAt,
      );
    } catch {
      return report('unverified-history', 3, hash);
    }
    try {
      await s.journal.append(snap, result);
    } catch {
      return report('check-journal', 3, hash);
    }
  }
  const success = result.state === 'confirmed-success';
  const outcome = {
    ...report(result.state, success ? 0 : 4, hash),
    operation: p.operation,
    ledger: result.ledger,
    included: true,
    expectedReturn: success,
    expectedEffect: success ? 'verified-in-metadata' : 'failed',
  };
  if (!success) return outcome;
  try {
    const effects = await bounded(
      (signal) => s.deploymentEffects(p, result.ledger!, signal),
      16000,
    );
    const verified =
      effects.ledger >= result.ledger! &&
      effects.currentCode === 'verified' &&
      (p.operation === 'upload' ||
        (effects.currentInstance === 'verified' &&
          effects.initialization === 'matches-constructor'));
    return { ...outcome, effects, exit: verified ? 0 : 2 };
  } catch {
    return { ...outcome, effects: 'unavailable', exit: 2 };
  }
}
