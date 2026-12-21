import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  deploymentRecord,
  deploymentText,
  parseDeploymentRecord,
} from './deployment.js';
import { name } from './schema.js';
import { uniqueJson } from './bindings.js';
import {
  artifactDigest,
  intentSchema,
  changeIntentSchema,
  validateChangeIntent,
  validateIntent,
  type TransactionAdapter,
  type GuardedTransaction,
  type SourceEvidence,
} from './transactions.js';

const hex = z.string().regex(/^[a-f0-9]{64}$/);
const positive = z.number().int().positive().max(4294967295);
const diagnosticSchema = z.strictObject({
  stage: z.enum([
    'authorization',
    'initial-inspection',
    'reservation',
    'final-inspection',
    'uncertainty',
    'dispatch-check',
  ]),
  reason: z.enum([
    'network-identity-mismatch',
    'rpc-unavailable',
    'rpc-timeout',
    'invalid-rpc-response',
    'ledger-transition',
    'ledger-regression',
    'header-integrity',
    'source-unavailable',
    'issuer-unavailable',
    'issuer-policy',
    'trustline-present',
    'trustline-limit-conflict',
    'source-freshness',
    'source-sequence',
    'source-authorization',
    'balance-reserve',
    'destination-unknown',
    'destination-present',
    'source-reserved',
    'reservation-integrity',
    'journal-publication',
    'authorization-expired',
    'internal-validation',
  ]),
});
export const diagnosticReason = diagnosticSchema.shape.reason;
export type Diagnostic = z.infer<typeof diagnosticSchema>;
const v1 = z.strictObject({
  version: z.literal(1),
  id: z.uuid(),
  intent: intentSchema,
  hash: hex,
  digest: hex,
  signedDigest: hex,
  sequence: z.string().regex(/^[1-9][0-9]{0,18}$/),
  minTime: positive,
  maxTime: positive,
  observedLedger: positive,
  closeTime: positive,
  createdAt: positive,
  updatedAt: positive,
  previous: hex.nullable(),
  state: z.enum([
    'reserved',
    'submission-uncertain',
    'pending-confirmation',
    'unresolved',
    'blocked',
    'confirmed-success',
    'confirmed-failure',
  ]),
  ledger: positive.nullable(),
  includedAt: positive.nullable(),
});
const blockDiagnostic = diagnosticSchema.refine(
  ({ stage }) =>
    stage === 'final-inspection' ||
    stage === 'uncertainty' ||
    stage === 'reservation',
);
const schema = z
  .discriminatedUnion('version', [
    v1,
    v1.extend({
      version: z.literal(4),
      intent: z.strictObject({
        operation: z.literal('SorobanDeployment'),
        sourceAddress: z.string(),
        validForSeconds: positive,
        prepared: deploymentRecord,
      }),
      diagnostic: blockDiagnostic.optional(),
    }),
    v1.extend({
      version: z.literal(2),
      state: z.literal('blocked'),
      diagnostic: blockDiagnostic,
    }),
    v1.extend({
      version: z.literal(3),
      intent: changeIntentSchema,
      diagnostic: blockDiagnostic.optional(),
    }),
  ])
  .refine(
    (a) =>
      (a.version !== 3 && a.version !== 4) ||
      (a.state === 'blocked') === (a.diagnostic !== undefined),
  );
export type TransactionAttempt = z.infer<typeof schema>;
export type AttemptState = TransactionAttempt['state'];
export type Snapshot = { record: TransactionAttempt; token: string };
export interface Journal {
  latest: (address: string) => Promise<Snapshot | undefined>;
  find: (hash: string) => Promise<Snapshot | undefined>;
  append: (
    previous: Snapshot | undefined,
    record: TransactionAttempt,
  ) => Promise<Snapshot>;
  verify: (snapshot: Snapshot) => Promise<void>;
}
export const terminal = (state: AttemptState) =>
  state === 'confirmed-success' || state === 'confirmed-failure';
export const clockSeconds = () => Math.floor(Date.now() / 1000);
export function checksum(a: TransactionAttempt) {
  return artifactDigest(JSON.stringify(schema.parse(a)));
}
function requireValid(ok: unknown): asserts ok {
  if (!ok) throw new Error('Invalid attempt history.');
}
const outcomes: AttemptState[] = ['confirmed-success', 'confirmed-failure'];
const next: Record<AttemptState, AttemptState[]> = {
  reserved: ['submission-uncertain', 'blocked'],
  'submission-uncertain': ['pending-confirmation', 'unresolved', ...outcomes],
  'pending-confirmation': ['unresolved', ...outcomes],
  unresolved: outcomes,
  blocked: [],
  'confirmed-success': [],
  'confirmed-failure': [],
};
export function encodeRecord(record: TransactionAttempt) {
  const data = schema.parse(record);
  return JSON.stringify({ data, checksum: checksum(data) }) + '\n';
}
export function decodeRecord(
  text: string,
  address: string,
  prior: TransactionAttempt | undefined,
  adapter: TransactionAdapter,
) {
  requireValid(Buffer.byteLength(text) <= 16384);
  const a = schema.parse((uniqueJson(text) as { data: unknown }).data);
  requireValid(
    encodeRecord(a) === text &&
      a.intent.sourceAddress === address &&
      a.previous === (prior ? checksum(prior) : null),
  );
  requireValid(a.version === 4 || Buffer.byteLength(text) <= 4096);
  if (a.version === 4) {
    const text = deploymentText(a.intent.prepared);
    const p = parseDeploymentRecord(text);
    requireValid(
      adapter.valid(address) &&
        p.intent.source === address &&
        name.safeParse(p.intent.project).success &&
        name.safeParse(p.intent.deployer).success &&
        p.hash === a.hash &&
        artifactDigest(text) === a.digest &&
        String(BigInt(p.source.sequence) + 1n) === a.sequence &&
        a.intent.validForSeconds === Number(p.intent.validitySeconds) &&
        p.minTime === a.minTime &&
        p.maxTime === a.maxTime &&
        a.observedLedger >= p.source.ledger &&
        (a.observedLedger === p.source.ledger
          ? a.closeTime === p.source.closeTime
          : a.closeTime > p.source.closeTime),
    );
    if (a.state === 'reserved') {
      requireValid(adapter.validateDeployment);
      adapter.validateDeployment(p);
    }
  } else if (a.version === 3) validateChangeIntent(a.intent, adapter.valid);
  else validateIntent(a.intent, adapter.valid);
  requireValid(
    BigInt(a.sequence) <= 9223372036854775807n &&
      a.maxTime === a.minTime + a.intent.validForSeconds &&
      a.createdAt >= a.minTime &&
      a.createdAt < a.maxTime &&
      a.updatedAt >= a.createdAt &&
      a.closeTime <= a.updatedAt,
  );
  requireValid(
    terminal(a.state)
      ? a.ledger !== null &&
          a.ledger > a.observedLedger &&
          a.includedAt !== null &&
          a.includedAt > a.closeTime &&
          a.includedAt >= a.minTime &&
          a.includedAt <= a.maxTime
      : a.ledger === null && a.includedAt === null,
  );
  if (a.state === 'reserved') {
    requireValid(
      a.createdAt === a.updatedAt && a.createdAt - a.closeTime <= 30,
    );
    requireValid(
      !prior ||
        (terminal(prior.state) &&
          a.id !== prior.id &&
          a.observedLedger >= prior.ledger! &&
          (a.observedLedger === prior.ledger
            ? a.closeTime === prior.includedAt
            : a.closeTime > prior.includedAt!) &&
          BigInt(a.sequence) > BigInt(prior.sequence) &&
          a.createdAt >= prior.updatedAt),
    );
    if (a.version === 4) return a;
    const body = adapter.build({
      intent: a.intent,
      evidence: { sequence: String(BigInt(a.sequence) - 1n) },
      minTime: a.minTime,
      maxTime: a.maxTime,
    });
    requireValid(body.hash === a.hash);
  } else {
    requireValid(
      prior &&
        next[prior.state].includes(a.state) &&
        a.updatedAt >= prior.updatedAt,
    );
    const expected =
      a.version !== 1 && a.diagnostic
        ? blockRecord(prior, a.diagnostic, a.updatedAt)
        : transition(
            prior,
            a.state,
            a.ledger,
            a.state === 'submission-uncertain'
              ? { ledger: a.observedLedger, closeTime: a.closeTime }
              : undefined,
            a.updatedAt,
            a.includedAt,
          );
    requireValid(checksum(expected) === checksum(a));
    if (a.state === 'submission-uncertain')
      requireValid(
        a.updatedAt < a.maxTime &&
          a.updatedAt - a.closeTime <= 30 &&
          a.observedLedger >= prior.observedLedger &&
          (a.observedLedger === prior.observedLedger
            ? a.closeTime === prior.closeTime
            : a.closeTime > prior.closeTime),
      );
  }
  return a;
}
export function reserveRecord(
  p: GuardedTransaction,
  digest: string,
  signed: string,
  e: SourceEvidence,
  prior?: TransactionAttempt,
): TransactionAttempt {
  const now = clockSeconds();
  return schema.parse({
    version: p.version === 2 ? 3 : 1,
    id: randomUUID(),
    intent: p.intent,
    hash: p.hash,
    digest,
    signedDigest: artifactDigest(signed),
    sequence: String(BigInt(e.sequence) + 1n),
    minTime: p.minTime,
    maxTime: p.maxTime,
    observedLedger: e.ledger,
    closeTime: e.closeTime,
    createdAt: now,
    updatedAt: now,
    previous: prior ? checksum(prior) : null,
    state: 'reserved',
    ledger: null,
    includedAt: null,
  });
}
export function transition(
  prior: TransactionAttempt,
  state: AttemptState,
  ledger: number | null = null,
  fresh?: { ledger: number; closeTime: number },
  updatedAt = clockSeconds(),
  includedAt: number | null = null,
): TransactionAttempt {
  requireValid(prior.version !== 2 && next[prior.state].includes(state));
  return {
    ...prior,
    previous: checksum(prior),
    state,
    ledger,
    includedAt,
    observedLedger: fresh?.ledger ?? prior.observedLedger,
    closeTime: fresh?.closeTime ?? prior.closeTime,
    updatedAt,
  };
}

export function blockRecord(
  prior: TransactionAttempt,
  diagnostic: Diagnostic,
  updatedAt = clockSeconds(),
): TransactionAttempt {
  return schema.parse({
    ...transition(prior, 'blocked', null, undefined, updatedAt),
    version: prior.version === 4 ? 4 : prior.version === 3 ? 3 : 2,
    diagnostic,
  });
}
