import { z } from 'zod';
import type { ProvisioningPlan } from './planner.js';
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
export interface AccountInspector {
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
  const summary = { present: 0, absent: 0, unknown: 0, 'not-inspected': 0 };
  const ready = new Set<string>();
  const resources = plan.steps.map(({ id, type, dependencies }) => {
    const item =
      seen.get(id) ??
      ({ id, type, state: 'unknown', reason: 'observation-missing' } as const);
    summary[item.state]++;
    const blockedBy = dependencies.filter((d) => !ready.has(d));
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
  return reconcile(plan, observations, inspector.valid);
}
