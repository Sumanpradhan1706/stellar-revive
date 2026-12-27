import reference from '../.generated/reference.json';
import fixtures from '../.generated/market.json';
export type Demo = (typeof fixtures)[number];
export type Resource = Demo['resources'][number];
export const types: Record<string, string> = {
  account: 'Account',
  asset: 'Classic asset',
  trustline: 'Trustline',
  contract: 'Contract',
};
export const scenarios: Record<string, string> = {
  healthy: 'Healthy environment',
  'missing-holder': 'Missing holder',
  'different-issuer': 'Different issuer',
  'missing-code': 'Missing contract code',
  'missing-instance': 'Missing contract instance',
  incomplete: 'Incomplete evidence',
  'simulated-reset': 'Simulated reset',
  blocked: 'Blocked dependencies',
  'missing-line': 'Missing trustline',
};
export const words = (value: string | null) =>
  value
    ? value[0]!.toUpperCase() + value.slice(1).replaceAll('-', ' ')
    : 'Unavailable';
export const nameOf = (r: Resource) =>
  r.id
    .split(':')
    .slice(1)
    .map((s) => (s === 'usd' ? 'USD' : words(s)))
    .join(' / ');
export function status(r: Resource) {
  if (!r.attention) return 'Healthy';
  if (r.classification === 'conflicting-identity') return 'Identity conflict';
  return r.classification === 'unchanged' ? 'Review' : words(r.classification);
}
export const statuses = [
  'Healthy',
  'Missing',
  'Blocked',
  'Unknown',
  'Identity conflict',
  'Changed',
  'Unsupported',
  'Unavailable',
  'Review',
];
// This viewer has one fixed corpus. Match every JSON field and ordered
// planner list against the reviewed Core output, without interpreting policy.
export function matches(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== 'object')
    return Object.is(actual, expected);
  if (
    actual === null ||
    typeof actual !== 'object' ||
    Array.isArray(actual) !== Array.isArray(expected)
  )
    return false;
  if (
    Array.isArray(expected) &&
    (!Array.isArray(actual) || actual.length !== expected.length)
  )
    return false;
  const keys = Object.keys(expected);
  return (
    Object.keys(actual).length === keys.length &&
    keys.every(
      (key) =>
        Object.hasOwn(actual, key) &&
        matches(
          (actual as Record<string, unknown>)[key],
          (expected as Record<string, unknown>)[key],
        ),
    )
  );
}

export function validate(data: unknown): Demo[] {
  const reviewed: Demo[] = JSON.parse(reference.canonical);
  if (!matches(data, reviewed)) throw Error('Invalid Market evidence');
  // Never expose the imported module or retain references to the candidate.
  return reviewed;
}
export function load() {
  try {
    return validate(fixtures);
  } catch {
    return null;
  }
}
export function related(rows: Resource[], id: string) {
  const upstream = rows.find((r) => r.id === id)?.dependencies ?? [];
  const downstream = new Set<string>();
  for (const r of rows)
    if (r.dependencies.some((p) => p === id || downstream.has(p)))
      downstream.add(r.id);
  return { upstream, downstream };
}
// Rank from sinks, then place immediate predecessors in stable planner order.
export function layout(rows: Resource[]) {
  const rank = new Map<string, number>();
  for (const r of [...rows].reverse()) {
    for (const parent of r.dependencies)
      rank.set(
        parent,
        Math.max(rank.get(parent) ?? 0, (rank.get(r.id) ?? 0) + 1),
      );
  }
  const max = Math.max(...rank.values(), 0);
  return rows.map((r) => {
    const level = rank.get(r.id) ?? 0;
    const peers = rows.filter((p) => (rank.get(p.id) ?? 0) === level);
    return { r, x: max - level, y: peers.indexOf(r) - (peers.length - 1) / 2 };
  });
}
export const edges = (rows: Resource[]) =>
  rows.flatMap((r) =>
    r.dependencies.map((source) => ({
      source,
      target: r.id,
      blocked: r.blockedBy.includes(source),
    })),
  );
