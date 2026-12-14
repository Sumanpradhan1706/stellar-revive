import { z } from 'zod';
import { name } from './schema.js';
import { parseBindings, uniqueJson } from './bindings.js';
import {
  accountEvidence,
  type AccountInspector,
  type AccountResult,
} from './inspection.js';
import type { ProvisioningPlan } from './planner.js';
import { setTimeout as pause } from 'node:timers/promises';

export interface Attempt {
  network: 'testnet';
  project: string;
  id: `account:${string}`;
  address: string;
}
const record = z.strictObject({
  version: z.literal(1),
  network: z.literal('testnet'),
  project: name,
  id: z
    .string()
    .refine(
      (v) => v.startsWith('account:') && name.safeParse(v.slice(8)).success,
    ),
  address: z.string().regex(/^G[A-Z2-7]{55}$/),
  status: z.literal('reserved'),
  createdAt: z.iso.datetime(),
});
export function attemptRecord(source: string, address: string) {
  const data = record.parse(uniqueJson(source));
  if (data.address !== address) throw new Error('Attempt address mismatch.');
  return data;
}
export interface Reservation {
  verify: () => Promise<boolean>;
}
export interface AttemptStore {
  check: (address: string) => Promise<'available' | 'pending' | 'corrupt'>;
  reserve: (attempt: Attempt) => Promise<Reservation | 'pending' | 'corrupt'>;
}
export type FundingResponse =
  | 'acknowledged'
  | 'rate-limited'
  | 'http-error'
  | 'unrecognized-response'
  | 'timeout'
  | 'indeterminate';
export interface ProvisionServices {
  inspector: AccountInspector;
  attempts: AttemptStore;
  fund: (
    network: 'testnet',
    address: string,
    signal: AbortSignal,
    confirmTestnetFunding: true,
  ) => Promise<FundingResponse>;
}
export interface ProvisionRequest {
  plan: ProvisioningPlan;
  bindings: string;
  account: string;
  confirmTestnetFunding?: boolean;
}
type Initial = AccountResult | { state: 'unknown'; reason: 'identity-unbound' };
type Decision =
  | { status: 'blocked-unbound'; reason: 'identity-unbound' }
  | {
      status: 'blocked-unknown' | 'blocked-network';
      reason:
        Extract<AccountResult, { state: 'unknown' }>['reason'] | 'deadline';
    }
  | { status: 'already-present'; reason: 'account-found' }
  | { status: 'preview-ready'; reason: 'would-request-funding' }
  | {
      status: 'blocked-pending-attempt';
      reason: 'pending' | 'corrupt' | 'storage-failure';
    };
export type ProvisionResult = Omit<Attempt, 'address'> & {
  address?: string;
  mode: 'preview' | 'execution';
  initial: Initial;
  recheck?: AccountResult;
} & (
    | (Decision & { fundingRequests: 0 })
    | {
        fundingRequests: 1;
        final: AccountResult;
        response: FundingResponse;
        status: 'present-after-attempt' | 'funding-outcome-unknown';
        reason: 'presence-confirmed' | 'presence-unconfirmed';
      }
  );

// A late reservation can still reach disk, but can never initiate funding.
async function boundedStore<T>(operation: Promise<T>) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Storage timeout')), 5000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function observe(
  inspector: AccountInspector,
  address: string,
  signal: AbortSignal,
): Promise<AccountResult> {
  try {
    const results = await inspector.lookup('testnet', [address], signal);
    const parsed = accountEvidence.safeParse(results.get(address));
    if (results.size === 1 && parsed.success) return parsed.data;
    return { state: 'unknown', reason: 'invalid-rpc-response' };
  } catch {
    return { state: 'unknown', reason: 'rpc-unavailable' };
  }
}

export async function provisionAccount(
  request: ProvisionRequest,
  services: ProvisionServices,
): Promise<ProvisionResult> {
  const { plan, account, bindings } = request;
  const { inspector, attempts, fund } = services;
  if (plan.network !== 'testnet') throw new Error('Only testnet is supported.');
  const bound = parseBindings(bindings, plan, inspector.valid);
  const step = plan.steps.find(
    (s) => s.type === 'account' && s.config.name === account,
  );
  if (!step || step.type !== 'account')
    throw new Error('Select one declared account name.');
  const confirmed = request.confirmTestnetFunding === true;
  const mode = confirmed ? ('execution' as const) : ('preview' as const);
  const target = {
    project: plan.project,
    network: plan.network,
    id: step.id,
    mode,
  };
  const address = bound.get(account);
  if (!address)
    return {
      ...target,
      initial: { state: 'unknown', reason: 'identity-unbound' },
      status: 'blocked-unbound',
      reason: 'identity-unbound',
      fundingRequests: 0,
    };
  const signal = AbortSignal.timeout(80000);
  const initial = await observe(inspector, address, signal);
  const base: typeof target & {
    address: string;
    initial: AccountResult;
    recheck?: AccountResult;
  } = { ...target, address, initial };
  const skip = (decision: Decision): ProvisionResult => ({
    ...base,
    ...decision,
    fundingRequests: 0,
  });
  if (initial.state === 'unknown')
    return skip({
      status:
        initial.reason === 'network-identity-mismatch'
          ? 'blocked-network'
          : 'blocked-unknown',
      reason: initial.reason,
    });
  if (initial.state === 'present')
    return skip({ status: 'already-present', reason: 'account-found' });
  let reservation: Reservation;
  try {
    if (!confirmed) {
      const existing = await boundedStore(attempts.check(address));
      if (existing !== 'available')
        return skip({ status: 'blocked-pending-attempt', reason: existing });
      return skip({ status: 'preview-ready', reason: 'would-request-funding' });
    }
    const claim = await boundedStore(
      attempts.reserve({
        network: target.network,
        project: target.project,
        id: target.id,
        address,
      }),
    );
    if (typeof claim === 'string')
      return skip({ status: 'blocked-pending-attempt', reason: claim });
    reservation = claim;
  } catch {
    return skip({
      status: 'blocked-pending-attempt',
      reason: 'storage-failure',
    });
  }
  if (signal.aborted)
    return skip({ status: 'blocked-unknown', reason: 'deadline' });
  // Storage may have stalled while the network or account changed.
  const recheck = await observe(inspector, address, signal);
  base.recheck = recheck;
  if (recheck.state === 'unknown')
    return skip({
      status:
        recheck.reason === 'network-identity-mismatch'
          ? 'blocked-network'
          : 'blocked-unknown',
      reason: recheck.reason,
    });
  if (
    recheck.ledger < initial.ledger ||
    (recheck.state === 'present' && recheck.ledger === initial.ledger)
  )
    return skip({ status: 'blocked-unknown', reason: 'invalid-rpc-response' });
  if (recheck.state === 'present')
    return skip({ status: 'already-present', reason: 'account-found' });
  try {
    if ((await boundedStore(reservation.verify())) !== true)
      return skip({ status: 'blocked-pending-attempt', reason: 'corrupt' });
  } catch {
    return skip({
      status: 'blocked-pending-attempt',
      reason: 'storage-failure',
    });
  }
  if (signal.aborted)
    return skip({ status: 'blocked-unknown', reason: 'deadline' });
  let response: FundingResponse;
  try {
    response = await fund('testnet', address, signal, confirmed);
  } catch {
    response = 'indeterminate';
  }
  let final: AccountResult = { state: 'unknown', reason: 'rpc-timeout' };
  let latest = recheck.ledger;
  for (let i = 0; i < 3 && !signal.aborted; i++) {
    if (i) await pause(1000, undefined, { signal }).catch(() => {});
    if (signal.aborted) break;
    final = await observe(inspector, address, signal);
    if (final.state === 'unknown') {
      if (final.reason === 'network-identity-mismatch') break;
      continue;
    }
    if (
      final.ledger < latest ||
      (final.state === 'present' && final.ledger === latest)
    ) {
      final = { state: 'unknown', reason: 'invalid-rpc-response' };
      continue;
    }
    if (final.state === 'present')
      return {
        ...base,
        fundingRequests: 1,
        final,
        response,
        status: 'present-after-attempt',
        reason: 'presence-confirmed',
      };
    latest = final.ledger;
  }
  return {
    ...base,
    fundingRequests: 1,
    final,
    response,
    status: 'funding-outcome-unknown',
    reason: 'presence-unconfirmed',
  };
}
