import { createHash } from 'node:crypto';
import { types } from 'node:util';
import { z } from 'zod';
import { name, assetCode } from './schema.js';
import { parseBindings, uniqueJson, type ValidateAddress } from './bindings.js';
import { resolveClassic, type ProvisioningPlan } from './planner.js';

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
export const changeIntentSchema = z.strictObject({
  version: z.literal(2),
  network: z.literal('testnet'),
  operation: z.literal('ChangeTrust'),
  project: name,
  source: name,
  sourceAddress: address,
  asset: name,
  issuer: name,
  issuerAddress: address,
  code: assetCode,
  assetType: z.enum(['credit_alphanum4', 'credit_alphanum12']),
  limitUnits: uint,
  maxFeeStroops: uint,
  validForSeconds: z.number().int().min(30).max(300),
});
export type ChangeIntent = z.infer<typeof changeIntentSchema>;
export function validateChangeIntent(input: unknown, valid: ValidateAddress) {
  if (!plainFields(input, Object.keys(changeIntentSchema.shape)))
    throw new Error('Invalid ChangeTrust fields.');
  const i = changeIntentSchema.parse(input);
  if (
    i.source === i.issuer ||
    i.sourceAddress === i.issuerAddress ||
    !valid(i.sourceAddress) ||
    !valid(i.issuerAddress) ||
    i.assetType !==
      (i.code.length <= 4 ? 'credit_alphanum4' : 'credit_alphanum12') ||
    i.limitUnits === '0' ||
    BigInt(i.maxFeeStroops) < 100n ||
    BigInt(i.maxFeeStroops) > 10000n
  )
    throw new Error('Invalid classic line, limit or fee.');
  return i;
}
export function trustlineQuery(i: ChangeIntent) {
  return {
    id: 'trustline:' + i.source + ':' + i.asset,
    holder: i.sourceAddress,
    issuer: i.issuerAddress,
    code: i.code,
    assetType: i.assetType,
  };
}
export function changeTrustIntent(
  plan: ProvisioningPlan,
  bindings: string,
  options: {
    source: string;
    asset: string;
    limit: string;
    maxFeeStroops: string;
    validForSeconds: number;
  },
  valid: ValidateAddress,
) {
  if (
    !plainFields(options, [
      'source',
      'asset',
      'limit',
      'maxFeeStroops',
      'validForSeconds',
    ])
  )
    throw new Error('Invalid options.');
  const { source, asset, limit, maxFeeStroops, validForSeconds } = options;
  if (
    !name.safeParse(source).success ||
    !name.safeParse(asset).success ||
    typeof limit !== 'string' ||
    !/^(0|[1-9][0-9]{0,11})(?:\.[0-9]{0,6}[1-9])?$/.test(limit)
  )
    throw new Error('Expected canonical positive asset units.');
  const [whole, fraction = ''] = limit.split('.');
  const limitUnits = String(
    BigInt(whole!) * 10000000n + BigInt(fraction.padEnd(7, '0')),
  );
  const map = parseBindings(bindings, plan, valid);
  const query = resolveClassic(plan, map, valid).lines.get(
    'trustline:' + source + ':' + asset,
  );
  const definition = plan.steps.find(
    (s) => s.type === 'asset' && s.config.name === asset,
  );
  if (!query || definition?.type !== 'asset')
    throw new Error('Missing declared trustline or public bindings.');
  return validateChangeIntent(
    {
      version: 2,
      network: plan.network,
      operation: 'ChangeTrust',
      project: plan.project,
      source,
      sourceAddress: query.holder,
      asset,
      issuer: definition.config.issuer,
      issuerAddress: query.issuer,
      code: query.code,
      assetType: query.assetType,
      limitUnits,
      maxFeeStroops,
      validForSeconds,
    },
    valid,
  );
}

export const evidenceSchema = z.strictObject({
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
  intent: TransactionIntent | ChangeIntent;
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
const changeEvidenceSchema = evidenceSchema.extend({
  issuerAddress: address,
  issuerFlags: z.number().int().min(0).max(15),
  code: assetCode,
  assetType: changeIntentSchema.shape.assetType,
  lineState: z.literal('absent'),
  headerHash: z.string().regex(/^[a-f0-9]{64}$/),
});
export type ChangeEvidence = z.infer<typeof changeEvidenceSchema>;
const changeArtifactSchema = artifactSchema.extend({
  version: z.literal(2),
  intent: changeIntentSchema,
  evidence: changeEvidenceSchema,
});
export type PreparedTrust = z.infer<typeof changeArtifactSchema>;
export type GuardedTransaction = PreparedTransaction | PreparedTrust;
const artifacts = z.discriminatedUnion('version', [
  artifactSchema,
  changeArtifactSchema,
]);
export interface TransactionAdapter {
  validateDeployment?: (
    p: import('./deployment.js').PreparedDeployment,
  ) => void;
  valid: ValidateAddress;
  source: (address: string) => Promise<unknown>;
  build: (input: BodyInput) => { unsignedXdr: string; hash: string };
  verify: (artifact: GuardedTransaction, signed: string) => boolean;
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
function evidenceError(field: PropertyKey | undefined) {
  return new SourceValidationError(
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
    throw evidenceError(parsed.error?.issues[0]?.path[0]);
  }
  return validateAccountPolicy(intent, parsed.data, now);
}
function validateAccountPolicy(
  intent: TransactionIntent | ChangeIntent,
  evidence: SourceEvidence,
  now: number,
) {
  if (!seconds.safeParse(now).success) throw new Error('Invalid clock.');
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
    amount =
      intent.operation === 'CreateAccount'
        ? BigInt(intent.startingStroops)
        : BigInt(evidence.baseReserveStroops);
  if (
    reserve === 0n ||
    BigInt(evidence.baseFeeStroops) === 0n ||
    fee < BigInt(evidence.baseFeeStroops) ||
    (intent.operation === 'CreateAccount' && amount < reserve) ||
    BigInt(evidence.balanceStroops) < reserve + amount + fee
  )
    throw new SourceValidationError(
      'balance-reserve',
      'Insufficient balance, reserve or fee evidence.',
    );
  return evidence;
}

export function validateChangeSource(
  input: ChangeIntent,
  source: unknown,
  now: number,
  adapter: TransactionAdapter,
): ChangeEvidence {
  const intent = validateChangeIntent(input, adapter.valid);
  if (!plainFields(source, Object.keys(changeEvidenceSchema.shape)))
    throw new Error('Missing paired trustline evidence.');
  const parsed = changeEvidenceSchema.safeParse(source);
  if (!parsed.success) {
    throw evidenceError(parsed.error.issues[0]?.path[0]);
  }
  const e = parsed.data;
  if (
    e.issuerAddress !== intent.issuerAddress ||
    e.code !== intent.code ||
    e.assetType !== intent.assetType ||
    ((e.issuerFlags & 8) !== 0 && (e.issuerFlags & 2) === 0)
  )
    throw new SourceValidationError(
      'source-unavailable',
      'Mismatched trustline evidence.',
    );
  validateAccountPolicy(intent, e, now);
  return e;
}
export function prepareChangeTrust(
  input: ChangeIntent,
  source: unknown,
  now: number,
  adapter: TransactionAdapter,
): PreparedTrust {
  const intent = validateChangeIntent(input, adapter.valid);
  const evidence = validateChangeSource(intent, source, now, adapter);
  const body = {
    intent,
    evidence,
    minTime: now,
    maxTime: now + intent.validForSeconds,
  };
  return changeArtifactSchema.parse({
    version: 2,
    ...body,
    ...adapter.build(body),
  });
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
export function verifyPrepared(
  source: string,
  digest: string,
  signed: string,
  now: number,
  adapter: TransactionAdapter,
): GuardedTransaction {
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
    const artifact = artifacts.parse(uniqueJson(source));
    if (!seconds.safeParse(now).success || now < artifact.minTime)
      throw new Error();
    if (now >= artifact.maxTime)
      throw new AuthorizationExpired(
        'Verification rejected. Check artifact, digest, validity and external signature.',
      );
    const rebuilt =
      artifact.version === 2
        ? prepareChangeTrust(
            artifact.intent,
            artifact.evidence,
            artifact.minTime,
            adapter,
          )
        : prepareTransaction(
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

// The original controlled CreateAccount lifecycle cannot opt into a new operation.
export function verifyTransaction(
  source: string,
  digest: string,
  signed: string,
  now: number,
  adapter: TransactionAdapter,
): PreparedTransaction {
  const result = verifyPrepared(source, digest, signed, now, adapter);
  if (result.version !== 1) throw new Error('Expected CreateAccount.');
  return result;
}
