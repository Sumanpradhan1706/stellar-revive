import { z } from 'zod';
import {
  resolveClassic,
  type TrustlineQuery,
  type ProvisioningPlan,
} from './planner.js';
import { parseBindings, type ValidateAddress } from './bindings.js';

const ledger = z.number().int().positive().max(4294967295);
const balance = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine((s) => s.length < 19 || s <= '9223372036854775807');
const failure = z.enum([
  'rpc-timeout',
  'rpc-unavailable',
  'invalid-rpc-response',
  'network-identity-mismatch',
]);
const account = {
  id: z.string(),
  type: z.literal('account'),
  address: z.string(),
};
const other = z.enum(['asset', 'trustline', 'contract']);
const observation = z.union([
  z.strictObject({
    ...account,
    state: z.literal('present'),
    reason: z.literal('account-found'),
    ledger,
    balanceStroops: balance,
  }),
  z.strictObject({
    ...account,
    state: z.literal('absent'),
    reason: z.literal('account-not-found'),
    ledger,
  }),
  z.strictObject({ ...account, state: z.literal('unknown'), reason: failure }),
  z.strictObject({
    id: z.string(),
    type: z.literal('account'),
    state: z.literal('unknown'),
    reason: z.literal('identity-unbound'),
  }),
  z.strictObject({
    id: z.string(),
    type: other,
    state: z.literal('not-inspected'),
    reason: z.literal('resource-type-not-supported'),
  }),
  z.strictObject({
    id: z.string(),
    type: z.enum(['account', 'asset', 'trustline', 'contract']),
    state: z.literal('unknown'),
    reason: z.literal('observation-missing'),
  }),
]);
export type Observation = z.infer<typeof observation>;
export type Recommendation =
  | 'keep'
  | 'review-authorization'
  | 'identity-resolved'
  | 'blocked-unknown'
  | 'deferred'
  | 'blocked-dependency'
  | 'recommend-provision';
export const accountEvidence = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('present'),
    ledger,
    balanceStroops: balance,
  }),
  z.strictObject({ state: z.literal('absent'), ledger }),
  z.strictObject({ state: z.literal('unknown'), reason: failure }),
]);
export type AccountResult = z.infer<typeof accountEvidence>;
const lineIdentity = {
  id: z.string(),
  holder: z.string(),
  issuer: z.string(),
  code: z.string(),
  assetType: z.enum(['credit_alphanum4', 'credit_alphanum12']),
};
const lineEvidence = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('present'),
    ledger,
    ...lineIdentity,
    lastModifiedLedgerSeq: ledger,
    balance,
    limit: balance,
    buyingLiabilities: balance,
    sellingLiabilities: balance,
    flags: z.number().int().min(0).max(7),
    sponsorship: z.enum(['unavailable', 'sponsored', 'unsponsored']),
  }),
  z.strictObject({ ...lineIdentity, state: z.literal('absent'), ledger }),
  z.strictObject({ state: z.literal('unknown'), reason: failure }),
]);
export type TrustlineResult = z.infer<typeof lineEvidence>;

export function checkedLine(
  query: TrustlineQuery,
  raw: TrustlineResult | undefined,
): TrustlineResult {
  const parsed = lineEvidence.safeParse(raw);
  if (!parsed.success)
    return {
      state: 'unknown',
      reason: 'invalid-rpc-response',
    } as const;
  const r = parsed.data;
  if (r.state === 'unknown') return r;
  if (
    r.id !== query.id ||
    r.holder !== query.holder ||
    r.issuer !== query.issuer ||
    r.assetType !== query.assetType ||
    r.code !== query.code ||
    (r.state === 'present' &&
      (r.lastModifiedLedgerSeq > r.ledger ||
        (r.flags & 3) === 3 ||
        r.limit === '0' ||
        BigInt(r.balance) + BigInt(r.buyingLiabilities) > BigInt(r.limit) ||
        BigInt(r.sellingLiabilities) > BigInt(r.balance)))
  )
    return {
      state: 'unknown',
      reason: 'invalid-rpc-response',
    } as const;
  return r;
}
function describeLine(
  query: TrustlineQuery,
  raw: TrustlineResult | undefined,
  issuer: Observation | undefined,
  holder: Observation | undefined,
) {
  const base = { ...query, type: 'trustline' as const };
  const r = checkedLine(query, raw);
  if (r.state === 'unknown') return { ...base, ...r };
  if (
    !issuer ||
    !holder ||
    !('ledger' in issuer) ||
    !('ledger' in holder) ||
    issuer.ledger !== r.ledger ||
    holder.ledger !== r.ledger
  ) {
    return {
      ...base,
      state: 'unknown',
      reason: 'ledger-mismatch',
      ledger: r.ledger,
      observedState: r.state,
    } as const;
  }
  if (r.state === 'absent')
    return { ...base, ...r, reason: 'trustline-not-found' } as const;
  const authorized = Boolean(r.flags & 1);
  return {
    ...base,
    ...r,
    authorized,
    maintainLiabilitiesOnly: Boolean(r.flags & 2),
    clawbackEnabled: Boolean(r.flags & 4),
    reason: authorized
      ? 'trustline-authorized'
      : r.flags & 2
        ? 'maintain-liabilities-only'
        : 'trustline-unauthorized',
  } as const;
}
export interface AccountInspector {
  trustlines?: (
    network: string,
    queries: TrustlineQuery[],
    signal?: AbortSignal,
  ) => Promise<ReadonlyMap<string, TrustlineResult>>;
  valid: ValidateAddress;
  lookup: (
    network: string,
    addresses: string[],
    signal?: AbortSignal,
  ) => Promise<ReadonlyMap<string, AccountResult>>;
}

export function reconcile(
  plan: ProvisioningPlan,
  observations: readonly Observation[],
  valid: ValidateAddress,
  lineResults?: ReadonlyMap<string, TrustlineResult>,
) {
  const types = new Map<string, string>(plan.steps.map((s) => [s.id, s.type]));
  const seen = new Map<string, Observation>();
  const addresses = new Set<string>();
  for (const input of observations) {
    const parsed = observation.safeParse(input);
    if (!parsed.success)
      throw new Error('Invalid observation state, reason or evidence.');
    const item = parsed.data;
    if (types.get(item.id) !== item.type || seen.has(item.id))
      throw new Error('Unexpected or duplicate observation.');
    if ('address' in item) {
      if (!valid(item.address) || addresses.has(item.address))
        throw new Error('Invalid or duplicate observation address.');
      addresses.add(item.address);
    }
    seen.set(item.id, item);
  }
  const bindings = new Map<string, string>();
  for (const step of plan.steps) {
    const item = seen.get(step.id);
    if (step.type === 'account' && item && 'address' in item)
      bindings.set(step.config.name, item.address);
  }
  const { assets, lines } = resolveClassic(plan, bindings, valid);
  const issuers = new Map(
    plan.steps
      .filter((s) => s.type === 'asset')
      .map((s) => [s.config.name, seen.get('account:' + s.config.issuer)]),
  );
  const summary = { present: 0, absent: 0, unknown: 0, 'not-inspected': 0 };
  const ready = new Set<string>();
  const resources = plan.steps.map((step) => {
    const { id, type, dependencies } = step;
    const item =
      seen.get(id) ??
      ({ id, type, state: 'unknown', reason: 'observation-missing' } as const);
    const blockedBy = dependencies.filter((d) => !ready.has(d));
    if (item.state === 'not-inspected' && step.type === 'asset') {
      summary['not-inspected']++;
      const identity = assets.get(step.config.name);
      if (!identity)
        return {
          ...item,
          reason: 'issuer-unbound',
          blockedBy,
          recommendation: 'deferred',
        } as const;
      const issuer = seen.get('account:' + step.config.issuer);
      if (!blockedBy.length) ready.add(id);
      return {
        ...item,
        ...identity,
        blockedBy,
        reason:
          issuer?.state === 'present'
            ? 'identity-resolved'
            : issuer?.state === 'absent'
              ? 'issuer-absent'
              : 'issuer-unknown',
        recommendation: blockedBy.length
          ? 'blocked-dependency'
          : 'identity-resolved',
      } as const;
    }
    if (item.state === 'not-inspected' && step.type === 'trustline') {
      const query = lines.get(id);
      const holder = seen.get('account:' + step.config.account);
      const issuer = issuers.get(step.config.asset);
      if (
        !query ||
        !lineResults ||
        holder?.state !== 'present' ||
        !issuer ||
        issuer.state === 'unknown'
      ) {
        summary['not-inspected']++;
        const reason = !bindings.has(step.config.account)
          ? 'holder-unbound'
          : !query
            ? 'issuer-unbound'
            : holder?.state === 'absent'
              ? 'holder-absent'
              : holder?.state !== 'present'
                ? 'holder-unknown'
                : issuer?.state === 'unknown'
                  ? 'issuer-unknown'
                  : 'resource-type-not-supported';
        return {
          ...item,
          ...query,
          blockedBy,
          reason,
          recommendation:
            query && blockedBy.length ? 'blocked-dependency' : 'deferred',
        } as const;
      }
      const line = describeLine(query, lineResults.get(id), issuer, holder);
      summary[line.state]++;
      const recommendation: Recommendation =
        line.state === 'unknown'
          ? 'blocked-unknown'
          : blockedBy.length
            ? 'blocked-dependency'
            : line.state === 'absent'
              ? 'recommend-provision'
              : line.authorized
                ? 'keep'
                : 'review-authorization';
      if (recommendation === 'keep') ready.add(id);
      return { ...line, blockedBy, recommendation };
    }
    summary[item.state]++;
    if (item.state === 'present' && !blockedBy.length) ready.add(id);
    const recommendation: Recommendation =
      item.state === 'present'
        ? 'keep'
        : item.state === 'unknown'
          ? 'blocked-unknown'
          : item.state === 'not-inspected'
            ? 'deferred'
            : blockedBy.length
              ? 'blocked-dependency'
              : 'recommend-provision';
    return { ...item, recommendation, blockedBy };
  });
  return {
    version: 1,
    project: plan.project,
    network: plan.network,
    mode: 'read-only',
    summary,
    resources,
  } as const;
}

export async function inspectPlan(
  plan: ProvisioningPlan,
  source: string,
  inspector: AccountInspector,
) {
  const bindings = parseBindings(source, plan, inspector.valid);
  const { lines } = resolveClassic(plan, bindings, inspector.valid);
  const results = bindings.size
    ? await inspector.lookup(plan.network, [...bindings.values()].sort())
    : new Map<string, AccountResult>();
  const observations = plan.steps.map((step): Observation => {
    const { id } = step;
    if (step.type !== 'account')
      return {
        id,
        type: step.type,
        state: 'not-inspected',
        reason: 'resource-type-not-supported',
      };
    const address = bindings.get(step.config.name);
    if (!address)
      return {
        id,
        type: 'account',
        state: 'unknown',
        reason: 'identity-unbound',
      };
    const result = results.get(address);
    if (!result)
      return {
        id,
        type: 'account',
        address,
        state: 'unknown',
        reason: 'invalid-rpc-response',
      };
    if (result.state === 'unknown')
      return { id, type: 'account', address, ...result };
    if (result.state === 'present')
      return {
        id,
        type: 'account',
        address,
        ...result,
        reason: 'account-found',
      };
    return {
      id,
      type: 'account',
      address,
      ...result,
      reason: 'account-not-found',
    };
  });
  const queries = [...lines.values()].filter((line) => {
    const issuer = results.get(line.issuer);
    return (
      results.get(line.holder)?.state === 'present' &&
      issuer &&
      issuer.state !== 'unknown'
    );
  });
  const lineResults =
    inspector.trustlines && queries.length
      ? await inspector.trustlines(plan.network, queries)
      : undefined;
  return reconcile(plan, observations, inspector.valid, lineResults);
}
