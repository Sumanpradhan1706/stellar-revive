import { createHash } from 'node:crypto';
import type { Checkpoint } from './checkpoint.js';
import { assessEnvironment } from './ci.js';
import { compareCheckpoints, recoveryPlan } from './recovery.js';

function freeze<T>(value: T): Readonly<T> {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function consistent(a: Checkpoint, b: Checkpoint) {
  const comparison = compareCheckpoints(a, b);
  if (
    a.blueprintDigest !== b.blueprintDigest ||
    comparison.changes.some((r) =>
      ['inconsistent-same-ledger', 'ledger-regression'].includes(r.reason),
    )
  )
    throw Error('Incompatible recovery evidence.');
  return comparison.changes;
}

function start(
  baseline: Checkpoint,
  disrupted: Checkpoint,
  mode: 'synthetic' | 'observational',
) {
  consistent(baseline, disrupted);
  const initial = assessEnvironment(baseline, disrupted);
  const version = 'sr009-recovery-session-1';
  const id = createHash('sha256')
    .update(
      JSON.stringify([
        version,
        initial.version,
        mode,
        baseline.digest,
        disrupted.digest,
      ]),
    )
    .digest('hex');
  const steps = recoveryPlan(baseline, disrupted).actions.map(
    ({
      id,
      type,
      action,
      dependencies,
      blockedBy,
      decision,
      preconditions,
    }) => ({
      id,
      type,
      action,
      dependencies,
      blockedBy,
      decision,
      preconditions,
    }),
  );
  const session = freeze({
    version,
    id,
    mode,
    project: initial.project,
    network: initial.network,
    baseline: initial.before,
    disrupted: initial.current,
    steps,
    executable: false,
  } as const);
  evidence.set(session, { baseline, disrupted, initial });
  return session;
}
export type RecoverySession = ReturnType<typeof start>;
const evidence = new WeakMap<
  RecoverySession,
  {
    baseline: Checkpoint;
    disrupted: Checkpoint;
    initial: ReturnType<typeof assessEnvironment>;
  }
>();
export function beginRecovery(baseline: Checkpoint, disrupted: Checkpoint) {
  return start(baseline, disrupted, 'observational');
}

type Action = ReturnType<typeof recoveryPlan>['actions'][number];
const goals = {
  account: 'account-found',
  asset: 'identity-resolved',
  trustline: 'trustline-authorized',
  contract: 'code-match',
} as const;
function objective(row: Action, blockedBy: string[]) {
  if (
    row.ledger === 'unsupported' ||
    row.before?.reason === 'unsupported-executable'
  )
    return 'unsupported';
  if (row.configuration === 'conflicting-identity') return 'conflict';
  if (blockedBy.length) return 'blocked';
  if (
    !row.before?.complete ||
    row.before.reason !== goals[row.type] ||
    !row.after?.complete ||
    row.configuration !== 'unchanged' ||
    ['unknown', 'unavailable'].includes(row.ledger)
  )
    return 'unverifiable';
  if (row.after.reason === goals[row.type]) return 'satisfied';
  if (row.type === 'trustline' && row.after.state === 'present')
    return 'requires-review';
  return 'failed';
}
type Outcome =
  | 'simulated'
  | 'no-action'
  | 'requires-review'
  | 'failed'
  | 'blocked'
  | 'unsupported'
  | 'interrupted'
  | 'unresolved';
type History = {
  id: string;
  action: Action['action'];
  outcome: Outcome;
  blockedBy: string[];
};

function evaluate(
  session: RecoverySession,
  current: Checkpoint,
  history: History[],
) {
  const inputs = evidence.get(session);
  if (!inputs) throw Error('Unregistered recovery session.');
  const { baseline, disrupted, initial } = inputs;
  const since = consistent(disrupted, current);
  consistent(baseline, current);
  const strict = assessEnvironment(baseline, current);
  const unavailable = new Set<string>();
  const resources = recoveryPlan(baseline, current).actions.map((row, i) => {
    const original = initial.resources[i]!,
      post = strict.resources[i]!,
      change = since[i]!;
    const blockedBy = row.dependencies.filter(
      (d) => unavailable.has(d) || row.blockedBy.includes(d),
    );
    const result = objective(row, blockedBy);
    const transition = history[i];
    const rejected =
      !!transition && !['no-action', 'simulated'].includes(transition.outcome);
    const identityReview =
      original.configuration === 'conflicting-identity' ||
      change.configuration === 'conflicting-identity';
    const disruptionReview =
      ['unknown', 'unsupported', 'unavailable'].includes(original.ledger) ||
      original.configuration !== 'unchanged';
    if (
      result !== 'satisfied' ||
      rejected ||
      identityReview ||
      disruptionReview
    )
      unavailable.add(row.id);
    const review =
      post.attention ||
      result !== 'satisfied' ||
      identityReview ||
      rejected ||
      disruptionReview;
    return {
      id: row.id,
      type: row.type,
      objective: goals[row.type],
      result,
      blockedBy,
      original,
      post,
      sinceDisruption: change.classification,
      identityReview,
      disruptionReview,
      review,
      functionalResolution:
        original.attention &&
        result === 'satisfied' &&
        !unavailable.has(row.id),
      resolved: original.attention && !review,
      newFinding: !original.attention && review,
      transition: transition ?? null,
    };
  });
  const count = (result: string) =>
    resources.filter((r) => r.result === result).length;
  const satisfied = count('satisfied');
  const simulation =
    session.mode === 'observational'
      ? 'none'
      : history.some((h) => h.outcome === 'interrupted')
        ? 'interrupted'
        : history.some((h) => h.outcome === 'failed') ||
            resources.some(
              (r) =>
                r.transition?.outcome === 'simulated' && r.result === 'failed',
            )
          ? 'failed'
          : unavailable.size
            ? 'incomplete'
            : 'verified-synthetic';
  const attention = resources.some((r) => r.review) || strict.exitCode !== 0;
  const status = !attention
    ? 'satisfied'
    : simulation === 'failed' || simulation === 'interrupted' || satisfied === 0
      ? 'unresolved'
      : 'partial';
  return freeze({
    version: 'sr009-recovery-report-1',
    session,
    current: strict.current,
    status,
    simulation,
    strictStatus: strict.status,
    objectivesMet: satisfied === resources.length,
    counts: {
      total: resources.length,
      satisfied,
      blocked: count('blocked'),
      failed: count('failed'),
      review: resources.filter((r) => r.review).length,
    },
    resources,
    advisoryOnly: true,
    externalWrites: 0,
    submissionHistory: strict.submissionHistory,
    provenance: strict.provenance,
    reset: strict.reset,
    atomic: false,
    exitCode: attention ? 2 : 0,
  } as const);
}
export type RecoveryReport = ReturnType<typeof evaluate>;
export function verifyRecovery(session: RecoverySession, current: Checkpoint) {
  if (!evidence.has(session) || session.mode !== 'observational')
    throw Error('Invalid observational session.');
  return evaluate(session, current, []);
}

// Internal fixture cursor. No effects, submission hooks or caller-defined plans.
// Recompute advice after every observation. Issue one immutable ticket at a time.
export function syntheticCursor(baseline: Checkpoint, disrupted: Checkpoint) {
  const session = start(baseline, disrupted, 'synthetic');
  let latest = disrupted,
    closed = false;
  const history: History[] = [];
  const stopped = new Set<string>();
  function inspect() {
    const row = recoveryPlan(baseline, latest).actions[history.length];
    if (!row) return null;
    const blockedBy = row.dependencies.filter(
      (d) => row.blockedBy.includes(d) || stopped.has(d),
    );
    const result = objective(row, blockedBy);
    const eligible =
      result === 'failed' &&
      [
        'review-account',
        'review-trustline',
        'review-wasm-upload',
        'review-contract-creation',
      ].includes(row.action);
    const state = blockedBy.length
      ? 'blocked'
      : eligible
        ? 'pending'
        : result === 'unsupported'
          ? 'unsupported'
          : result === 'unverifiable'
            ? 'unresolved'
            : row.action === 'no-action' && result === 'satisfied'
              ? 'no-action'
              : 'requires-review';
    return freeze({
      id: row.id,
      action: row.action,
      state,
      blockedBy,
    } as const);
  }
  let ticket = inspect();
  return Object.freeze({
    next: () => ticket,
    advance(
      step: NonNullable<typeof ticket>,
      event: 'observe' | 'simulate' | 'fail' | 'interrupt',
      observation: Checkpoint,
    ) {
      if (!ticket || ticket !== step || closed)
        throw Error('Invalid recovery step.');
      let outcome: Outcome;
      if (event === 'interrupt') {
        outcome = 'interrupted';
      } else if (ticket.state === 'pending') {
        if (event !== 'simulate' && event !== 'fail')
          throw Error('Invalid transition.');
        outcome = event === 'simulate' ? 'simulated' : 'failed';
      } else {
        if (event !== 'observe') throw Error('Invalid transition.');
        outcome = ticket.state;
      }
      const changes = consistent(latest, observation);
      if (
        event === 'simulate' &&
        changes.some(
          (r) =>
            r.configuration !== 'unchanged' ||
            (r.id !== ticket!.id &&
              r.before?.complete &&
              (['changed', 'unknown'].includes(r.ledger) ||
                (r.ledger === 'missing' &&
                  r.before.reason !== r.after?.reason))),
        )
      )
        throw Error('Unexpected simulation drift.');
      consistent(baseline, observation);
      if (event !== 'simulate' && observation !== latest)
        throw Error('Unexpected observation.');
      const row = recoveryPlan(baseline, observation).actions[history.length]!;
      const result = objective(row, row.blockedBy);
      if (outcome === 'simulated' && result !== 'satisfied')
        outcome = result === 'requires-review' ? 'requires-review' : 'failed';
      if (
        result !== 'satisfied' ||
        outcome === 'failed' ||
        outcome === 'blocked'
      )
        stopped.add(ticket.id);
      history.push({
        id: ticket.id,
        action: ticket.action,
        outcome,
        blockedBy: ticket.blockedBy,
      });
      latest = observation;
      if (event === 'interrupt') {
        for (const step of session.steps.slice(history.length))
          history.push({
            id: step.id,
            action: step.action,
            outcome: 'interrupted',
            blockedBy: step.blockedBy,
          });
      }
      ticket = inspect();
    },
    finish(current: Checkpoint) {
      if (closed || ticket) throw Error('Incomplete or closed simulation.');
      consistent(latest, current);
      const report = evaluate(session, current, history);
      closed = true;
      return report;
    },
  });
}
