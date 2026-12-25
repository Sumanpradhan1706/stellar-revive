import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { uniqueJson } from './bindings.js';
import { prepareBlueprint, resolveClassic } from './planner.js';
import type { Blueprint } from './schema.js';
import {
  accountEvidence,
  checkedLine,
  collectInspection,
  contractEvidence,
  lineEvidence,
  reconcile,
  type AccountInspector,
  type Observation,
  type TrustlineResult,
} from './inspection.js';

export const MAX_CHECKPOINT_BYTES = 1024 * 1024;
type Validators = Pick<AccountInspector, 'valid' | 'validContract'>;
type Reader = AccountInspector & {
  protocols?: ReadonlyMap<string, number>;
  sequences?: ReadonlyMap<string, string>;
};
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const protocol = z.number().int().positive().max(4294967295).nullable();
const sequence = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine((s) => BigInt(s) <= 9223372036854775807n);
const id = z.string().max(140);
const sample = z.discriminatedUnion('type', [
  z.strictObject({
    id,
    type: z.literal('account'),
    address: z.string().nullable(),
    protocol,
    sequence: sequence.nullable(),
    result: accountEvidence.nullable(),
  }),
  z.strictObject({ id, type: z.literal('asset') }),
  z.strictObject({
    id,
    type: z.literal('trustline'),
    protocol,
    result: lineEvidence.nullable(),
  }),
  z.strictObject({
    id,
    type: z.literal('contract'),
    protocol,
    expectedHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    result: contractEvidence.nullable(),
  }),
]);
export type PublicSample = z.infer<typeof sample>;
const timestamp = z.iso.datetime({ precision: 3 });
const inputs = z.strictObject({
  startedAt: timestamp,
  observedAt: timestamp,
  samples: z.array(sample).max(400),
});

function check(value: unknown): asserts value {
  if (!value) throw new Error('Invalid checkpoint evidence.');
}

function normalized(value: unknown) {
  const { blueprint, plan } = prepareBlueprint(value);
  // Plan order includes the stable tie-break and all implicit dependencies.
  const order = new Map<string, number>(plan.steps.map((s, i) => [s.id, i]));
  const rank = (id: string) => order.get(id)!;
  blueprint.accounts.sort(
    (a, b) => rank('account:' + a.name) - rank('account:' + b.name),
  );
  blueprint.assets.sort(
    (a, b) => rank('asset:' + a.name) - rank('asset:' + b.name),
  );
  blueprint.trustlines.sort(
    (a, b) =>
      rank('trustline:' + a.account + ':' + a.asset) -
      rank('trustline:' + b.account + ':' + b.asset),
  );
  blueprint.contracts.sort(
    (a, b) => rank('contract:' + a.name) - rank('contract:' + b.name),
  );
  for (const c of blueprint.contracts) c.dependsOn.sort();
  return { blueprint, plan };
}

// Replay the same reconciliation policy for captured and imported public facts.
// Never consume recommendations, identity projections or completeness on trust.
function assemble(value: unknown, input: unknown, validators: Validators) {
  const { blueprint, plan } = normalized(value);
  const { startedAt, observedAt, samples } = inputs.parse(input);
  check(startedAt <= observedAt && samples.length === plan.steps.length);
  const observations: Observation[] = [];
  const lines = new Map<string, TrustlineResult>();
  const contracts = new Map<
    string,
    {
      address: string;
      expectedHash: string | null;
      evidence: z.infer<typeof contractEvidence>;
    }
  >();
  const accounts = new Map<string, string>();
  const states = new Map<string, Observation['state']>();
  const addresses = new Set<string>();
  const batches = new Map<string, string>();
  const versions = new Map<number, number>();
  function batch(type: string, ledger: number, version: number | null) {
    if (version !== null) {
      check(!versions.has(ledger) || versions.get(ledger) === version);
      versions.set(ledger, version);
    }
    const key = JSON.stringify([ledger, version]);
    check(!batches.has(type) || batches.get(type) === key);
    batches.set(type, key);
  }
  for (const [i, s] of samples.entries()) {
    const step = plan.steps[i]!;
    const { id, type } = s;
    check(id === step.id && type === step.type);
    if (s.type === 'account' && step.type === 'account') {
      const { address, result, sequence, protocol } = s;
      check((address === null) === (result === null));
      if (!result || result.state === 'unknown') check(protocol === null);
      if (result?.state !== 'present') check(sequence === null);
      if (result && result.state !== 'unknown')
        batch(type, result.ledger, protocol);
      states.set(id, result?.state ?? 'unknown');
      if (address === null || result === null) {
        observations.push({
          id,
          type: 'account',
          state: 'unknown',
          reason: 'identity-unbound',
        });
      } else {
        check(validators.valid(address) && !addresses.has(address));
        addresses.add(address);
        accounts.set(step.config.name, address);
        if (result.state === 'unknown')
          observations.push({ id, type: 'account', address, ...result });
        else if (result.state === 'present')
          observations.push({
            id,
            type: 'account',
            address,
            ...result,
            reason: 'account-found',
          });
        else
          observations.push({
            id,
            type: 'account',
            address,
            ...result,
            reason: 'account-not-found',
          });
      }
    } else {
      check(s.type !== 'account');
      observations.push({
        id,
        type: s.type,
        state: 'not-inspected',
        reason: 'resource-type-not-supported',
      });
      if (s.type === 'contract') {
        if (!s.result) {
          check(s.expectedHash === null && s.protocol === null);
          continue;
        }
        const { address } = s.result;
        const height =
          'ledger' in s.result ? s.result.ledger : s.result.instance?.ledger;
        if (height) batch(id, height, s.protocol);
        check(validators.validContract?.(address) && !addresses.has(address));
        addresses.add(address);
        contracts.set(id, {
          address,
          expectedHash: s.expectedHash,
          evidence: s.result,
        });
      }
    }
  }
  const classic = resolveClassic(plan, accounts, validators.valid);
  for (const s of samples) {
    if (s.type !== 'trustline') continue;
    const q = classic.lines.get(s.id);
    const step = plan.steps.find((step) => step.id === s.id);
    check(step?.type === 'trustline');
    const asset = plan.steps.find(
      (item) => item.id === 'asset:' + step.config.asset,
    );
    check(asset?.type === 'asset');
    const eligible =
      !!q &&
      states.get('account:' + step.config.account) === 'present' &&
      states.get('account:' + asset.config.issuer) !== 'unknown';
    if (!s.result) {
      check(!eligible && s.protocol === null);
      continue;
    }
    check(q && eligible);
    check(isDeepStrictEqual(checkedLine(q, s.result), s.result));
    if (s.result.state === 'unknown') check(s.protocol === null);
    else batch(s.type, s.result.ledger, s.protocol);
    lines.set(s.id, s.result);
  }
  const report = reconcile(
    plan,
    observations,
    validators.valid,
    lines,
    contracts,
  );
  const resources = plan.steps.map((step, i) => {
    const row = report.resources[i]!,
      s = samples[i]!;
    check(row.reason !== 'network-identity-mismatch');
    if (s.type === 'contract' && s.result)
      check('evidence' in row && isDeepStrictEqual(row.evidence, s.result));
    const identity =
      step.type === 'asset'
        ? classic.assets.get(step.config.name)
        : step.type === 'trustline'
          ? classic.lines.get(step.id)
          : undefined;
    const complete =
      row.state !== 'unknown' &&
      (row.state !== 'not-inspected' || row.reason === 'identity-resolved') &&
      row.reason !== 'unsupported-executable' &&
      row.reason !== 'artifact-unavailable';
    return {
      id: step.id,
      type: step.type,
      dependencies: step.dependencies,
      identity: identity ?? null,
      state: row.state,
      reason: row.reason,
      blockedBy: row.blockedBy,
      complete,
    };
  });
  const body = {
    version: 'sr007-checkpoint-1' as const,
    project: plan.project,
    network: plan.network,
    startedAt,
    observedAt,
    blueprint,
    blueprintDigest: digest(plan),
    samples,
    resources,
    complete: resources.every((r) => r.complete),
  };
  const document = { ...body, digest: digest(body) };
  check(
    Buffer.byteLength(JSON.stringify(document) + '\n') <= MAX_CHECKPOINT_BYTES,
  );
  return document;
}
export type Checkpoint = ReturnType<typeof assemble>;

// Only freshly reconstructed, schema-owned JSON graphs reach this boundary.
// A copy (even a frozen copy) must go through parseCheckpoint again.
const validated = new WeakSet<Checkpoint>();

function freezeEvidence(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  for (const child of Object.values(value)) freezeEvidence(child);
  Object.freeze(value);
}

function sealCheckpoint(document: Checkpoint): Checkpoint {
  freezeEvidence(document);
  validated.add(document);
  return document;
}

/** Internal guard for both decision APIs. Never register caller-owned data. */
export function requireCheckpoint(document: Checkpoint): void {
  if (!validated.has(document))
    throw new Error(
      'Expected a checkpoint from captureCheckpoint or parseCheckpoint.',
    );
}

export function parseCheckpoint(
  text: string,
  validators: Validators,
): Checkpoint {
  try {
    check(Buffer.byteLength(text) <= MAX_CHECKPOINT_BYTES);
    // All numeric fields are bounded unsigned integers. Reject lossy JSON
    // number spellings before JSON.parse can round a fraction to an integer.
    const tokens = text.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    check(
      !/[.eE+-]/.test(tokens.replaceAll('true', '').replaceAll('false', '')),
    );
    const raw = uniqueJson(text);
    check(
      raw &&
        typeof raw === 'object' &&
        'blueprint' in raw &&
        'samples' in raw &&
        'startedAt' in raw &&
        'observedAt' in raw,
    );
    const rebuilt = assemble(
      raw.blueprint,
      {
        samples: raw.samples,
        startedAt: raw.startedAt,
        observedAt: raw.observedAt,
      },
      validators,
    );
    check(isDeepStrictEqual(raw, rebuilt));
    return sealCheckpoint(rebuilt);
  } catch {
    throw new Error('Invalid or incompatible checkpoint.');
  }
}

export async function captureCheckpoint(
  value: Blueprint,
  bindings: string,
  reader: Reader,
  artifactHash?: Parameters<typeof collectInspection>[3],
  clock: () => Date = () => new Date(),
): Promise<Checkpoint> {
  const { blueprint, plan } = normalized(value);
  const startedAt = clock().toISOString();
  const { observations, queries, lineResults, reads } = await collectInspection(
    plan,
    bindings,
    reader,
    artifactHash,
  );
  const selected = new Set(queries.map((q) => q.id));
  const samples = observations.map((o): PublicSample => {
    const { id } = o;
    if (o.type === 'account') {
      if (!('address' in o))
        return {
          id,
          type: 'account',
          address: null,
          protocol: null,
          sequence: null,
          result: null,
        };
      const { address } = o;
      const result =
        o.state === 'unknown'
          ? { state: o.state, reason: o.reason }
          : o.state === 'absent'
            ? { state: o.state, ledger: o.ledger }
            : {
                state: o.state,
                ledger: o.ledger,
                balanceStroops: o.balanceStroops,
              };
      return {
        id,
        type: 'account',
        address,
        protocol:
          o.state === 'unknown'
            ? null
            : (reader.protocols?.get('accounts') ?? null),
        sequence:
          o.state === 'present'
            ? (reader.sequences?.get(address) ?? null)
            : null,
        result,
      };
    }
    if (o.type === 'asset') return { id, type: 'asset' };
    if (o.type === 'trustline') {
      const result = selected.has(id)
        ? (lineResults?.get(id) ?? {
            state: 'unknown' as const,
            reason: 'invalid-rpc-response' as const,
          })
        : null;
      return {
        id,
        type: 'trustline',
        protocol:
          result && result.state !== 'unknown'
            ? (reader.protocols?.get('lines') ?? null)
            : null,
        result,
      };
    }
    const read = reads.get(id);
    if (read) check(read.evidence.address === read.address);
    return {
      id,
      type: 'contract',
      protocol: read ? (reader.protocols?.get(read.address) ?? null) : null,
      expectedHash: read?.expectedHash ?? null,
      result: read?.evidence ?? null,
    };
  });
  return sealCheckpoint(
    assemble(
      blueprint,
      { startedAt, observedAt: clock().toISOString(), samples },
      reader,
    ),
  );
}
