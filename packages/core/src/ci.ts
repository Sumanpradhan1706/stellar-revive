import type { Checkpoint } from './checkpoint.js';
import { recoveryPlan } from './recovery.js';

export type CiPolicy = 'strict' | 'advisory';

// Completeness describes observation quality. An authoritative absence can
// be complete, and two equally unauthorized trustlines can be unchanged.
function observedHealthy(resource: Checkpoint['resources'][number] | null) {
  return (
    !!resource &&
    resource.complete &&
    !resource.blockedBy.length &&
    [
      'account-found',
      'identity-resolved',
      'trustline-authorized',
      'code-match',
    ].includes(resource.reason)
  );
}

export function assessEnvironment(
  before: Checkpoint,
  current: Checkpoint,
  policy: CiPolicy = 'strict',
) {
  if (policy !== 'strict' && policy !== 'advisory')
    throw Error('Invalid CI policy.');
  // recoveryPlan calls compareCheckpoints, including both provenance checks.
  const plan = recoveryPlan(before, current);
  const resources = plan.actions.map((row) => {
    const attention =
      !observedHealthy(row.before) ||
      !observedHealthy(row.after) ||
      row.classification !== 'unchanged' ||
      row.action !== 'no-action' ||
      row.previousTTLExpired ||
      row.blockedBy.length > 0;
    return {
      id: row.id,
      type: row.type,
      attention,
      classification: row.classification,
      configuration: row.configuration,
      ledger: row.ledger,
      reason: row.reason,
      previous: row.before?.reason ?? null,
      current: row.after?.reason ?? null,
      previousTTLExpired: row.previousTTLExpired,
      blockedBy: row.blockedBy,
      action: row.action,
      decision: row.decision,
    };
  });
  const count = resources.filter((r) => r.attention).length;
  const attention =
    count > 0 ||
    !plan.before.complete ||
    !plan.after.complete ||
    plan.before.blueprintDigest !== plan.after.blueprintDigest;
  const stop = attention && policy === 'strict';
  return {
    version: 'sr008-ci-report-1',
    project: plan.project,
    network: plan.network,
    policy,
    status: attention ? 'attention-required' : 'healthy',
    pipeline: stop ? 'stop' : 'continue',
    exitCode: stop ? 2 : 0,
    before: plan.before,
    current: plan.after,
    counts: {
      total: resources.length,
      attention: count,
      blocked: resources.filter((r) => r.blockedBy.length > 0).length,
    },
    resources,
    mode: plan.mode,
    executable: plan.executable,
    submissionHistory: plan.submissionHistory,
    provenance: 'unauthenticated',
    atomic: plan.atomic,
    reset: plan.reset,
  } as const;
}
export type CiReport = ReturnType<typeof assessEnvironment>;
