import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { z } from 'zod';
import { name } from './schema.js';
import { parseBindings, uniqueJson, type ValidateAddress } from './bindings.js';
import type { ProvisioningPlan } from './planner.js';

// Reject inherited values, accessors and hidden keys before a schema reads fields.
export function plainFields(value: unknown, fields: readonly string[]) {
  if (
    !value ||
    typeof value !== 'object' ||
    types.isProxy(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Reflect.ownKeys(value).length !== fields.length
  )
    return false;
  return fields.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor?.enumerable && Object.hasOwn(descriptor, 'value');
  });
}
const uint = z
  .string()
  .regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine((v) => v.length < 19 || v <= '9223372036854775807');
const seconds = z.number().int().positive().max(4294967295);
const address = z.string().regex(/^G[A-Z2-7]{55}$/);
export const intentSchema = z.strictObject({
  version: z.literal(1),
  network: z.literal('testnet'),
  operation: z.literal('CreateAccount'),
  project: name,
  source: name,
  destination: name,
  sourceAddress: address,
  destinationAddress: address,
  startingStroops: uint,
  maxFeeStroops: uint,
  validForSeconds: z.number().int().min(30).max(300),
});
const evidenceSchema = z.strictObject({
  state: z.literal('present'),
  address,
  ledger: seconds,
  closeTime: seconds,
  sequence: uint,
  balanceStroops: uint,
  baseReserveStroops: uint,
  baseFeeStroops: uint,
  masterWeight: z.number().int().min(1).max(255),
  low: z.number().int().min(0).max(255),
  medium: z.number().int().min(0).max(255),
  subentries: z.literal(0),
  extraSigners: z.literal(0),
  liabilities: z.literal('0'),
  sponsorship: z.literal(false),
});
export type TransactionIntent = z.infer<typeof intentSchema>;
export type SourceEvidence = z.infer<typeof evidenceSchema>;
export type BodyInput = {
  intent: TransactionIntent;
  evidence: Pick<SourceEvidence, 'sequence'>;
  minTime: number;
  maxTime: number;
};
const artifactSchema = z.strictObject({
  version: z.literal(1),
  intent: intentSchema,
  evidence: evidenceSchema,
  minTime: seconds,
  maxTime: seconds,
  unsignedXdr: z.string().min(1).max(4096),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type PreparedTransaction = z.infer<typeof artifactSchema>;
export interface TransactionAdapter {
  valid: ValidateAddress;
  source: (address: string) => Promise<unknown>;
  build: (input: BodyInput) => { unsignedXdr: string; hash: string };
  verify: (artifact: PreparedTransaction, signed: string) => boolean;
}
export interface SigningProvider {
  readSigned: () => Promise<string>;
}
export function transactionIntent(
  plan: ProvisioningPlan,
  bindings: string,
  options: {
    source: string;
    destination: string;
    startingBalance: string;
    maxFeeStroops: string;
    validForSeconds: number;
  },
  valid: ValidateAddress,
) {
  if (
    typeof bindings !== 'string' ||
    !plainFields(options, [
      'source',
      'destination',
      'startingBalance',
      'maxFeeStroops',
      'validForSeconds',
    ])
  )
    throw new Error('Invalid transaction options.');
  const map = parseBindings(bindings, plan, valid);
  const {
    source,
    destination,
    startingBalance,
    maxFeeStroops,
    validForSeconds,
  } = options;
  if (
    typeof startingBalance !== 'string' ||
    !/^(0|[1-9][0-9]{0,2})(?:\.[0-9]{1,7})?$/.test(startingBalance)
  )
    throw new Error('Expected exact XLM with at most seven decimal places.');
  const [whole, part = ''] = startingBalance.split('.');
  const startingStroops = (
    BigInt(whole!) * 10000000n +
    BigInt(part.padEnd(7, '0'))
  ).toString();
  return validateIntent(
    {
      version: 1,
      network: plan.network,
      project: plan.project,
      operation: 'CreateAccount',
      source,
      destination,
      sourceAddress: map.get(source),
      destinationAddress: map.get(destination),
      startingStroops,
      maxFeeStroops,
      validForSeconds,
    },
    valid,
  );
}
export function validateIntent(input: unknown, valid: ValidateAddress) {
  if (!plainFields(input, Object.keys(intentSchema.shape)))
    throw new Error('Invalid intent fields.');
  const parsed = intentSchema.safeParse(input);
  if (!parsed.success)
    throw new Error(
      'Invalid CreateAccount intent. Check bindings, fee and validity.',
    );
  const i = parsed.data;
  if (
    i.source === i.destination ||
    i.sourceAddress === i.destinationAddress ||
    !valid(i.sourceAddress) ||
    !valid(i.destinationAddress)
  )
    throw new Error('Two distinct public identities required.');
  const amount = BigInt(i.startingStroops),
    fee = BigInt(i.maxFeeStroops);
  if (amount < 10000000n || amount > 1000000000n || fee < 100n || fee > 10000n)
    throw new Error('Expected 1–100 test XLM and a fee of 100–10000 stroops.');
  return i;
}

export class SourceValidationError extends Error {
  constructor(
    readonly reason:
      | 'source-unavailable'
      | 'source-freshness'
      | 'source-authorization'
      | 'source-sequence'
      | 'balance-reserve',
    message: string,
  ) {
    super(message);
  }
}
export class AuthorizationExpired extends Error {}
export function validateSource(
  input: TransactionIntent,
  source: unknown,
  now: number,
  adapter: TransactionAdapter,
): SourceEvidence {
  const intent = validateIntent(input, adapter.valid);
  if (!plainFields(source, Object.keys(evidenceSchema.shape)))
    throw new Error('Invalid source fields.');
  const parsed = evidenceSchema.safeParse(source);
  if (!parsed.success || !seconds.safeParse(now).success) {
    const field = parsed.error?.issues[0]?.path[0];
    throw new SourceValidationError(
      ['masterWeight', 'low', 'medium', 'extraSigners'].includes(String(field))
        ? 'source-authorization'
        : [
              'balanceStroops',
              'baseFeeStroops',
              'baseReserveStroops',
              'subentries',
              'liabilities',
              'sponsorship',
            ].includes(String(field))
          ? 'balance-reserve'
          : field === 'sequence'
            ? 'source-sequence'
            : 'source-unavailable',
      'Missing or unsupported source evidence.',
    );
  }
  const evidence = parsed.data;
  const invalid = 'Stale, mismatched or unauthorized source evidence.';
  if (evidence.address !== intent.sourceAddress)
    throw new SourceValidationError('source-unavailable', invalid);
  if (evidence.closeTime > now || now - evidence.closeTime > 30)
    throw new SourceValidationError('source-freshness', invalid);
  if (evidence.masterWeight < Math.max(evidence.low, evidence.medium))
    throw new SourceValidationError('source-authorization', invalid);
  if (BigInt(evidence.sequence) >= 9223372036854775807n)
    throw new SourceValidationError('source-sequence', invalid);
  const reserve = 2n * BigInt(evidence.baseReserveStroops),
    fee = BigInt(intent.maxFeeStroops),
    amount = BigInt(intent.startingStroops);
  if (
    reserve === 0n ||
    BigInt(evidence.baseFeeStroops) === 0n ||
    fee < BigInt(evidence.baseFeeStroops) ||
    amount < reserve ||
    BigInt(evidence.balanceStroops) < reserve + amount + fee
  )
    throw new SourceValidationError(
      'balance-reserve',
      'Insufficient balance, reserve or fee evidence.',
    );
  return evidence;
}

export function prepareTransaction(
  input: TransactionIntent,
  source: unknown,
  now: number,
  adapter: TransactionAdapter,
): PreparedTransaction {
  const intent = validateIntent(input, adapter.valid);
  const evidence = validateSource(intent, source, now, adapter);
  const body = {
    intent,
    evidence,
    minTime: now,
    maxTime: now + intent.validForSeconds,
  };
  const { unsignedXdr, hash } = adapter.build(body);
  const result = artifactSchema.safeParse({
    version: 1,
    ...body,
    unsignedXdr,
    hash,
  });
  if (!result.success) throw new Error('Invalid transaction construction.');
  return result.data;
}

export function artifactDigest(source: string) {
  return createHash('sha256').update(source).digest('hex');
}
export function verifyTransaction(
  source: string,
  digest: string,
  signed: string,
  now: number,
  adapter: TransactionAdapter,
): PreparedTransaction {
  try {
    if (
      typeof source !== 'string' ||
      typeof signed !== 'string' ||
      typeof digest !== 'string' ||
      Buffer.byteLength(source) > 16384 ||
      Buffer.byteLength(signed) > 4096 ||
      artifactDigest(source) !== digest
    )
      throw new Error();
    const artifact = artifactSchema.parse(uniqueJson(source));
    if (!seconds.safeParse(now).success || now < artifact.minTime)
      throw new Error();
    if (now >= artifact.maxTime)
      throw new AuthorizationExpired(
        'Verification rejected. Check artifact, digest, validity and external signature.',
      );
    const rebuilt = prepareTransaction(
      artifact.intent,
      artifact.evidence,
      artifact.minTime,
      adapter,
    );
    const canonical = JSON.stringify(rebuilt);
    if (
      (source !== canonical && source !== canonical + '\n') ||
      adapter.verify(rebuilt, signed) !== true
    )
      throw new Error();
    return rebuilt;
  } catch (error) {
    if (error instanceof AuthorizationExpired) throw error;
  }
  throw new Error(
    'Verification rejected. Check artifact, digest, validity and external signature.',
  );
}
