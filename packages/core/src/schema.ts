import { z } from 'zod';
export class BlueprintError extends Error {}
export const name = z
  .string()
  .max(63)
  .regex(
    /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/,
    'Use lowercase letters, digits and single hyphens; start with a letter.',
  );
const reference = z.string().refine((value) => {
  const [kind, ...parts] = value.split(':');
  const count =
    kind === 'trustline'
      ? 2
      : ['account', 'asset', 'contract'].includes(kind ?? '')
        ? 1
        : 0;
  return (
    count > 0 &&
    parts.length === count &&
    parts.every((p) => name.safeParse(p).success)
  );
}, 'Expected a resource ID such as contract:registry or trustline:customer:shopusd.');

export function portableWasm(path: string) {
  const relative = path.replace(/^\.\//, '');
  return (
    relative.endsWith('.wasm') &&
    relative
      .split('/')
      .every(
        (part) =>
          /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/.test(part) &&
          !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part) &&
          !/S[A-Z2-7]{55}/.test(part),
      )
  );
}
export const assetCode = z
  .string()
  .regex(/^[a-zA-Z0-9]{1,12}$/, 'Use 1–12 ASCII letters or digits.');
const asset = z.strictObject({
  name,
  code: assetCode,
  issuer: name,
});
const trustline = z.strictObject({ account: name, asset: name });
const contract = z.strictObject({
  name,
  wasm: z
    .string()
    .max(240)
    .refine(
      portableWasm,
      'Expected a portable relative .wasm path using forward slashes.',
    )
    .transform((p) => p.replace(/^\.\//, '')),
  deployer: name,
  dependsOn: z.array(reference).max(16).default([]),
});
export const blueprintSchema = z.strictObject({
  version: z.literal(1),
  project: name,
  network: z.literal('testnet'),
  accounts: z.array(z.strictObject({ name })).min(1).max(100),
  assets: z.array(asset).max(100).default([]),
  trustlines: z.array(trustline).max(100).default([]),
  contracts: z.array(contract).max(100).default([]),
});
export type Blueprint = z.infer<typeof blueprintSchema>;
