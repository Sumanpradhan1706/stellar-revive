import { z } from 'zod';
import type { ProvisioningPlan } from './planner.js';

export const MAX_BINDINGS_BYTES = 16 * 1024;
export type ValidateAddress = (address: string) => boolean;

// JSON.parse verifies grammar, but collapses duplicate members. Walk the original
// tokens too, comparing decoded key names within each object (including escapes).
export function uniqueJson(source: string): unknown {
  const value: unknown = JSON.parse(source);
  const scopes: Set<string>[] = [];
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') scopes.push(new Set());
    else if (token === '}') scopes.pop();
    else if (token.endsWith(':')) {
      const key: string = JSON.parse(token.slice(0, -1));
      const scope = scopes.at(-1)!;
      if (scope.has(key)) throw new Error();
      scope.add(key);
    }
  }
  return value;
}
const mapping = z.custom<Record<string, unknown>>(
  (v) => v !== null && typeof v === 'object' && !Array.isArray(v),
);
const document = z.strictObject({
  version: z.literal(1),
  project: z.string(),
  network: z.literal('testnet'),
  accounts: mapping,
  contracts: mapping.optional(),
});

export function parseBindings(
  source: string,
  plan: ProvisioningPlan,
  valid: ValidateAddress,
) {
  return parseInspectionBindings(source, plan, valid).accounts;
}

export function parseInspectionBindings(
  source: string,
  plan: ProvisioningPlan,
  valid: ValidateAddress,
  validContract?: ValidateAddress,
) {
  if (Buffer.byteLength(source) > MAX_BINDINGS_BYTES)
    throw new Error('Bindings exceed 16 KiB.');
  let value: unknown;
  try {
    value = uniqueJson(source);
  } catch {
    throw new Error('Invalid bindings JSON or duplicate key.');
  }
  const result = document.safeParse(value);
  if (!result.success)
    throw new Error(
      'Expected version 1, project, network testnet, accounts and optional inspection contracts.',
    );
  if (!validContract && result.data.contracts)
    throw new Error(
      'Contract bindings are only supported by contract-aware inspection. Use account-only bindings here.',
    );
  if (
    result.data.project !== plan.project ||
    result.data.network !== plan.network
  )
    throw new Error('Bindings must match the blueprint project and network.');
  const entries = Object.entries(result.data.accounts);
  if (entries.length > 100)
    throw new Error('At most 100 account bindings are allowed.');
  const declared = new Set(
    plan.steps.filter((s) => s.type === 'account').map((s) => s.config.name),
  );
  const bindings = new Map<string, string>();
  const used = new Set<string>();
  for (const [name, address] of entries) {
    if (!declared.has(name))
      throw new Error('Binding refers to an undeclared account.');
    if (typeof address !== 'string' || !valid(address))
      throw new Error('Invalid classic public address for account:' + name);
    if (used.has(address))
      throw new Error('Duplicate public address in bindings.');
    used.add(address);
    bindings.set(name, address);
  }
  const contracts = new Map<string, string>();
  const names = new Set(
    plan.steps.filter((s) => s.type === 'contract').map((s) => s.config.name),
  );
  for (const [name, address] of Object.entries(result.data.contracts ?? {})) {
    if (
      !names.has(name) ||
      typeof address !== 'string' ||
      !validContract?.(address) ||
      used.has(address)
    )
      throw new Error('Invalid, undeclared or duplicate contract binding.');
    used.add(address);
    contracts.set(name, address);
  }
  return { accounts: bindings, contracts };
}
