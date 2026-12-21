import {
  checksum,
  blockRecord,
  diagnosticReason,
  type Diagnostic,
  clockSeconds,
  reserveRecord,
  terminal,
  transition,
  type Journal,
  type Snapshot,
  type TransactionAttempt,
} from './attempts.js';
import {
  plainFields,
  AuthorizationExpired,
  SourceValidationError,
  validateSource,
  validateChangeSource,
  trustlineQuery,
  type ChangeIntent,
  verifyPrepared,
  type TransactionAdapter,
  type GuardedTransaction,
  type SourceEvidence,
} from './transactions.js';
import { checkedLine, type AccountInspector } from './inspection.js';
import {
  resolveClassic,
  type TrustlineQuery,
  type ProvisioningPlan,
} from './planner.js';
import { parseBindings } from './bindings.js';
import { bounded, DeadlineError } from './lifecycle.js';

export type Approval = {
  network: 'testnet';
  submit: true;
  hash: string;
  digest: string;
};
type History = {
  latest: number;
  oldest: number;
  oldestCloseTime: number;
  closeTime: number;
} & (
  | { status: 'RESET' | 'NOT_FOUND' }
  | { status: 'SUCCESS' | 'FAILED'; ledger: number; includedAt: number }
);
type Pair = {
  headerHash?: string;
  previousHash?: string;
  source: unknown;
  destination: {
    address: string | undefined;
    state: string | undefined;
    ledger: number;
  };
};
export interface CreationServices {
  observationFailure?: (error: unknown) =>
    | {
        reason: Diagnostic['reason'];
        advanced?: Pair | undefined;
        observedLimit?: string;
      }
    | undefined;

  adapter: TransactionAdapter;
  journal: Journal;
  trustlines?: NonNullable<AccountInspector['trustlines']>;
  observe: (
    source: string,
    destination: string,
    signal?: AbortSignal,
    query?: TrustlineQuery,
  ) => Promise<Pair>;
  destination: (
    address: string,
    signal?: AbortSignal,
  ) => Promise<{ state: 'present' | 'absent'; ledger: number }>;
  dispatch: (
    p: GuardedTransaction,
    signed: string,
    approval: Approval,
    record: Exclude<TransactionAttempt, { version: 4 }>,
    signal: AbortSignal,
  ) => Promise<string>;
  history: (
    hash: string,
    signedDigest: string,
    observedLedger: number,
    signal: AbortSignal,
  ) => Promise<History>;
}
export interface Submission {
  artifact: string;
  digest: string;
  signed: string;
  plan: ProvisioningPlan;
  bindings: string;
}
export interface CreationReport {
  exit: 0 | 1 | 2 | 3 | 4;
  state: string;
  hash: string;
  requests: number;
  ledger?: number;
  attemptId?: string;
  destination?: string;
  stage?: Diagnostic['stage'] | 'historical';
  reason?: Diagnostic['reason'] | 'unknown-historical-cause';
  diagnosticPublication?: 'unconfirmed';
  acknowledgement?: string;
  lineState?: 'present' | 'absent' | 'unknown';
  lineLedger?: number;
  lineAuthorized?: boolean;
  observedLimitUnits?: string;
  operation?: 'ChangeTrust';
  holder?: string;
  issuer?: string;
  code?: string;
  assetType?: ChangeIntent['assetType'];
  limitUnits?: string;
  issuerFlags?: number;
  maxFeeStroops?: string;
  maxTime?: number;
  sequence?: string;
}
type Reason = Diagnostic['reason'];
class GuardFailure extends Error {
  constructor(readonly reason: Reason) {
    super(reason);
  }
}
function check(
  value: unknown,
  reason: Reason = 'internal-validation',
): asserts value {
  if (!value) throw new GuardFailure(reason);
}
function failure(error: unknown): Reason {
  if (error instanceof GuardFailure || error instanceof SourceValidationError)
    return (
      diagnosticReason.safeParse(error.reason).data ?? 'internal-validation'
    );
  if (error instanceof DeadlineError) return 'rpc-timeout';
  if (error instanceof AuthorizationExpired) return 'authorization-expired';
  return 'internal-validation';
}
async function journalStep<T>(
  operation: () => Promise<T>,
  reason: 'journal-publication' | 'reservation-integrity',
) {
  try {
    return await operation();
  } catch {
    throw new GuardFailure(reason);
  }
}
function blockedInfo(a: TransactionAttempt) {
  if (a.version !== 1 && a.diagnostic) return a.diagnostic;
  if (a.state === 'blocked')
    return { stage: 'historical', reason: 'unknown-historical-cause' } as const;
  return {};
}
function validWindow(p: GuardedTransaction) {
  const now = clockSeconds();
  check(now >= p.minTime);
  check(now < p.maxTime, 'authorization-expired');
}
function authorized(approval: Approval, p: GuardedTransaction, digest: string) {
  check(
    plainFields(approval, ['network', 'submit', 'hash', 'digest']) &&
      approval.submit === true &&
      approval.network === 'testnet' &&
      approval.hash === p.hash &&
      approval.digest === digest,
  );
}
function current(
  p: GuardedTransaction,
  value: unknown,
  adapter: TransactionAdapter,
) {
  const e =
    p.version === 2
      ? validateChangeSource(p.intent, value, clockSeconds(), adapter)
      : validateSource(p.intent, value, clockSeconds(), adapter);
  if (p.version === 2)
    check(
      'issuerFlags' in e && e.issuerFlags === p.evidence.issuerFlags,
      'issuer-policy',
    );
  check(e.sequence === p.evidence.sequence, 'source-sequence');
  for (const field of ['masterWeight', 'low', 'medium'] as const)
    check(e[field] === p.evidence[field], 'source-authorization');
  for (const field of ['baseReserveStroops', 'baseFeeStroops'] as const)
    check(e[field] === p.evidence[field], 'balance-reserve');
  return e;
}
type Budget = { remaining: number; deadline: number };
type Anchor = { ledger: number; time: number; hash: string | undefined };
function continuity(prior: Anchor, head: Anchor, parent: string | undefined) {
  check(head.ledger >= prior.ledger, 'ledger-regression');
  const same = head.ledger === prior.ledger;
  check(
    same ? head.time === prior.time : head.time > prior.time,
    'header-integrity',
  );
  if (prior.hash) {
    check(
      head.hash && (same ? head.hash === prior.hash : head.hash !== prior.hash),
      'header-integrity',
    );
    if (head.ledger === prior.ledger + 1)
      check(parent === prior.hash, 'header-integrity');
  }
}
async function inspect(
  p: GuardedTransaction,
  s: CreationServices,
  budget: Budget,
  previous?: { e: SourceEvidence; headerHash: string | undefined },
) {
  const { sourceAddress } = p.intent;
  const destinationAddress =
    p.version === 2 ? p.intent.issuerAddress : p.intent.destinationAddress;
  const query = p.version === 2 ? trustlineQuery(p.intent) : undefined;
  const prior = previous?.e ?? p.evidence;
  let anchor: Anchor = {
    ledger: prior.ledger,
    time: prior.closeTime,
    hash:
      previous?.headerHash ??
      (p.version === 2 ? p.evidence.headerHash : undefined),
  };
  for (;;) {
    validWindow(p);
    const left = budget.deadline - performance.now();
    check(left > 0, 'rpc-timeout');
    let pair: Pair;
    let advanced = false;
    try {
      pair = await bounded(
        (signal) => s.observe(sourceAddress, destinationAddress, signal, query),
        Math.ceil(left),
      );
    } catch (error) {
      validWindow(p);
      const problem = s.observationFailure?.(error);
      if (!problem) throw error;
      if (
        p.version === 2 &&
        problem.reason === 'trustline-present' &&
        problem.observedLimit !== p.intent.limitUnits
      )
        throw new GuardFailure('trustline-limit-conflict');
      if (problem.reason !== 'ledger-transition')
        throw new GuardFailure(problem.reason);
      check(problem.advanced);
      pair = problem.advanced;
      advanced = true;
    }
    validWindow(p);
    check(performance.now() < budget.deadline, 'rpc-timeout');
    const present = p.version === 1 && pair.destination.state === 'present';
    // A coherent positive observation is only a no-write report.
    const e =
      p.version === 1 && present && !advanced
        ? validateSource(p.intent, pair.source, clockSeconds(), s.adapter)
        : current(p, pair.source, s.adapter);
    check(
      pair.destination.address === destinationAddress &&
        pair.destination.ledger === e.ledger &&
        (p.version === 2
          ? pair.destination.state === 'present'
          : present || pair.destination.state === 'absent'),
      'destination-unknown',
    );
    if (p.version === 2) {
      check(
        'headerHash' in e && e.headerHash === pair.headerHash,
        'header-integrity',
      );
    }
    check(e.ledger >= anchor.ledger, 'ledger-regression');
    if (e.ledger === prior.ledger) {
      // In a split observation the timestamp belongs to the newer header.
      check(
        JSON.stringify({
          ...e,
          closeTime: prior.closeTime,
          ...(advanced && 'headerHash' in prior
            ? { headerHash: prior.headerHash }
            : {}),
        }) === JSON.stringify(prior) && !(present && previous),
        'header-integrity',
      );
    }
    const head = {
      ledger: e.ledger + (advanced ? 1 : 0),
      time: e.closeTime,
      hash: pair.headerHash,
    };
    continuity(anchor, head, pair.previousHash);
    if (!advanced) return { e, present, headerHash: pair.headerHash };
    check(!present, 'destination-present');
    check(
      head.hash && pair.previousHash && head.hash !== pair.previousHash,
      'header-integrity',
    );
    check(budget.remaining > 0, 'ledger-transition');
    budget.remaining--;
    // Keep only a lower bound for continuity. Never use split data for dispatch.
    anchor = head;
  }
}

async function readLine(i: ChangeIntent, s: CreationServices) {
  const lookup = s.trustlines;
  check(lookup);
  const q = trustlineQuery(i);
  const results = await bounded(
    (signal) => lookup('testnet', [q], signal),
    16000,
  );
  check(results.size === 1);
  const r = checkedLine(q, results.get(q.id));
  check(r.state !== 'unknown');
  return r;
}

type LineRead = Awaited<ReturnType<typeof readLine>>;
// A present entry must have changed since its last verified absence. Reusing
// the same modification height also requires the same decoded line.
function consistentLine(current: LineRead, absentAt: number, prior?: LineRead) {
  if (current.state === 'present' && current.lastModifiedLedgerSeq <= absentAt)
    return false;
  if (!prior) return true;
  if (current.ledger < prior.ledger) return false;
  if (current.ledger === prior.ledger)
    return JSON.stringify(current) === JSON.stringify(prior);
  if (
    current.state === 'absent' ||
    current.lastModifiedLedgerSeq > prior.ledger
  )
    return true;
  return (
    prior.state === 'present' &&
    JSON.stringify({ ...current, ledger: prior.ledger }) ===
      JSON.stringify(prior)
  );
}
// Confirmation and subsequent physical observations have separate evidence.
async function followUp(
  a: TransactionAttempt,
  s: CreationServices,
  ledger: number,
  prior?: LineRead,
) {
  if (a.version !== 3) return {};
  try {
    const r = await readLine(a.intent, s);
    check(r.ledger >= ledger && consistentLine(r, a.observedLedger, prior));
    return {
      lineState: r.state,
      lineLedger: r.ledger,
      ...(r.state === 'present'
        ? { lineAuthorized: Boolean(r.flags & 1), observedLimitUnits: r.limit }
        : {}),
    };
  } catch {
    return { lineState: 'unknown' as const };
  }
}
function lineDetails(i: ChangeIntent, maxTime: number, sequence: string) {
  return {
    operation: i.operation,
    holder: i.sourceAddress,
    issuer: i.issuerAddress,
    code: i.code,
    assetType: i.assetType,
    limitUnits: i.limitUnits,
    maxFeeStroops: i.maxFeeStroops,
    maxTime,
    sequence,
  };
}
function recordedLine(a: TransactionAttempt) {
  return a.version === 3 ? lineDetails(a.intent, a.maxTime, a.sequence) : {};
}
async function settle(
  snapshot: Snapshot,
  s: CreationServices,
  requests: number,
  polls: number,
  destination?: string,
  readLedger?: number,
  prior?: LineRead,
): Promise<CreationReport> {
  const a = snapshot.record;
  const base = {
    ...recordedLine(a),
    hash: a.hash,
    attemptId: a.id,
    requests,
    ...(destination ? { destination } : {}),
  };
  let reason = 'outcome-unknown';
  let lastLedger = a.observedLedger,
    lastClose = a.closeTime;
  try {
    for (let i = 0; i < polls; i++) {
      if (i) await new Promise<void>((resolve) => setTimeout(resolve, 500));
      const h = await bounded(
        (signal) => s.history(a.hash, a.signedDigest, a.observedLedger, signal),
        8000,
      );
      if (
        h.status === 'RESET' ||
        h.closeTime > clockSeconds() + 30 ||
        (h.oldest === a.observedLedger
          ? h.oldestCloseTime !== a.closeTime
          : h.oldest < a.observedLedger
            ? h.oldestCloseTime >= a.closeTime
            : h.oldestCloseTime <= a.closeTime) ||
        h.latest < (readLedger ?? 0) ||
        h.latest < lastLedger ||
        (h.latest === lastLedger
          ? h.closeTime !== lastClose
          : h.closeTime <= lastClose)
      ) {
        reason = 'possible-reset';
        break;
      }
      lastLedger = h.latest;
      lastClose = h.closeTime;
      if (h.status === 'SUCCESS' || h.status === 'FAILED') {
        const state =
          h.status === 'SUCCESS' ? 'confirmed-success' : 'confirmed-failure';
        check(
          h.includedAt > a.closeTime &&
            h.ledger > a.observedLedger &&
            h.ledger <= h.latest,
        );
        await s.journal.append(
          snapshot,
          transition(
            a,
            state,
            h.ledger,
            undefined,
            clockSeconds(),
            h.includedAt,
          ),
        );
        return {
          ...base,
          state,
          exit: h.status === 'SUCCESS' ? 0 : 4,
          ledger: h.ledger,
          ...(h.status === 'SUCCESS'
            ? await followUp(a, s, h.latest, prior)
            : {}),
        };
      }
      check(h.status === 'NOT_FOUND');
      if (h.oldest > a.observedLedger + 1) {
        reason = 'history-unavailable';
        break;
      }
      reason =
        destination === 'present'
          ? 'present-unattributed'
          : a.state === 'pending-confirmation'
            ? 'pending-confirmation'
            : 'not-found';
    }
  } catch {
    return { ...base, state: 'outcome-unknown', exit: 3 };
  }
  return { ...base, state: reason, exit: 3 };
}
export async function reconcileCreation(
  hash: string,
  s: CreationServices,
): Promise<CreationReport> {
  const base = { hash, requests: 0 };
  if (!/^[a-f0-9]{64}$/.test(hash))
    return { hash: '', requests: 0, state: 'invalid-hash', exit: 1 };
  try {
    const snapshot = await s.journal.find(hash);
    if (!snapshot) return { ...base, state: 'attempt-not-found', exit: 1 };
    const a = snapshot.record;
    if (a.version === 4)
      return { ...base, state: 'use-reconcile-deployment', exit: 1 };
    if (terminal(a.state))
      return {
        ...base,
        ...recordedLine(a),
        state: a.state,
        ledger: a.ledger!,
        ...(a.state === 'confirmed-success'
          ? await followUp(a, s, a.ledger!)
          : {}),
        attemptId: a.id,
        exit: a.state === 'confirmed-success' ? 0 : 4,
      };
    if (a.state === 'reserved' || a.state === 'blocked')
      return {
        ...base,
        ...recordedLine(a),
        ...blockedInfo(a),
        state: a.state,
        attemptId: a.id,
        exit: 3,
      };
    // Each read verifies Testnet, even after the original authorization expired.
    if (a.version === 3) {
      const line = await readLine(a.intent, s);
      if (
        line.ledger < a.observedLedger ||
        !consistentLine(line, a.observedLedger)
      )
        return { ...base, state: 'possible-reset', exit: 3 };
      return await settle(snapshot, s, 0, 1, line.state, line.ledger, line);
    }
    const d = await bounded(
      (signal) => s.destination(a.intent.destinationAddress, signal),
      16000,
    );
    if (d.ledger < a.observedLedger)
      return { ...base, state: 'possible-reset', exit: 3 };
    return await settle(snapshot, s, 0, 1, d.state, d.ledger);
  } catch {
    return { ...base, state: 'reconciliation-unavailable', exit: 3 };
  }
}

export async function submitCreation(
  input: Submission,
  approval: Approval | undefined,
  s: CreationServices,
): Promise<CreationReport> {
  if (!plainFields(input, ['artifact', 'digest', 'signed', 'plan', 'bindings']))
    return { state: 'invalid-input', hash: '', requests: 0, exit: 1 };
  const { artifact, digest, signed, plan, bindings } = input;
  const verify = () =>
    verifyPrepared(artifact, digest, signed, clockSeconds(), s.adapter);
  let p: GuardedTransaction;
  try {
    check(
      [artifact, digest, signed, bindings].every((v) => typeof v === 'string'),
    );
    p = verify();
    const map = parseBindings(bindings, plan, s.adapter.valid);
    const i = p.intent;
    check(
      plan.network === i.network &&
        plan.project === i.project &&
        map.get(i.source) === i.sourceAddress,
    );
    if (i.operation === 'ChangeTrust') {
      const q = trustlineQuery(i);
      const line = resolveClassic(plan, map, s.adapter.valid).lines.get(q.id);
      check(
        map.get(i.issuer) === q.issuer &&
          line?.holder === q.holder &&
          line.issuer === q.issuer &&
          line.code === q.code &&
          line.assetType === q.assetType,
      );
    } else check(map.get(i.destination) === i.destinationAddress);
    if (approval !== undefined) authorized(approval, p, digest);
  } catch (error) {
    return {
      stage: 'authorization',
      reason: failure(error),
      state: 'invalid-input',
      hash: '',
      requests: 0,
      exit: 1,
    };
  }
  const base = {
    hash: p.hash,
    requests: 0,
    ...(p.version === 2
      ? {
          ...lineDetails(
            p.intent,
            p.maxTime,
            String(BigInt(p.evidence.sequence) + 1n),
          ),
          issuerFlags: p.evidence.issuerFlags,
        }
      : {}),
  };
  let held: Snapshot | undefined;
  let attempted = false;
  let stage: Diagnostic['stage'] = 'initial-inspection';
  const budget = { remaining: 2, deadline: performance.now() + 24000 };
  try {
    const first = await inspect(p, s, budget);
    if (first.present)
      return {
        ...base,
        stage,
        reason: 'destination-present',
        state: 'present-unattributed',
        ledger: first.e.ledger,
        exit: 0,
      };
    stage = 'reservation';
    const head = await journalStep(
      () => s.journal.latest(p.intent.sourceAddress),
      'reservation-integrity',
    );
    if (head) {
      if (!terminal(head.record.state))
        return {
          ...base,
          stage,
          reason: 'source-reserved',
          ...blockedInfo(head.record),
          state: 'source-reserved',
          exit: 2,
        };
      if (
        first.e.ledger < head.record.ledger! ||
        (first.e.ledger === head.record.ledger
          ? first.e.closeTime !== head.record.includedAt
          : first.e.closeTime <= head.record.includedAt!) ||
        BigInt(first.e.sequence) < BigInt(head.record.sequence)
      )
        return {
          ...base,
          stage,
          reason: 'ledger-regression',
          state: 'possible-reset',
          exit: 2,
        };
    }
    validWindow(p);
    // Reading a long local history must not make an old preview look fresh.
    current(p, first.e, s.adapter);
    check(performance.now() < budget.deadline, 'rpc-timeout');
    if (!approval) {
      verify();
      return {
        ...base,
        state: 'preview-ready',
        ledger: first.e.ledger,
        exit: 0,
      };
    }
    const reserved = reserveRecord(p, digest, signed, first.e, head?.record);
    const reservationHash = checksum(reserved);
    held = await journalStep(
      () => s.journal.append(head, reserved),
      'journal-publication',
    );
    check(checksum(held.record) === reservationHash, 'reservation-integrity');
    stage = 'final-inspection';
    const claim = held;
    const final = await inspect(p, s, budget, first);
    validWindow(p);
    if (final.present) {
      const diagnostic = { stage, reason: 'destination-present' } as const;
      stage = 'reservation';
      await journalStep(
        () => s.journal.append(claim, blockRecord(claim.record, diagnostic)),
        'journal-publication',
      );
      return {
        ...base,
        state: 'present-unattributed',
        ...diagnostic,
        ledger: final.e.ledger,
        exit: 0,
      };
    }
    check(checksum(held.record) === reservationHash, 'reservation-integrity');
    authorized(approval, verify(), digest);
    stage = 'uncertainty';
    const uncertain = transition(
      held.record,
      'submission-uncertain',
      null,
      final.e,
    );
    const expected = checksum(uncertain);
    held = await journalStep(
      () => s.journal.append(claim, uncertain),
      'journal-publication',
    );
    stage = 'dispatch-check';
    const active = held;
    await journalStep(() => s.journal.verify(active), 'reservation-integrity');
    check(checksum(held.record) === expected, 'reservation-integrity');
    validWindow(p);
    const verified = verify();
    authorized(approval, verified, digest);
    current(verified, final.e, s.adapter);
    validWindow(p);
    attempted = true;
    const ack = await bounded((signal) => {
      if (active.record.version === 4) throw new Error();
      return s.dispatch(verified, signed, approval, active.record, signal);
    }, 8000);
    const pending = ack === 'PENDING' || ack === 'DUPLICATE';
    held = await s.journal.append(
      active,
      transition(
        active.record,
        pending ? 'pending-confirmation' : 'unresolved',
      ),
    );
    if (!pending)
      return {
        ...base,
        state: 'outcome-unknown',
        requests: 1,
        attemptId: held.record.id,
        exit: 3,
      };
    return { ...(await settle(held, s, 1, 3)), acknowledgement: ack };
  } catch (error) {
    const diagnostic = { stage, reason: failure(error) };
    let publicationFailed = false;
    if (
      held?.record.state === 'reserved' &&
      diagnostic.reason !== 'reservation-integrity'
    ) {
      try {
        await s.journal.append(held, blockRecord(held.record, diagnostic));
      } catch {
        // The write may have reached disk before the error. Never overwrite it.
        publicationFailed = true;
      }
    }
    return {
      ...base,
      ...(!attempted ? diagnostic : {}),
      ...(publicationFailed
        ? { diagnosticPublication: 'unconfirmed' as const }
        : {}),
      requests: attempted ? 1 : 0,
      state: attempted
        ? 'outcome-unknown'
        : diagnostic.reason === 'trustline-present' ||
            diagnostic.reason === 'trustline-limit-conflict'
          ? 'present-unattributed'
          : 'safety-block',
      exit: attempted ? 3 : 2,
      ...(held ? { attemptId: held.record.id } : {}),
    };
  }
}
