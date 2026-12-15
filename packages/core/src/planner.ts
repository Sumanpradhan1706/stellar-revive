import {
  BlueprintError,
  assetCode,
  blueprintSchema as shape,
  type Blueprint,
} from './schema.js';
import { orderResources } from './graph.js';
import { z } from 'zod';

type Step<K extends string, I extends string, C> = {
  type: K;
  id: `${K}:${string}`;
  intent: I;
  config: C;
  dependencies: string[];
};
export type Resource =
  | Step<'account', 'ensure-account', Blueprint['accounts'][number]>
  | Step<'asset', 'resolve-asset', Blueprint['assets'][number]>
  | Step<'trustline', 'ensure-trustline', Blueprint['trustlines'][number]>
  | Step<
      'contract',
      'deploy-contract',
      Omit<Blueprint['contracts'][number], 'dependsOn'>
    >;
export interface ProvisioningPlan {
  version: 1;
  project: string;
  network: 'testnet';
  mode: 'offline';
  steps: Resource[];
}

function normalize(b: Blueprint) {
  const resources: Resource[] = [];
  const identities = new Set<string>();
  const issuers = new Map<string, string>();
  for (const config of b.accounts) {
    resources.push({
      id: `account:${config.name}`,
      type: 'account',
      intent: 'ensure-account',
      dependencies: [],
      config,
    });
  }
  for (const config of b.assets) {
    if (issuers.has(config.name))
      throw new BlueprintError('Duplicate resource ID asset:' + config.name);
    const identity = config.code + ':' + config.issuer;
    if (identities.has(identity))
      throw new BlueprintError('Duplicate classic asset identity ' + identity);
    identities.add(identity);
    issuers.set(config.name, config.issuer);
    resources.push({
      id: `asset:${config.name}`,
      type: 'asset',
      intent: 'resolve-asset',
      dependencies: ['account:' + config.issuer],
      config,
    });
  }
  for (const config of b.trustlines) {
    if (issuers.get(config.asset) === config.account)
      throw new BlueprintError(
        'Issuer cannot trust its own asset ' + config.asset,
      );
    resources.push({
      id: `trustline:${config.account}:${config.asset}`,
      type: 'trustline',
      intent: 'ensure-trustline',
      dependencies: ['account:' + config.account, 'asset:' + config.asset],
      config,
    });
  }
  for (const { dependsOn, ...config } of b.contracts) {
    const id = `contract:${config.name}` as const;
    const deps = ['account:' + config.deployer, ...dependsOn];
    if (new Set(deps).size !== deps.length)
      throw new BlueprintError(
        'Duplicate dependency on ' + id + ' (deployer is implicit).',
      );
    resources.push({
      id,
      type: 'contract',
      intent: 'deploy-contract',
      dependencies: deps.sort(),
      config,
    });
  }
  return resources;
}

const prepared = shape.transform((blueprint, ctx) => {
  try {
    const plan: ProvisioningPlan = {
      version: 1,
      project: blueprint.project,
      network: blueprint.network,
      mode: 'offline',
      steps: orderResources(normalize(blueprint)),
    };
    return { blueprint, plan };
  } catch (error) {
    if (!(error instanceof BlueprintError)) throw error;
    ctx.addIssue({ code: 'custom', message: error.message });
    return z.NEVER;
  }
});
export const blueprintSchema = prepared.transform(({ blueprint }) => blueprint);

export function prepareBlueprint(value: unknown) {
  const result = prepared.safeParse(value);
  if (!result.success) {
    const issues = result.error.issues.slice(0, 10).map((issue) => {
      // Strict schemas only put declared field names and array indices in paths.
      const path = issue.path.join('.') || 'blueprint';
      const message =
        issue.code === 'unrecognized_keys'
          ? 'Unexpected properties are not allowed.'
          : issue.path[0] === 'network'
            ? 'Only testnet is supported; Mainnet is prohibited.'
            : issue.path[0] === 'version'
              ? 'Supported version is 1.'
              : issue.message;
      return path + ': ' + message;
    });
    throw new BlueprintError('Invalid blueprint:\n' + issues.join('\n'));
  }
  return result.data;
}
export function createPlan(blueprint: Blueprint): ProvisioningPlan {
  return prepareBlueprint(blueprint).plan;
}

export interface ClassicAsset {
  code: string;
  issuer: string;
  assetType: 'credit_alphanum4' | 'credit_alphanum12';
}
export interface TrustlineQuery extends ClassicAsset {
  id: string;
  holder: string;
}

// Call after public bindings validation. Unbound names stay unresolved.
export function resolveClassic(
  plan: ProvisioningPlan,
  bindings: ReadonlyMap<string, string>,
  valid: (address: string) => boolean,
) {
  if (
    plan.version !== 1 ||
    plan.mode !== 'offline' ||
    plan.network !== 'testnet' ||
    new Set(bindings.values()).size !== bindings.size ||
    [...bindings.values()].some((a) => typeof a !== 'string' || !valid(a))
  )
    throw new BlueprintError('Invalid Testnet public identity.');
  const assets = new Map<string, ClassicAsset>();
  const lines = new Map<string, TrustlineQuery>();
  const identities = new Set<string>();
  const ids = new Set<string>();
  for (const step of plan.steps) {
    const expected =
      step.type === 'trustline'
        ? 'trustline:' + step.config.account + ':' + step.config.asset
        : step.type + ':' + step.config.name;
    if (step.id !== expected || ids.has(expected))
      throw new BlueprintError('Inconsistent resource identity.');
    ids.add(expected);
    if (step.type === 'asset') {
      const { name, code } = step.config;
      const issuer = bindings.get(step.config.issuer);
      if (!issuer) continue;
      const key = code + ':' + issuer;
      if (
        !assetCode.safeParse(code).success ||
        identities.has(key) ||
        assets.has(name)
      )
        throw new BlueprintError('Invalid or duplicate resolved asset.');
      assets.set(name, {
        code,
        issuer,
        assetType: code.length <= 4 ? 'credit_alphanum4' : 'credit_alphanum12',
      });
      identities.add(key);
    }
    if (step.type === 'trustline') {
      const asset = assets.get(step.config.asset);
      const holder = bindings.get(step.config.account);
      if (!asset || !holder) continue;
      const key = asset.code + ':' + asset.issuer + ':' + holder;
      if (holder === asset.issuer || identities.has(key) || lines.has(step.id))
        throw new BlueprintError(
          'Self-trustline or duplicate resolved trustline.',
        );
      lines.set(step.id, { id: step.id, holder, ...asset });
      identities.add(key);
    }
  }
  return { assets, lines };
}
