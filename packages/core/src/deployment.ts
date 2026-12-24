import {
  checkPaymentIntent,
  deploymentProtocol,
} from '../../deployment-policy.mjs';
import { z } from 'zod';
import { parseBindings, uniqueJson, type ValidateAddress } from './bindings.js';
import { readArtifact } from './artifact.js';
import type { ProvisioningPlan } from './planner.js';
import { artifactDigest, evidenceSchema } from './transactions.js';

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const positive = (max: bigint) =>
  z
    .string()
    .regex(/^[1-9][0-9]{0,38}$/)
    .refine((v) => BigInt(v) <= max);
const u32 = positive(4294967295n);
const settings = z.strictObject({
  version: z.literal('sr006-1'),
  project: z.string(),
  network: z.literal('testnet'),
  contract: z.literal('payment'),
  deployer: z.string(),
  source: z.string(),
  admin: z.string(),
  amount: positive((1n << 127n) - 1n),
  wasmHash: hex,
  salt: hex,
  expectedAddress: z.string().optional(),
  maxFeeStroops: u32,
  maxResourceFee: u32,
  maxInstructions: u32,
  maxDiskReadBytes: u32,
  maxWriteBytes: u32,
  validitySeconds: positive(300n).refine((v) => BigInt(v) >= 30n),
});
export type DeploymentIntent = Omit<
  z.infer<typeof settings>,
  'expectedAddress'
> & { expectedAddress: string };

export async function deploymentPlan(
  file: string,
  plan: ProvisioningPlan,
  bindings: string,
  source: string,
  valid: ValidateAddress,
  derive: (address: string, salt: string) => string,
) {
  if (Buffer.byteLength(source) > 16384)
    throw new Error('Deployment intent too large.');
  const i = settings.parse(uniqueJson(source));
  checkPaymentIntent(i);
  const accounts = parseBindings(bindings, plan, valid);
  const step = plan.steps.find(
    (s) => s.type === 'contract' && s.config.name === i.contract,
  );
  if (
    step?.type !== 'contract' ||
    step.dependencies.length !== 1 ||
    i.project !== plan.project ||
    i.network !== plan.network ||
    step.config.deployer !== i.deployer ||
    accounts.get(i.deployer) !== i.source ||
    i.admin !== i.source ||
    BigInt(i.maxResourceFee) >= BigInt(i.maxFeeStroops)
  )
    throw new Error('Deployment intent conflict.');
  const expectedAddress = derive(i.source, i.salt);
  if (i.expectedAddress !== undefined && i.expectedAddress !== expectedAddress)
    throw new Error('Contract address conflict.');
  const { bytes, report } = await readArtifact(
    file,
    i.contract,
    step.config.wasm,
  );
  if (
    report.sha256 !== i.wasmHash ||
    report.soroban.compatibility !== 'metadata-only' ||
    report.soroban.protocol !== 27 ||
    report.soroban.preRelease !== 0
  )
    throw new Error('Unverified artifact.');
  return {
    intent: { ...i, expectedAddress },
    bytes,
    pinned: i.expectedAddress !== undefined,
  };
}

export function deploymentSource(
  i: DeploymentIntent,
  input: unknown,
  now: number,
) {
  checkPaymentIntent(i);
  const e = evidenceSchema.parse(input);
  if (
    !Number.isSafeInteger(now) ||
    e.address !== i.source ||
    e.closeTime > now ||
    now - e.closeTime > 30 ||
    e.masterWeight < Math.max(e.low, e.medium) ||
    BigInt(e.sequence) >= 9223372036854775807n ||
    BigInt(e.baseReserveStroops) === 0n ||
    BigInt(e.baseFeeStroops) === 0n ||
    BigInt(e.baseFeeStroops) >= BigInt(i.maxFeeStroops) ||
    BigInt(e.balanceStroops) <
      2n * BigInt(e.baseReserveStroops) + BigInt(i.maxFeeStroops)
  )
    throw new Error('Ineligible deployment source.');
  return e;
}

export const deploymentAnchor = z.strictObject({
  headerHash: hex,
  previousHash: hex,
  accountHash: hex,
});
export const deploymentRecord = z
  .strictObject({
    version: z.enum(['sr006-prepared-2', 'sr006-prepared-3']),
    operation: z.enum(['upload', 'create']),
    intent: settings.required(),
    source: evidenceSchema,
    minTime: z.number().int().positive(),
    maxTime: z.number().int().positive(),
    observation: z.strictObject({
      protocol: z.number().int().transform(deploymentProtocol),
      ledger: z.number().int().positive(),
      code: z.enum(['active', 'missing']),
      instance: z.literal('missing'),
      anchor: deploymentAnchor.optional(),
    }),
    transactionData: z.string(),
    unsignedXdr: z.string(),
    hash: hex,
    preparation: z
      .strictObject({
        algorithm: z.literal('record-enforce-freeze-1'),
        draftHash: hex,
        recordingData: z.string().min(1),
        candidateHash: hex,
        effects: hex,
        verification: hex,
      })
      .optional(),
  })
  .refine((p) =>
    p.version === 'sr006-prepared-3'
      ? !!p.preparation && !!p.observation.anchor
      : p.preparation === undefined,
  );
export type PreparedDeployment = z.infer<typeof deploymentRecord>;

// Preserve the sr006-prepared-2 CLI field order to bind a reconstructed
// journal snapshot to the original file digest, including its trailing LF.
export function deploymentText(p: PreparedDeployment) {
  const {
    version,
    operation,
    intent,
    source,
    observation,
    minTime,
    maxTime,
    transactionData,
    unsignedXdr,
    hash,
    preparation,
  } = deploymentRecord.parse(p);
  return (
    JSON.stringify({
      version,
      operation,
      intent,
      source,
      observation,
      minTime,
      maxTime,
      transactionData,
      unsignedXdr,
      hash,
      preparation,
    }) + '\n'
  );
}
export function reviewedDeployment(
  text: string,
  digest: string,
  hash: string,
  intent: DeploymentIntent,
) {
  if (artifactDigest(text) !== digest) throw new Error('Preparation mismatch.');
  const record = parseDeploymentRecord(text);
  if (
    record.hash !== hash ||
    JSON.stringify(intent) !== JSON.stringify(record.intent)
  )
    throw new Error('Intent mismatch.');
  return record;
}

export function parseDeploymentRecord(text: string) {
  const record = deploymentRecord.parse(uniqueJson(text));
  deploymentSource(record.intent, record.source, record.minTime);
  if (
    record.observation.ledger !== record.source.ledger ||
    record.maxTime !== record.minTime + Number(record.intent.validitySeconds) ||
    record.observation.code !==
      (record.operation === 'upload' ? 'missing' : 'active')
  )
    throw new Error('Contradictory deployment record.');
  return record;
}
