import projection from '../.generated/recovery.json';
import reference from '../.generated/recovery-reference.json';
import { matches, type Demo, type Resource } from './model';

export const stories: Record<string, [string, string]> = {
  multi: [
    'Multi-resource disruption',
    'Follow two missing accounts through USD, the holder trustline and the Shop instance.',
  ],
  healthy: [
    'Healthy environment',
    'Inspect a stable environment with no intervention.',
  ],
  'missing-account': [
    'Missing account',
    'Provision a synthetic holder and compare its new balance and sequence.',
  ],
  'missing-line': [
    'Missing trustline',
    'Separate the synthetic issuer grant from trustline creation.',
  ],
  'missing-code': [
    'Missing contract code',
    'Restore fixture code while retaining the instance.',
  ],
  'missing-instance': [
    'Missing contract instance',
    'Recreate the expected instance using available fixture code.',
  ],
  conflict: [
    'Issuer conflict',
    'A different issuer requires independent review.',
  ],
  'failed-prerequisite': [
    'Failed prerequisite',
    'Watch a failed account step block dependent resources.',
  ],
  incomplete: [
    'Incomplete evidence',
    'A timeout leaves issuer evidence unknown.',
  ],
  partial: [
    'Partial recovery',
    'The recreated trustline has no separate authorization grant.',
  ],
  unexpected: [
    'Unexpected drift',
    'Code disappears after the initial assessment.',
  ],
  'unchanged-unhealthy': [
    'Unchanged but unhealthy',
    'The same unauthorized trustline appears in both checkpoints.',
  ],
  interrupted: [
    'Interrupted simulation',
    'Stop at the missing holder without retrying.',
  ],
  'false-success': [
    'False success',
    'The holder disappears again before inspection.',
  ],
  tampered: [
    'Tampered evidence',
    'An invalid checkpoint digest stops the session.',
  ],
  repeat: [
    'Deterministic repeat',
    'Replay the same multi-resource disruption with identical evidence.',
  ],
};
export type Projection = typeof projection;
export type Lab = Projection['labs'][number];
export type Pair =
  Projection['market'][number] | NonNullable<Lab['evidence']>['pair'];
export type Row = Resource & { preconditions: string[] };
export function loadRecovery(input: unknown = projection): Projection | null {
  try {
    const trusted: Projection = JSON.parse(reference.canonical);
    return matches(input, trusted) ? trusted : null;
  } catch {
    return null;
  }
}
export function materialize(
  data: Projection,
  pair: Pair,
  key: string,
): Demo & { resources: Row[] } {
  return {
    project: 'market',
    network: 'testnet',
    key,
    status: pair.status,
    complete: pair.current.complete,
    observedAt: pair.current.observedAt,
    resources: pair.resources.map((i) => data.rows[i]!),
  };
}
export type Navigate = (page: string, kind?: string, target?: string) => void;
export const labOptions = Object.fromEntries(
  Object.entries(stories).map(([id, [name]]) => [id, name]),
);
export const equivalents: Record<string, string> = {
  'missing-holder': 'missing-account',
  'different-issuer': 'conflict',
  'simulated-reset': 'multi',
  blocked: 'partial',
};
